import { fork, type ChildProcess } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { llmError, type Failure } from './errors.js'
import type { ModelEvent } from './stream.js'
import type { ToolSchema } from '@deepseek-ai/dsh-llm'

export interface WorkerRequest { model: string; cwd: string; system: string; input: unknown[]; tools: readonly ToolSchema[]; maxTokens?: number; effort?: string; search?: { query: string }; /** Per-request spill threshold, applied inside the worker before querying. */ toolResultThresholdKb?: number }
export type WorkerReply = { type: 'message'; message: ModelEvent } | { type: 'complete'; retire?: boolean } | { type: 'failure'; failure: Failure } | { type: 'warm-ready' }
export interface WorkerCleanup { kind: 'normal' | 'forced'; durationMs: number; reason?: string }

/** `oneshot` keeps the historical contract: one process per model request. */
const RESIDENT = (process.env.CODEBUDDY_WORKER_MODE ?? 'oneshot') === 'resident'
/** Cap on idle resident workers that stay alive between steps of a session. */
const RESIDENT_IDLE_CAP = Number(process.env.CODEBUDDY_WORKER_RESIDENT_CAP ?? 10)
/** How long a resident worker waits for its next request before it exits. */
const RESIDENT_IDLE_TTL_MS = Number(process.env.CODEBUDDY_WORKER_IDLE_EXIT_MS ?? 30 * 60 * 1000)

const GRACE_MS = 5000
const REAP_MS = 1000
// 归属记录保留到实际 close；超时返回不等于宣称无法确认的进程已退出。
const owned = new Set<ChildProcess>()

/** How long a warm worker waits for its request before it is reaped. */
const WARM_TTL_MS = Number(process.env.CODEBUDDY_WARM_TTL_MS ?? 30 * 60 * 1000)
/** Upper bound on warm workers across every key. */
const WARM_CAP = Number(process.env.CODEBUDDY_WARM_CAP ?? 10)

interface WarmSlot { worker: ChildProcess; ready: boolean; timer?: ReturnType<typeof setTimeout> }

const warmSlots = new Map<string, WarmSlot[]>()
const inflight = new Map<string, number>()

const warmKey = (request: WorkerRequest): string => request.model + '\u0000' + request.cwd

function bumpInflight(key: string, delta: number): void {
  const next = Math.max(0, (inflight.get(key) ?? 0) + delta)
  if (next === 0) inflight.delete(key)
  else inflight.set(key, next)
}

function dropSlot(key: string, slot: WarmSlot, kill: boolean): void {
  const list = warmSlots.get(key)
  if (list !== undefined) {
    const index = list.indexOf(slot)
    if (index >= 0) list.splice(index, 1)
    if (list.length === 0) warmSlots.delete(key)
  }
  if (slot.timer !== undefined) clearTimeout(slot.timer)
  slot.worker.removeAllListeners()
  if (kill) { try { slot.worker.kill('SIGKILL') } catch {} }
  owned.delete(slot.worker)
}

/**
 * Fork a worker in the environment every CodeBuddy request needs.
 *
 * A warm spare skips the stderr pipe: nobody reads it before the request
 * arrives, and an open pipe keeps the host process alive past its work.
 */
function forkWorker(request: WorkerRequest, warm = false): ChildProcess {
  // A resident worker is parked between requests, so its stderr pipe must not
  // exist: an open parent-side pipe handle keeps the host process alive after
  // every request finished, and nobody reads that stderr anyway.
  const quiet = warm || RESIDENT
  return fork(fileURLToPath(new URL('./worker.js', import.meta.url)), [], {
    cwd: request.cwd, execPath: process.execPath, execArgv: [], detached: true,
    stdio: ['ignore', 'ignore', quiet ? 'ignore' : 'pipe', 'ipc'],
    env: { ...process.env, DISABLE_AUTOUPDATER: '1', CODEBUDDY_DISABLE_AUTO_MEMORY: '1', CODEBUDDY_CODE_DISABLE_AUTO_MEMORY: '1',
      CODEBUDDY_CODE_DISABLE_BACKGROUND_TASKS: '1', CODEBUDDY_DISABLE_SYSTEM_REMINDER_MD: '1', CODEBUDDY_PRE_MESSAGE_COMPACT: '0',
      // A silent model stream should fail fast (3 minutes) instead of waiting for the 10-minute upstream idle cut.
      CODEBUDDY_STREAM_TIMEOUT_MS: '180000', CODEBUDDY_FIRST_TOKEN_TIMEOUT_MS: '180000',
      CODEBUDDY_RECOVERY_FIRST_TOKEN_TIMEOUT_MS: '180000',
      CODEBUDDY_MAX_RETRIES: '0', CODEBUDDY_MODEL_401_MAX_RETRIES: '0', CODEBUDDY_RETRY_WATCHDOG: '0' },
  })
}

/** Take an already-warm worker for this key, or undefined when none is ready. */
function takeWarm(request: WorkerRequest): ChildProcess | undefined {
  const key = warmKey(request)
  const list = warmSlots.get(key)
  const index = list?.findIndex(slot => slot.ready) ?? -1
  if (list === undefined || index < 0) return undefined
  const [slot] = list.splice(index, 1)
  if (list.length === 0) warmSlots.delete(key)
  if (slot.timer !== undefined) clearTimeout(slot.timer)
  // The request owns these handlers now; the slot's own listeners must not see it.
  slot.worker.removeAllListeners()
  slot.worker.stderr?.removeAllListeners()
  // A spare is unref'd while idle; once it carries a request it must hold the
  // host open exactly like a cold fork does.
  slot.worker.ref()
  ;(slot.worker as unknown as { channel?: { ref?: () => void } }).channel?.ref?.()
  return slot.worker
}

/**
 * Keep one warm worker per in-flight request of this key, capped globally.
 *
 * A warm worker is still single-use — it serves exactly one request and exits —
 * so state isolation is unchanged from the cold path; the only difference is
 * that authentication and runtime startup happened while the previous request
 * was still streaming.
 */
function ensureWarm(request: WorkerRequest): void {
  const key = warmKey(request)
  const list = warmSlots.get(key) ?? []
  const target = Math.min(WARM_CAP, inflight.get(key) ?? 0)
  if (list.length >= target) return
  const worker = forkWorker(request, true)
  // A spare must never hold the host process open; the IPC channel is a handle
  // of its own, so unref it alongside the child.
  worker.unref()
  ;(worker as unknown as { channel?: { unref?: () => void } }).channel?.unref?.()
  owned.add(worker)
  const slot: WarmSlot = { worker, ready: false }
  list.push(slot)
  warmSlots.set(key, list)
  worker.on('message', (reply: WorkerReply) => {
    if (reply.type === 'warm-ready') { slot.ready = true; return }
    if (reply.type === 'failure') dropSlot(key, slot, true)
  })
  worker.on('error', () => { dropSlot(key, slot, true) })
  worker.on('exit', () => { dropSlot(key, slot, false) })
  slot.timer = setTimeout(() => { dropSlot(key, slot, true) }, WARM_TTL_MS)
  slot.timer.unref()
  worker.send({ type: 'warm' }, () => {})
}

/**
 * Stop workers that are not serving a request. Busy workers belong to an
 * in-flight stream and are left alone so a plugin hot reload can finish it.
 */
export function stopIdleWorkers(): void {
  for (const [key, list] of [...warmSlots]) {
    for (const slot of [...list]) dropSlot(key, slot, true)
  }
  for (const slot of [...residentSlots]) {
    if (!slot.busy) dropResident(slot, true)
  }
}

process.once('exit', () => {
  for (const list of warmSlots.values()) {
    for (const slot of list) { try { slot.worker.kill('SIGKILL') } catch {} }
  }
  for (const slot of residentSlots) { try { slot.worker.kill('SIGKILL') } catch {} }
})

export function runWorker(request: WorkerRequest, signal?: AbortSignal) {
  return RESIDENT ? runResidentWorker(request, signal) : runOneshotWorker(request, signal)
}

function runOneshotWorker(request: WorkerRequest, signal?: AbortSignal) {
  // DSH 管理历史工具结果；SDK 的落盘预览包含临时会话路径，会改写重放前缀。
  // 整份输入的 JSON 字节数覆盖任一结果的 UTF-8 字节数，阈值随本次输入计算。
  const toolResultThresholdKb = Math.max(1, Math.ceil(Buffer.byteLength(JSON.stringify(request.input), 'utf8') / 1024))
  const key = warmKey(request)
  bumpInflight(key, 1)
  const worker = takeWarm(request) ?? forkWorker(request)
  owned.add(worker)
  const queue: ModelEvent[] = []
  let wake: (() => void) | undefined, failure: Error | undefined
  let settled = false, complete = false, exited = false, forced = false
  let cleanupStarted: number | undefined, cleanupReason: string | undefined
  let resolveDone: () => void
  const done = new Promise<void>(resolve => { resolveDone = resolve })
  let deadline: ReturnType<typeof setTimeout> | undefined, reapTimer: ReturnType<typeof setTimeout> | undefined
  let reapEnds = 0
  const groupAlive = (): boolean | undefined => {
    if (!worker.pid) return undefined
    if (process.platform !== 'linux') {
      try { process.kill(-worker.pid, 0); return true } catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH' ? false : undefined }
    }
    try {
      // 只判断本次创建的进程组，不按名称寻找或操作其他进程。
      for (const pid of readdirSync('/proc')) {
        if (!/^\d+$/.test(pid)) continue
        try {
          const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')
          if (Number(fields[2]) === worker.pid && !['Z', 'X'].includes(fields[0])) return true
        } catch {}
      }
      return false
    } catch { return undefined }
  }
  const notify = () => { wake?.(); wake = undefined }
  const detach = () => {
    try { if (worker.connected) worker.disconnect() } catch {}
    worker.stderr?.destroy()
    worker.unref()
  }
  const settle = () => {
    if (settled) return
    settled = true
    bumpInflight(key, -1)
    if (deadline) clearTimeout(deadline)
    if (reapTimer) clearTimeout(reapTimer)
    signal?.removeEventListener('abort', stop)
    notify(); resolveDone!()
  }
  const checkReaped = () => {
    if (settled) return
    if (reapTimer) clearTimeout(reapTimer)
    if (exited && groupAlive() === false) { owned.delete(worker); detach(); settle(); return }
    if (performance.now() >= reapEnds) {
      failure = new LlmError(`无法确认本次 CodeBuddy 进程组已退出（pid=${worker.pid ?? 'unknown'}）`, 'TIMEOUT')
      detach(); settle(); return
    }
    reapTimer = setTimeout(checkReaped, Math.min(20, Math.max(1, reapEnds - performance.now())))
    reapTimer.unref()
  }
  const force = () => {
    if (settled) return
    forced = true
    cleanupReason ??= complete ? 'cleanup-timeout' : 'finalization-timeout'
    if (!complete && !failure && !signal?.aborted) failure = new LlmError('SDK 未及时报告本次请求完成', 'TIMEOUT')
    // 子进程拥有独立进程组；不按名称扫描，也不操作其他 DSH 的进程。
    try { if (worker.pid) process.kill(-worker.pid, 'SIGKILL') } catch {}
    reapEnds = performance.now() + REAP_MS
    checkReaped()
  }
  const arm = (reset = false) => {
    cleanupStarted ??= performance.now()
    if (reset && deadline) { clearTimeout(deadline); deadline = undefined }
    if (!deadline) { deadline = setTimeout(force, GRACE_MS); deadline.unref() }
  }
  const stop = () => {
    if (settled) return
    if (worker.connected) worker.send({ type: 'cancel' }, () => {})
    arm()
  }
  worker.stderr?.on('data', () => {}) // SDK 日志可能含账户信息，不转发或保存；预热进程不接 stderr 管道。
  worker.on('message', (reply: WorkerReply) => {
    if (settled) return
    if (reply.type === 'message') {
      queue.push(reply.message)
      if (reply.message.type === 'response_done' && !complete && !request.search) arm()
    } else if (reply.type === 'complete') {
      if (!complete) { complete = true; arm(!signal?.aborted && !failure) }
    } else if (complete) {
      cleanupReason ??= 'cleanup-error'
      stop()
    } else if (reply.type === 'failure') { failure ??= llmError(reply.failure); stop() }
    notify()
  })
  worker.on('error', error => { failure ??= error; stop(); notify() })
  worker.on('exit', () => {
    exited = true
    if (forced) checkReaped()
  })
  worker.on('close', code => {
    exited = true
    if (settled) { owned.delete(worker); return }
    if (!settled && ((!complete || code !== 0) && !forced) && !failure) failure = new LlmError(`CodeBuddy worker 提前退出（${code}）`, 'SERVER')
    if (forced) checkReaped()
    else if (worker.pid && groupAlive() === true) arm()
    else { owned.delete(worker); settle() }
  })
  signal?.addEventListener('abort', stop, { once: true })
  worker.send({
    type: 'request',
    request: request.search ? request : { ...request, toolResultThresholdKb },
  }, error => { if (error && !settled) { failure ??= error; stop(); notify() } })
  // This request consumed a spare (or went cold); warm the next one behind it.
  // Web search is an occasional one-shot path with its own tool whitelist, so it
  // keeps the cold start instead of holding a spare.
  if (!request.search) ensureWarm(request)
  if (signal?.aborted) stop()
  return {
    done, stop,
    async *messages(): AsyncGenerator<ModelEvent> {
      try {
        while (true) {
          if (queue.length) { yield queue.shift()!; continue }
          if (failure) throw failure
          if (settled) return
          await new Promise<void>(resolve => { wake = resolve })
        }
      } finally { if (!settled) stop() }
    },
    async verify(): Promise<WorkerCleanup> {
      await done
      signal?.throwIfAborted()
      if (failure) throw failure
      if (!complete) throw new Error('模型输出未完整结束')
      return { kind: forced ? 'forced' : 'normal', durationMs: Math.round(performance.now() - (cleanupStarted ?? performance.now())), ...(cleanupReason ? { reason: cleanupReason } : {}) }
    },
  }
}

// --- Resident pool ----------------------------------------------------------
//
// A resident worker serves many requests: authentication and runtime.start run
// once, and every request gets its own SDK session id, AbortController and
// request policy (see worker.ts). The isolation boundary moves from "one
// process per request" to "one session per request", which is what the SDK
// actually keys its state on.

interface ResidentSlot {
  worker: ChildProcess
  key: string
  busy: boolean
  requests: number
  timer?: ReturnType<typeof setTimeout>
  /** Set per request; the slot's own handlers never see request traffic. */
  onRequestMessage?: (reply: WorkerReply) => void
  onRequestExit?: (code: number) => void
}

const residentIdle = new Map<string, ResidentSlot[]>()
const residentSlots = new Set<ResidentSlot>()

/** A parked worker must never hold the host process open on its own. */
function unrefWorker(worker: ChildProcess): void {
  worker.unref()
  ;(worker as unknown as { channel?: { unref?: () => void } }).channel?.unref?.()
}

function refWorker(worker: ChildProcess): void {
  worker.ref()
  ;(worker as unknown as { channel?: { ref?: () => void } }).channel?.ref?.()
}

function dropResident(slot: ResidentSlot, kill: boolean): void {
  residentSlots.delete(slot)
  const list = residentIdle.get(slot.key)
  if (list !== undefined) {
    const index = list.indexOf(slot)
    if (index >= 0) list.splice(index, 1)
    if (list.length === 0) residentIdle.delete(slot.key)
  }
  if (slot.timer !== undefined) clearTimeout(slot.timer)
  slot.worker.removeAllListeners()
  slot.worker.stderr?.removeAllListeners()
  if (kill) { try { slot.worker.kill('SIGKILL') } catch {} }
  owned.delete(slot.worker)
}

/** Take an idle resident worker for this key, or undefined when none is free. */
function takeResident(key: string): ResidentSlot | undefined {
  const list = residentIdle.get(key)
  const index = list?.findIndex(slot => !slot.busy) ?? -1
  if (list === undefined || index < 0) return undefined
  const [slot] = list.splice(index, 1)
  if (list.length === 0) residentIdle.delete(key)
  if (slot.timer !== undefined) { clearTimeout(slot.timer); slot.timer = undefined }
  // The request owns this process now, exactly like a cold fork.
  refWorker(slot.worker)
  return slot
}

function parkResident(slot: ResidentSlot): void {
  const list = residentIdle.get(slot.key) ?? []
  list.push(slot)
  residentIdle.set(slot.key, list)
  if (slot.timer !== undefined) clearTimeout(slot.timer)
  slot.timer = setTimeout(() => dropResident(slot, true), RESIDENT_IDLE_TTL_MS)
  slot.timer.unref()
  unrefWorker(slot.worker)
  // Keep the pool bounded: park at most RESIDENT_IDLE_CAP idle workers overall.
  let total = 0
  for (const list of residentIdle.values()) total += list.length
  while (total > RESIDENT_IDLE_CAP) {
    const oldest = [...residentIdle.values()].flat().find(candidate => candidate !== slot) ?? undefined
    if (oldest === undefined) break
    dropResident(oldest, true)
    total -= 1
  }
}

function runResidentWorker(request: WorkerRequest, signal?: AbortSignal) {
  const toolResultThresholdKb = Math.max(1, Math.ceil(Buffer.byteLength(JSON.stringify(request.input), 'utf8') / 1024))
  const key = warmKey(request)
  bumpInflight(key, 1)
  let reused = takeResident(key)
  // A parked worker can die between parking and dispatch; discarding it here is
  // cheaper than sending into a closed channel.
  while (reused !== undefined && (!reused.worker.connected || reused.worker.exitCode !== null || reused.worker.signalCode !== null)) {
    dropResident(reused, true)
    reused = takeResident(key)
  }
  let slot: ResidentSlot
  if (reused !== undefined) {
    slot = reused
    slot.busy = true
  } else {
    const worker = forkWorker(request)
    owned.add(worker)
    slot = { worker, key, busy: true, requests: 0 }
    residentSlots.add(slot)
    attachResidentHandlers(slot)
  }
  const worker = slot.worker
  const queue: ModelEvent[] = []
  let wake: (() => void) | undefined, failure: Error | undefined
  let settled = false, complete = false, forced = false
  let cleanupStarted: number | undefined, cleanupReason: string | undefined
  let resolveDone: () => void
  const done = new Promise<void>(resolve => { resolveDone = resolve })
  let deadline: ReturnType<typeof setTimeout> | undefined

  const notify = () => { wake?.(); wake = undefined }
  const settle = (reuse: boolean) => {
    if (settled) return
    settled = true
    bumpInflight(key, -1)
    if (deadline) clearTimeout(deadline)
    signal?.removeEventListener('abort', stop)
    if (reuse && complete && !forced && !failure) {
      // Detach this request's handlers before parking. A worker that retires
      // right after replying would otherwise reach the old exit handler, which
      // returns early because the request already settled, and stay parked
      // while dead — the next dispatch then writes into a closed channel.
      slot.onRequestMessage = undefined
      slot.onRequestExit = undefined
      slot.busy = false
      slot.requests += 1
      if (!worker.connected || worker.exitCode !== null || worker.signalCode !== null) dropResident(slot, false)
      else parkResident(slot)
    } else {
      dropResident(slot, true)
    }
    notify(); resolveDone!()
  }
  const force = () => {
    if (settled) return
    forced = true
    cleanupReason ??= complete ? 'cleanup-timeout' : 'finalization-timeout'
    if (!complete && !failure && !signal?.aborted) failure = new LlmError('SDK 未及时报告本次请求完成', 'TIMEOUT')
    try { if (worker.pid) process.kill(-worker.pid, 'SIGKILL') } catch {}
    settle(false)
  }
  const stop = () => {
    if (settled) return
    if (worker.connected) worker.send({ type: 'cancel' }, () => {})
    cleanupStarted ??= performance.now()
    if (!deadline) { deadline = setTimeout(force, GRACE_MS); deadline.unref() }
  }
  slot.onRequestMessage = (reply: WorkerReply) => {
    if (settled) return
    if (reply.type === 'message') {
      queue.push(reply.message)
    } else if (reply.type === 'complete') {
      if (!complete) { complete = true; cleanupStarted ??= performance.now(); settle(reply.retire !== true) }
    } else if (reply.type === 'failure') {
      failure ??= llmError(reply.failure); stop()
    }
    notify()
  }
  slot.onRequestExit = (code: number) => {
    if (settled) return
    if (!complete) failure = new LlmError(`CodeBuddy worker 提前退出（${code}）`, 'SERVER')
    else failure = new Error(`CodeBuddy worker 在请求结束后退出（${code}）`)
    forced = true
    settle(false)
  }
  signal?.addEventListener('abort', stop, { once: true })
  // Dispatch: an idle resident worker was already warmed, so it accepts the
  // request directly; a fresh fork does the same, paying startup inside.
  worker.send({
    type: 'request',
    request: request.search ? request : { ...request, toolResultThresholdKb },
  }, error => { if (error && !settled) { failure ??= error; stop(); notify() } })
  if (signal?.aborted) stop()
  return {
    done, stop,
    async *messages(): AsyncGenerator<ModelEvent> {
      try {
        while (true) {
          if (queue.length) { yield queue.shift()!; continue }
          if (failure) throw failure
          if (settled) return
          await new Promise<void>(resolve => { wake = resolve })
        }
      } finally { if (!settled) stop() }
    },
    async verify(): Promise<WorkerCleanup> {
      await done
      signal?.throwIfAborted()
      if (failure) throw failure
      if (!complete) throw new Error('模型输出未完整结束')
      return { kind: forced ? 'forced' : 'normal', durationMs: Math.round(performance.now() - (cleanupStarted ?? performance.now())), ...(cleanupReason ? { reason: cleanupReason } : {}) }
    },
  }
}

/** Wire the handlers a resident slot needs once; per-request ones are delegated. */
function attachResidentHandlers(slot: ResidentSlot): void {
  const { worker } = slot
  worker.stderr?.on('data', () => {})
  worker.on('message', (reply: WorkerReply) => {
    if (reply.type === 'warm-ready') return
    slot.onRequestMessage?.(reply)
  })
  worker.on('error', () => { if (slot.onRequestExit) slot.onRequestExit(1); else if (!slot.busy) dropResident(slot, true) })
  // An idle worker exits on its own (idle TTL, request cap). Drop it from the
  // pool here; leaving it parked makes the next dispatch send into a dead
  // channel and surface ERR_IPC_CHANNEL_CLOSED to the caller.
  worker.on('exit', code => {
    if (slot.onRequestExit) slot.onRequestExit(code ?? 1)
    else if (!slot.busy) dropResident(slot, false)
  })
  worker.on('disconnect', () => { if (!slot.onRequestExit && !slot.busy) dropResident(slot, false) })
}
