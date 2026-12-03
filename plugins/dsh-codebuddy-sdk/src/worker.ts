import { unstable_v2_authenticate } from '@tencent-ai/agent-sdk'
import { randomUUID } from 'node:crypto'
import { failureOf, type Failure } from './errors.js'
import { requestPolicy } from './request-policy.js'
import { CodeBuddyToolBridge } from './tool-bridge.js'
import type { WorkerRequest, WorkerReply } from './runtime.js'

/** Requests one worker serves before it exits, so SDK state cannot accumulate. */
const MAX_REQUESTS_PER_WORKER = Number(process.env.CODEBUDDY_WORKER_MAX_REQUESTS ?? 100)
/** Idle time after which a resident worker stops its runtime and exits. */
const IDLE_EXIT_MS = Number(process.env.CODEBUDDY_WORKER_IDLE_EXIT_MS ?? 30 * 60 * 1000)
/** `oneshot` keeps the historical one-process-per-request contract. */
const RESIDENT = (process.env.CODEBUDDY_WORKER_MODE ?? 'oneshot') === 'resident'
/** How many times to re-authenticate after an AUTH failure before giving up. */
const AUTH_RETRIES = Number(process.env.CODEBUDDY_AUTH_RETRIES ?? 1)

/**
 * An AUTH failure is safe to retry only when nothing reached DSH yet, the host
 * did not cancel, and a fresh token was actually obtained.
 */
export function canRetryAuth(failure: Failure, opts: { cancelled: boolean; emitted: boolean; tokenChanged: boolean; attemptsLeft: boolean }): boolean {
  return failure.code === 'AUTH' && opts.attemptsLeft && !opts.cancelled && !opts.emitted && opts.tokenChanged
}

const pendingSends = new Set<Promise<void>>()
/** The current request's controller; undefined while the worker is idle. */
let requestController: AbortController | undefined
let idleTimer: ReturnType<typeof setTimeout> | undefined
let served = 0
let shuttingDown = false
/** Set by a host cancel so an AUTH failure cannot turn into a retry after cancellation. */
let cancelled = false
/** Model messages delivered this process; guards an AUTH retry against duplicate output. */
let emittedMessages = 0

function send(reply: WorkerReply): void {
  if (!process.connected) return
  if (reply.type === 'message') emittedMessages += 1
  let resolve: () => void
  const pending = new Promise<void>(done => { resolve = done })
  pendingSends.add(pending)
  const finish = () => { pendingSends.delete(pending); resolve!() }
  try { process.send!(reply, finish) } catch { finish(); requestController?.abort() }
}

process.on('disconnect', () => { requestController?.abort(); void shutdown() })

process.on('message', (packet: { type: string; request?: WorkerRequest }) => {
  if (packet.type === 'cancel') { cancelled = true; requestController?.abort(); return }
  // Warm handshake: run the request-independent half of startup (auth, SDK
  // import, runtime start) so the following request pays only the generation.
  if (packet.type === 'warm') {
    clearIdleTimer()
    prepared().then(() => send({ type: 'warm-ready' }), error => send({ type: 'failure', failure: failureOf(error) }))
    return
  }
  if (packet.type !== 'request') return
  if (requestController !== undefined) {
    // The host serialises requests per worker; a second one means it lost track.
    send({ type: 'failure', failure: failureOf(new Error('worker 仍在服务上一个请求')) })
    return
  }
  clearIdleTimer()
  void handleRequest(packet.request!)
})

function clearIdleTimer(): void {
  if (idleTimer !== undefined) { clearTimeout(idleTimer); idleTimer = undefined }
}

async function handleRequest(request: WorkerRequest): Promise<void> {
  let controller = new AbortController()
  requestController = controller
  cancelled = false
  const emittedBefore = emittedMessages
  let ok = false
  try {
    // `execute` resolves once the model response was delivered in full; the
    // controller is aborted on that path to stop the SDK's post-response loop,
    // so completion — not the signal — decides whether this process is reusable.
    ok = await execute(request, controller)
  } catch (error) {
    const failure = failureOf(error)
    // A cached token can go stale while a resident worker idles. Re-authenticate
    // and retry once, but only when the CLI login was refreshed in the meantime
    // and no model output already reached DSH (an AUTH error after content would
    // duplicate a partially delivered step).
    if (failure.code === 'AUTH' && AUTH_RETRIES > 0 && !cancelled && emittedMessages === emittedBefore) {
      try {
        const refreshed = await unstable_v2_authenticate({ executable: process.execPath, timeout: 2000,
          onAuthUrl: () => { throw new Error('请先使用 CodeBuddy 官方 CLI 登录') },
          env: { DISABLE_AUTOUPDATER: '1' } })
        const tokenChanged = refreshed.userinfo.token !== preparedAuthToken
        if (canRetryAuth(failure, { cancelled, emitted: emittedMessages !== emittedBefore, tokenChanged, attemptsLeft: AUTH_RETRIES > 0 })) {
          // A genuinely new token means the login was refreshed; retry the step.
          controller = new AbortController()
          requestController = controller
          preparedAuth = refreshed
          try {
            ok = await execute(request, controller)
          } catch (retryError) {
            send({ type: 'failure', failure: failureOf(retryError) })
          }
        } else send({ type: 'failure', failure })
      } catch (refreshError) {
        send({ type: 'failure', failure: failureOf(refreshError) })
      }
    } else send({ type: 'failure', failure })
  } finally {
    // Clear the slot's controller before announcing anything: the host may park
    // this process and dispatch the next request as soon as it sees the reply.
    requestController = undefined
    // `retire` tells the host this reply is the last one this process will serve,
    // so it must not park a worker that is about to exit.
    if (ok && RESIDENT) send({ type: 'complete', retire: !RESIDENT || !ok || served + 1 >= MAX_REQUESTS_PER_WORKER })
    await Promise.all([...pendingSends])
    served += 1
    // Only a clean finish may reuse this process; an aborted or failed step
    // leaves SDK state nobody has verified, so the host must discard it.
    const retire = !RESIDENT || !ok || served >= MAX_REQUESTS_PER_WORKER
    if (retire) await shutdown()
    else armIdleExit()
  }
}

function armIdleExit(): void {
  clearIdleTimer()
  idleTimer = setTimeout(() => { void shutdown() }, IDLE_EXIT_MS)
  idleTimer.unref()
}

async function shutdown(): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  clearIdleTimer()
  try {
    const pending = preparedPromise
    if (pending !== undefined) await (await pending).runtime.stop()
  } catch {}
  if (process.connected) process.disconnect()
  setImmediate(() => process.exit(0))
}

/**
 * Startup shared by the warm handshake and a cold request.
 *
 * The tool-result spill threshold stays out of this step: it depends on the
 * request's input size, and the SDK reads it per tool result, so the request
 * handler sets it before querying.
 */
type Auth = Awaited<ReturnType<typeof unstable_v2_authenticate>>
/** Mutable auth holder so an AUTH retry can swap in a refreshed token. */
let preparedAuth: Auth | undefined

async function prepare() {
  // 仅通过公开认证接口沿用登录态；凭据不离开 worker，也不写入插件文件。
  const auth = await unstable_v2_authenticate({ executable: process.execPath, timeout: 2000,
    onAuthUrl: () => { throw new Error('请先使用 CodeBuddy 官方 CLI 登录') },
    env: { DISABLE_AUTOUPDATER: '1' } })
  preparedAuth = auth
  const sdk = await import('@tencent-ai/codebuddy-code/server')
  // Reused across requests, so the per-request limit and the abort target are
  // both resolved at call time instead of at startup.
  const policy = requestPolicy(() => requestController ??= new AbortController())
  const runtime = await sdk.start({ settingSources: [], sessionStore: new sdk.InMemorySessionStore(), httpProxy: policy })
  return { sdk, runtime, policy }
}

type Prepared = Awaited<ReturnType<typeof prepare>>
let preparedPromise: Promise<Prepared> | undefined
/** Token the current prepared() result was authenticated with. */
let preparedAuthToken: string | undefined
/** Memoized so the warm handshake and the request that follows share one startup. */
function prepared(): Promise<Prepared> {
  preparedPromise ??= prepare()
  return preparedPromise
}

async function execute(request: WorkerRequest, controller: AbortController): Promise<boolean> {
  if (request.toolResultThresholdKb !== undefined) {
    process.env.CODEBUDDY_TOOL_RESULT_THRESHOLD_KB = String(request.toolResultThresholdKb)
  }
  const { sdk, policy } = await prepared()
  // Read the token at call time so an AUTH retry can swap in a refreshed one.
  const auth = preparedAuth
  if (auth === undefined) throw new Error('CodeBuddy 尚未完成认证')
  preparedAuthToken = auth.userinfo.token
  // One model request per DSH step is the invariant; the counter lives per
  // request even though the worker and its runtime outlive it.
  policy.reset()
  controller.signal.throwIfAborted()
  const id = randomUUID()
  let completed = false, generations = 0
  let subscriptionError: unknown
  const subscription = sdk.subscribe(id, event => {
    if (event.type === 'agent_event' && !completed) {
      // 公开 input 事件先于 SDK 的错误恢复；保留原始失败，交由 DSH 决定后续动作。
      const item = event.event.type === 'input' ? event.event.data as { role?: string; providerData?: { error?: unknown } } : undefined
      const error = event.event.type === 'error' ? event.event.data : item?.role === 'assistant' ? item.providerData?.error : undefined
      if (error) { subscriptionError ??= error; controller.abort() }
    }
    if (event.type === 'agent_sdk' && event.data.type === 'raw_model_stream_event') {
      const raw = event.data.data as import('./stream.js').ModelEvent
      if (raw.type === 'response_started') generations += 1
      if (completed) return
      send({ type: 'message', message: raw })
      if (raw.type === 'response_done' && !request.search) {
        // Only a fully completed response means model output is done. A retry
        // that happens before this point — even after partial reasoning deltas —
        // is the SDK recovering a failed generation and must be allowed through.
        // Marking streaming here (not on response_started or first delta) keeps
        // legitimate gemini/compaction retries from being misclassified as a
        // truncation continuation and blocked with CODEBUDDY_RETRY_BLOCKED.
        policy.markStreaming()
        if (generations > 1) {
          subscriptionError = new Error('SDK 在 DSH 请求之外继续生成'); controller.abort(); return
        }
        // DSH 消费单次模型响应；SDK 的工具/agent 循环属于收尾，不能阻塞完成确认。
        completed = true
        // Resident workers report completion after the per-request cleanup, so
        // the next request never arrives while this one is still closing.
        if (!RESIDENT) send({ type: 'complete' })
        controller.abort()
      }
    }
  }, { format: 'openai' })
  try {
    const bridge = new CodeBuddyToolBridge(request.tools)
    const mcp = request.tools.length ? await bridge.sdkServer(controller.signal) : undefined
    const result = await sdk.query(id, request.input, {
      model: request.model, cwd: request.cwd, systemPrompt: request.system || ' ', tools: request.search ? ['WebSearch'] : [],
      // WebSearch 带有 read 别名；搜索分支用单工具白名单，避免 Read 排除项将其过滤。
      ...(!request.search ? { disallowedTools: ['Read'] } : {}),
      ...(request.search ? { maxTurns: 1 } : {}),
      includePartialMessages: true, persistSession: false, permissionMode: 'default',
      auth: { accessToken: auth.userinfo.token },
      account: { uid: auth.userinfo.userId, ...(auth.userinfo.enterpriseId ? { enterpriseId: auth.userinfo.enterpriseId } : {}) },
      mcpServers: mcp ? { custom_tools: mcp } : {},
      canUseTool: async (name, _input) => {
        if (request.search) return name === 'WebSearch'
          ? { behavior: 'allow', updatedInput: { query: request.search.query } }
          : { behavior: 'deny', message: 'Only WebSearch may execute' }
        try { bridge.harnessName(name); return { behavior: 'deny', message: 'DSH executes this tool after the model response' } }
        catch { return { behavior: 'deny', message: 'Only DSH declared tools may execute' } }
      },
      ...(request.search ? { hooks: {
        PreToolUse: [{ matcher: 'WebSearch', hooks: [async () => ({ hookSpecificOutput: {
          hookEventName: 'PreToolUse' as const, permissionDecision: 'allow' as const, updatedInput: { query: request.search.query },
        } })] }],
        PostToolUse: [{ matcher: 'WebSearch', hooks: [async (input) => {
        if (input.tool_input.query !== request.search.query) throw new Error('CodeBuddy 搜索工具改写了原查询')
        send({ type: 'message', message: { type: 'web_search_result', searchResult: input.tool_response } })
        completed = true
        // Resident workers report completion after the per-request cleanup, so
        // the next request never arrives while this one is still closing.
        if (!RESIDENT) send({ type: 'complete' })
        controller.abort()
        return { continue: false }
      }] }] } } : {}),
      abortController: controller,
      thinking: request.effort === 'off' ? { type: 'disabled' } : request.effort ? { type: 'adaptive' } : undefined,
      effort: request.effort === 'off' ? undefined : request.effort as 'low' | 'high' | 'max',
      settings: { autoCompactEnabled: false, env: {
        CODEBUDDY_DISABLE_SYSTEM_REMINDER_MD: '1', CODEBUDDY_PRE_MESSAGE_COMPACT: '0',
        ...(request.maxTokens === undefined ? {} : { CODEBUDDY_CODE_MAX_OUTPUT_TOKENS: String(request.maxTokens) }),
      } },
    })
    await subscription.drain()
    if (subscriptionError) {
      const failure = failureOf(subscriptionError)
      // 出站拦截引起的 SDK 取消提示不能覆盖拦截原因；原始上游状态优先。
      if (!policy.failure || failure.status !== undefined || failure.code !== 'CODEBUDDY_ERROR') throw failure
    }
    if (!completed && policy.failure) throw policy.failure
    if (subscriptionError) throw subscriptionError
    if (!completed) throw failureOf(result.errorMessage ?? (request.search ? 'CodeBuddy 未返回原生搜索工具结果' : `模型输出未完整结束：${result.stopReason}`))
  } finally {
    // Closing the SDK session is per request; the runtime survives so the next
    // step skips authentication and startup entirely.
    subscription(); await sdk.close(id)
  }
  return completed
}
