import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { Buffer } from 'node:buffer'
import { realpath } from 'node:fs/promises'
import type { SafeLogger } from '../../logging.js'
import { PLUGIN_VERSION } from '../../version.js'
import type { CursorAcpInbound, CursorAcpLike } from './cursor-process.js'
import { acpHistoryEvents } from '../history-events.js'
import { AcpSessionModelState } from './session-models.js'
import { OpencodeNativeApi, opencodeHasNativeApi, opencodeLoopbackPort, opencodePrivateArgs } from './opencode-native-api.js'

const ACP_REQUEST_TIMEOUT_MS = 60_000
/**
 * A history reader is a fresh ACP process that must replay the whole session.
 * Cold starts and long transcripts routinely exceed the short RPC budget.
 */
const ACP_HISTORY_LOAD_TIMEOUT_MS = 120_000
const ACP_HISTORY_MAX_RAW_BYTES = 64 * 1024 * 1024
const ACP_HISTORY_MAX_RAW_UPDATES = 50_000
/** Reopening the same Session within this window reuses the last replay. */
const HISTORY_CACHE_TTL_MS = 60_000
const HISTORY_CACHE_MAX_BYTES = 32 * 1024 * 1024
const HISTORY_CACHE_MAX_ENTRIES = 8
/** Full agent turns (tools + streaming) routinely exceed the short RPC budget. */
const ACP_PROMPT_TIMEOUT_MS = 10 * 60_000
const ACP_START_TIMEOUT_MS = 20_000
const MAX_ACP_LINE_BYTES = 288 * 1024 * 1024
const MAX_STDERR_CAPTURE_BYTES = 4 * 1024

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export type OpencodeAcpNotification = CursorAcpNotification
export type OpencodeAcpRequest = CursorAcpRequest
export type OpencodeAcpInbound = CursorAcpInbound
export type OpencodeAcpInboundHandler = (message: CursorAcpInbound) => void
export type OpencodeAcpUnavailableHandler = (code: string) => void
export type SpawnOpencodeAcp = (binary: string) => ChildProcessWithoutNullStreams

export interface CursorAcpNotification {
  kind: 'notification'
  method: string
  params: unknown
}

export interface CursorAcpRequest {
  kind: 'request'
  id: string | number
  method: string
  params: unknown
}

export type OpencodeAcpLike = CursorAcpLike

export class OpencodeAcpError extends Error {
  constructor(readonly code: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'OpencodeAcpError'
  }
}

/**
 * Host-local stdio client for one OpenCode CLI ACP process (`opencode acp`).
 * OpenCode natively supports standard Agent Client Protocol (ACP) over stdio.
 */
export class OpencodeAcpClient implements CursorAcpLike {
  private process?: ChildProcessWithoutNullStreams
  private nextId = 1
  private readonly pending = new Map<string | number, PendingRequest>()
  private readonly inboundHandlers = new Set<OpencodeAcpInboundHandler>()
  private readonly unavailableHandlers = new Set<OpencodeAcpUnavailableHandler>()
  private stdoutBuffer: Buffer<ArrayBufferLike> = Buffer.alloc(0)
  private stderrBytes = 0
  private ready = false
  private closed = false
  private failureNotified = false
  private startPromise?: Promise<void>
  private historyBusy = false
  private historyQueue: Promise<void> = Promise.resolve()
  private historyStop?: () => Promise<void>
  /** Native API support is a property of the CLI, not of one spawned process. */
  private cachedNativeApiSupported?: boolean
  /** One idle reader kept warm so the next session open skips a cold CLI start. */
  private prewarmedHistory?: {
    client: OpencodeAcpClient
    ready: Promise<boolean>
    timer: ReturnType<typeof setTimeout>
  }
  private readonly startupAbort = new AbortController()
  private nativeApi?: OpencodeNativeApi
  private readonly archivedSessions = new Set<string>()
  private readonly archivingSessions = new Set<string>()
  /** Freshly replayed transcripts are reused briefly when a Session reopens. */
  private readonly historyCache = new Map<string, { at: number; events: unknown[]; bytes: number }>()
  private historyCacheBytes = 0

  constructor(
    private readonly binary: string = 'opencode',
    private readonly logger?: SafeLogger,
    private readonly spawnAcp?: SpawnOpencodeAcp,
    private readonly options: {
      args?: string[]
      cwd?: string
      historyReader?: boolean
      historyMaxBytes?: number
      historyMaxUpdates?: number
      nativeApiSupported?: boolean
    } = {},
  ) {}

  start(): Promise<void> {
    if (this.closed) return Promise.reject(new OpencodeAcpError('OPENCODE_CLOSED', 'The OpenCode domain is closed.'))
    if (this.ready) return Promise.resolve()
    this.startPromise ??= this.startOnce().finally(() => { this.startPromise = undefined })
    return this.startPromise
  }

  isReady(): boolean { return this.ready }

  async isSessionArchived(sessionId: string, cwd: string): Promise<boolean> {
    if (!this.nativeApi) return this.archivedSessions.has(sessionId)
    const archived = await this.nativeApi.isArchived(sessionId, cwd)
    if (archived) this.archivedSessions.add(sessionId)
    else this.archivedSessions.delete(sessionId)
    return archived
  }

  async archiveSession(sessionId: string, cwd: string): Promise<void> {
    if (!this.ready || !this.nativeApi) throw new OpencodeAcpError('OPENCODE_ARCHIVE_UNAVAILABLE', 'The Host OpenCode native API is unavailable.')
    if (this.busy.has(sessionId) || this.loads.has(sessionId) || this.archivingSessions.has(sessionId)) throw new OpencodeAcpError('PROMPT_IN_PROGRESS', 'Stop the OpenCode reply before archiving.')
    this.archivingSessions.add(sessionId)
    try {
      await this.nativeApi.archive(sessionId, cwd)
      this.archivedSessions.add(sessionId)
    } finally { this.archivingSessions.delete(sessionId) }
  }

  /** Keep one idle reader warm so the next session open skips a cold CLI start. */
  prewarmHistory(): void {
    if (this.options.historyReader || this.closed || !this.ready || this.prewarmedHistory !== undefined) return
    const client = new OpencodeAcpClient(this.binary, this.logger, this.spawnAcp, {
      ...this.options,
      historyReader: true,
      ...(this.cachedNativeApiSupported === undefined ? {} : { nativeApiSupported: this.cachedNativeApiSupported }),
    })
    const timer = setTimeout(() => {
      if (this.prewarmedHistory === entry) this.discardPrewarmedHistory()
    }, 60_000)
    timer.unref?.()
    const entry = { client, ready: client.start().then(() => true, () => false), timer }
    this.prewarmedHistory = entry
  }

  private discardPrewarmedHistory(): void {
    const entry = this.prewarmedHistory
    if (entry === undefined) return
    this.prewarmedHistory = undefined
    clearTimeout(entry.timer)
    void entry.client.close().catch(() => undefined)
  }

  /**
   * Replay a saved session in one temporary ACP process so a history read never
   * interrupts a live turn. OpenCode emits the transcript as `session/update`
   * notifications before `session/load` resolves.
   */
  async history(sessionId: string, cwd: string): Promise<unknown[]> {
    if (this.closed) throw new OpencodeAcpError('OPENCODE_CLOSED', 'The OpenCode domain is closed.')
    // A UI open can request the summary and the first page together. Serialize
    // replays instead of stopping the active reader or failing the second call.
    const previous = this.historyQueue
    let release!: () => void
    this.historyQueue = new Promise<void>(resolve => { release = resolve })
    await previous
    try {
      if (this.closed) throw new OpencodeAcpError('OPENCODE_CLOSED', 'The OpenCode domain is closed.')
      const cached = this.cachedHistory(sessionId)
      if (cached !== undefined) return cached
      this.historyBusy = true
      const prewarmed = this.prewarmedHistory
      if (prewarmed !== undefined) {
        this.prewarmedHistory = undefined
        clearTimeout(prewarmed.timer)
      }
      let client = prewarmed?.client ?? this.createHistoryReader()
      let stopping: Promise<void> | undefined
      const stop = () => stopping ??= client.close()
      this.historyStop = stop
      const updates: CursorAcpInbound[] = []
      let bytes = 0
      let count = 0
      let overflow = false
      const subscribe = (reader: OpencodeAcpClient): (() => void) => reader.onInbound(message => {
        // A history reader has no authority to run tools or wait for approval.
        if (message.kind === 'request') {
          void reader.respondError(message.id, -32601, 'History reader does not support requests.').catch(() => undefined)
          return
        }
        if (message.method !== 'session/update'
          || (message.params as { sessionId?: string } | null)?.sessionId !== sessionId
          || overflow) return
        count++
        bytes += Buffer.byteLength(JSON.stringify(message))
        if (bytes > (this.options.historyMaxBytes ?? ACP_HISTORY_MAX_RAW_BYTES) || count > (this.options.historyMaxUpdates ?? ACP_HISTORY_MAX_RAW_UPDATES)) {
          overflow = true
          void stop().catch(() => undefined)
        } else updates.push(message)
      })
      let unsubscribe = subscribe(client)
      try {
        const ready = prewarmed === undefined ? (await client.start(), true) : await prewarmed.ready
        // A prewarmed reader that failed to start is replaced once, not retried
        // through the cache: the failure is usually a transient cold start.
        if (!ready) {
          unsubscribe()
          client = this.createHistoryReader()
          stopping = undefined
          this.historyStop = () => stopping ??= client.close()
          unsubscribe = subscribe(client)
          await client.start()
        }
        if (this.closed) throw new OpencodeAcpError('OPENCODE_CLOSED', 'OpenCode ACP was closed.')
        await client.call('session/load', { sessionId, cwd, mcpServers: [] }, ACP_HISTORY_LOAD_TIMEOUT_MS)
        if (this.closed) throw new OpencodeAcpError('OPENCODE_CLOSED', 'OpenCode ACP was closed.')
        if (overflow) throw new OpencodeAcpError('OPENCODE_HISTORY_TOO_LARGE', 'OpenCode history exceeds the transfer limit.')
        const events = acpHistoryEvents(updates, sessionId, 'opencode')
        this.rememberHistory(sessionId, events)
        return events
      } catch (error) {
        if (overflow) throw new OpencodeAcpError('OPENCODE_HISTORY_TOO_LARGE', 'OpenCode history exceeds the transfer limit.')
        throw error
      } finally {
        unsubscribe()
        try { await stop() } finally { this.historyStop = undefined; this.historyBusy = false }
      }
    } finally {
      release()
      if (!this.closed) this.prewarmHistory()
    }
  }

  private cachedHistory(sessionId: string): unknown[] | undefined {
    const entry = this.historyCache.get(sessionId)
    if (entry === undefined) return undefined
    if (Date.now() - entry.at > HISTORY_CACHE_TTL_MS) {
      this.historyCache.delete(sessionId)
      this.historyCacheBytes -= entry.bytes
      return undefined
    }
    return entry.events
  }

  private rememberHistory(sessionId: string, events: unknown[]): void {
    const bytes = Buffer.byteLength(JSON.stringify(events))
    if (bytes > HISTORY_CACHE_MAX_BYTES) return
    this.forgetHistory(sessionId)
    while (this.historyCache.size >= HISTORY_CACHE_MAX_ENTRIES || this.historyCacheBytes + bytes > HISTORY_CACHE_MAX_BYTES) {
      const oldest = this.historyCache.keys().next().value
      if (oldest === undefined) break
      this.forgetHistory(oldest)
    }
    this.historyCache.set(sessionId, { at: Date.now(), events, bytes })
    this.historyCacheBytes += bytes
  }

  private forgetHistory(sessionId: string): void {
    const entry = this.historyCache.get(sessionId)
    if (entry === undefined) return
    this.historyCache.delete(sessionId)
    this.historyCacheBytes -= entry.bytes
  }

  private createHistoryReader(): OpencodeAcpClient {
    return new OpencodeAcpClient(this.binary, this.logger, this.spawnAcp, {
      ...this.options,
      historyReader: true,
      ...(this.cachedNativeApiSupported === undefined ? {} : { nativeApiSupported: this.cachedNativeApiSupported }),
    })
  }

  private readonly models = new Map<string, AcpSessionModelState>()
  private readonly loads = new Map<string, Promise<unknown>>()
  private readonly busy = new Set<string>()

  async call(method: string, params: unknown, timeoutMs?: number): Promise<unknown> {
    if (!this.ready) throw new OpencodeAcpError('OPENCODE_UNAVAILABLE', 'OpenCode ACP is not ready.')
    const p = isRecord(params) ? params : {}
    const id = typeof p.sessionId === 'string' ? p.sessionId : undefined
    if (id && this.archivingSessions.has(id)) throw new OpencodeAcpError('ACP_SESSION_BUSY', 'The OpenCode session is being archived.')
    if (id && this.archivedSessions.has(id) && ['session/load', 'session/prompt', 'dsh/selectModel'].includes(method)) throw new OpencodeAcpError('ACP_SESSION_ARCHIVED', 'This OpenCode session is archived.')
    const budget = timeoutMs ?? (method === 'session/prompt' ? ACP_PROMPT_TIMEOUT_MS : ACP_REQUEST_TIMEOUT_MS)
    if (method === 'session/load' && id) {
      // Re-reading models must never replay history into an active conversation.
      if (this.models.has(id)) return { sessionId: id }
      const pending = this.loads.get(id)
      if (pending) return pending
      const load = Promise.resolve().then(() => this.loadSession(method, params, budget, id))
      this.loads.set(id, load)
      try { return await load } finally { this.loads.delete(id) }
    }
    if (method === 'session/new') return this.loadSession(method, params, budget)
    if (method === 'dsh/sessionModels' || method === 'dsh/selectModel') {
      const models = id ? this.models.get(id) : undefined
      if (!models) throw new OpencodeAcpError('ACP_SESSION_NOT_LOADED', 'Load the OpenCode session before selecting its model.')
      if (method === 'dsh/sessionModels') return models.catalog()
      if (this.busy.has(id!)) throw new OpencodeAcpError('PROMPT_IN_PROGRESS', 'Stop the OpenCode reply before changing its model.')
      this.busy.add(id!)
      try {
        const result = await models.select(id!, p.model, p.reasoningEffort, (method, params) => this.request(method, params, budget))
        this.publish({ kind: 'notification', method: 'session/update', params: { sessionId: id,
          update: { sessionUpdate: 'model_selection', selected: result.selected } } })
        return result
      } finally { this.busy.delete(id!) }
    }
    if (method === 'session/prompt' && id) {
      if (this.busy.has(id)) throw new OpencodeAcpError('PROMPT_IN_PROGRESS', 'The OpenCode session is busy.')
      this.forgetHistory(id)
      this.busy.add(id)
      try { return await this.request(method, params, budget) } finally { this.busy.delete(id); this.forgetHistory(id) }
    }
    const result = await this.request(method, params, budget)
    const nativeApi = this.nativeApi
    if (method === 'session/list' && nativeApi && isRecord(result) && Array.isArray(result.sessions)) {
      // ACP list may return archived native records, including after a restart.
      // Recheck every item against OpenCode; process-local caches are insufficient.
      if (result.sessions.length > 1000) throw new OpencodeAcpError('INVALID_MESSAGE', 'The OpenCode catalog page is too large.')
      const items = result.sessions
      const archivedItems = new Map<number, boolean>()
      let next = 0
      await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
        for (;;) {
          const index = next++
          if (index >= items.length) return
          const item = items[index]
          if (!isRecord(item) || typeof item.sessionId !== 'string' || typeof item.cwd !== 'string') continue
          const cwd = await realpath(item.cwd).catch(() => undefined)
          if (!cwd) continue
          const archived = await nativeApi.isArchived(item.sessionId, cwd)
          if (archived) this.archivedSessions.add(item.sessionId)
          else this.archivedSessions.delete(item.sessionId)
          archivedItems.set(index, archived)
        }
      }))
      // The gateway retains authority for archived history, but excludes these
      // entries from its public/default catalog.
      const sessions = items.flatMap((item, index) => archivedItems.has(index)
        ? [{ ...(item as Record<string, unknown>), archived: archivedItems.get(index)! }] : [])
      return { ...result, sessions }
    }
    return result
  }

  private async loadSession(method: string, params: unknown, budget: number, sessionId?: string): Promise<unknown> {
    const result = await this.request(method, params, budget)
    const returnedId = isRecord(result) && typeof result.sessionId === 'string' ? result.sessionId : undefined
    const id = sessionId ?? returnedId
    if (!this.ready || !id || (sessionId && returnedId && returnedId !== sessionId)) {
      throw new OpencodeAcpError('ACP_INVALID_SESSION', 'OpenCode returned an invalid session.')
    }
    const models = new AcpSessionModelState('opencode')
    models.update(result)
    this.models.set(id, models)
    return result
  }

  private publish(message: CursorAcpInbound): void {
    for (const handler of this.inboundHandlers) handler(message)
  }

  async respond(id: string | number, result: unknown): Promise<void> {
    this.write({ jsonrpc: '2.0', id, result })
  }

  async respondError(id: string | number, code: number, message: string): Promise<void> {
    this.write({ jsonrpc: '2.0', id, error: { code, message } })
  }

  onInbound(handler: OpencodeAcpInboundHandler): () => void {
    this.inboundHandlers.add(handler)
    return () => this.inboundHandlers.delete(handler)
  }

  onUnavailable(handler: OpencodeAcpUnavailableHandler): () => void {
    this.unavailableHandlers.add(handler)
    return () => this.unavailableHandlers.delete(handler)
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.startupAbort.abort()
    this.ready = false
    this.models.clear()
    this.discardPrewarmedHistory()
    this.historyCache.clear()
    this.historyCacheBytes = 0
    this.nativeApi?.close()
    this.failPending(new OpencodeAcpError('OPENCODE_CLOSED', 'OpenCode ACP was closed.'))
    const history = this.historyStop?.()
    const child = this.process
    this.process = undefined
    if (child === undefined || child.exitCode !== null || child.killed) { await history; return }
    await Promise.all([history, new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        resolve()
      }, 2_000)
      timer.unref?.()
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      child.kill('SIGTERM')
    })])
  }

  private async startOnce(): Promise<void> {
    if (this.process !== undefined) {
      throw new OpencodeAcpError('OPENCODE_STARTING', 'OpenCode ACP is already starting.')
    }
    let child: ChildProcessWithoutNullStreams
    if (this.spawnAcp) child = this.spawnAcp(this.binary)
    else {
      const args = this.options.args ?? ['acp']
      const nativeApiSupported = this.options.nativeApiSupported ?? this.cachedNativeApiSupported
        ?? await opencodeHasNativeApi(this.binary, args, this.options.cwd, this.startupAbort.signal)
      this.cachedNativeApiSupported = nativeApiSupported
      const port = nativeApiSupported ? await opencodeLoopbackPort() : undefined
      if (this.closed) throw new OpencodeAcpError('OPENCODE_CLOSED', 'OpenCode ACP was closed.')
      if (port !== undefined) this.nativeApi = new OpencodeNativeApi(`http://127.0.0.1:${port}`)
      child = spawn(this.binary, opencodePrivateArgs(args, port), {
        cwd: this.options.cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
        env: { ...process.env, ...(this.nativeApi ? { OPENCODE_SERVER_USERNAME: 'opencode', OPENCODE_SERVER_PASSWORD: this.nativeApi.password } : {}) },
      })
    }
    this.process = child
    this.failureNotified = false
    this.stdoutBuffer = Buffer.alloc(0)
    this.stderrBytes = 0
    child.stdout.on('data', chunk => {
      if (this.process === child) this.consumeStdout(Buffer.from(chunk as Uint8Array))
    })
    child.stderr.on('data', chunk => {
      if (this.process !== child) return
      this.stderrBytes = Math.min(MAX_STDERR_CAPTURE_BYTES, this.stderrBytes + Buffer.byteLength(chunk))
    })
    child.on('error', error => {
      if (this.process === child) this.handleProcessFailure('OPENCODE_BINARY_UNAVAILABLE', error)
    })
    child.on('exit', (code, signal) => {
      if (this.process !== child) return
      this.process = undefined
      this.ready = false
      this.nativeApi?.close()
      this.nativeApi = undefined
      this.models.clear()
      void this.historyStop?.().catch(() => undefined)
      this.failPending(new OpencodeAcpError('OPENCODE_ACP_EXITED', 'OpenCode ACP exited unexpectedly.'))
      if (!this.closed) {
        this.logger?.warn('OpenCode ACP exited', {
          code: code ?? 'none',
          signal: signal ?? 'none',
          stderrBytes: this.stderrBytes,
        })
        this.notifyUnavailable('OPENCODE_ACP_EXITED')
      }
    })

    try {
      await this.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
        clientInfo: {
          name: 'deepseek_harness_remote',
          version: PLUGIN_VERSION,
        },
      }, ACP_START_TIMEOUT_MS)
      if (this.closed || this.process !== child) throw new OpencodeAcpError('OPENCODE_CLOSED', 'OpenCode ACP was closed.')
      this.ready = true
      this.logger?.info('OpenCode ACP ready')
    } catch (error) {
      child.kill('SIGTERM')
      if (error instanceof OpencodeAcpError) throw error
      throw new OpencodeAcpError('OPENCODE_INITIALIZE_FAILED', 'OpenCode ACP initialization failed.', { cause: error })
    }
  }

  private request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const id = this.nextId++
    const result = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new OpencodeAcpError('OPENCODE_REQUEST_TIMEOUT', 'OpenCode ACP request timed out.'))
      }, timeoutMs)
      timer.unref?.()
      this.pending.set(id, { resolve, reject, timer })
    })
    try {
      this.write({ jsonrpc: '2.0', id, method, params })
    } catch (error) {
      const pending = this.takePending(id)
      pending?.reject(error instanceof Error ? error : new Error('OpenCode ACP write failed.'))
    }
    return result
  }

  private write(message: unknown): void {
    const child = this.process
    if (child === undefined || child.stdin.destroyed || !child.stdin.writable) {
      throw new OpencodeAcpError('OPENCODE_UNAVAILABLE', 'OpenCode ACP is not available.')
    }
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private consumeStdout(chunk: Buffer): void {
    this.stdoutBuffer = this.stdoutBuffer.length === 0 ? chunk : Buffer.concat([this.stdoutBuffer, chunk])
    if (this.stdoutBuffer.length > MAX_ACP_LINE_BYTES) {
      this.handleProcessFailure(
        'OPENCODE_RESPONSE_TOO_LARGE',
        new Error('OpenCode ACP emitted an oversized JSONL message.'),
      )
      return
    }
    let newline = this.stdoutBuffer.indexOf(0x0a)
    while (newline >= 0) {
      const line = this.stdoutBuffer.subarray(0, newline)
      this.stdoutBuffer = this.stdoutBuffer.subarray(newline + 1)
      if (line.length > 0) this.handleLine(line)
      newline = this.stdoutBuffer.indexOf(0x0a)
    }
  }

  private handleLine(line: Buffer): void {
    let value: unknown
    try {
      value = JSON.parse(line.toString('utf8'))
    } catch {
      this.handleProcessFailure('OPENCODE_INVALID_RESPONSE', new Error('OpenCode ACP emitted invalid JSON.'))
      return
    }
    if (!isRecord(value)) {
      this.handleProcessFailure('OPENCODE_INVALID_RESPONSE', new Error('OpenCode ACP emitted an invalid message.'))
      return
    }
    if ((typeof value.id === 'number' || typeof value.id === 'string') && ('result' in value || 'error' in value)) {
      const pending = this.takePending(value.id)
      if (pending === undefined) return
      if ('error' in value && value.error !== undefined) {
        pending.reject(new OpencodeAcpError('OPENCODE_UPSTREAM_ERROR', safeUpstreamError(value.error)))
      } else {
        pending.resolve(value.result)
      }
      return
    }
    if (typeof value.method !== 'string' || value.method.length === 0 || value.method.length > 160) return
    const params = value.params ?? {}
    // session/update is always a live notification; never treat it as an approval request.
    const inbound: CursorAcpInbound = value.method !== 'session/update'
      && (typeof value.id === 'string' || typeof value.id === 'number')
      ? { kind: 'request', id: value.id, method: value.method, params }
      : { kind: 'notification', method: value.method, params }
    if (inbound.kind === 'request' && isRecord(params) && typeof params.sessionId === 'string' && this.loads.has(params.sessionId)) {
      void this.respondError(inbound.id, -32600, 'OpenCode session is not loaded.').catch(() => undefined)
      return
    }
    if (inbound.kind === 'notification' && inbound.method === 'session/update' && isRecord(params) && typeof params.sessionId === 'string') {
      this.models.get(params.sessionId)?.update(params.update)
      // session/load replays belong to the separate history reader, not live UI.
      if (this.loads.has(params.sessionId) && !this.options.historyReader) return
    }
    this.publish(inbound)
  }

  private handleProcessFailure(code: string, cause: Error): void {
    void this.historyStop?.().catch(() => undefined)
    this.nativeApi?.close()
    this.nativeApi = undefined
    this.ready = false
    this.models.clear()
    this.failPending(new OpencodeAcpError(code, 'OpenCode ACP communication failed.', { cause }))
    const child = this.process
    this.process = undefined
    child?.kill('SIGTERM')
    this.logger?.warn('OpenCode ACP communication failed', { code })
    if (!this.closed) this.notifyUnavailable(code)
  }

  private notifyUnavailable(code: string): void {
    if (this.failureNotified) return
    this.failureNotified = true
    for (const handler of this.unavailableHandlers) handler(code)
  }

  private takePending(id: string | number): PendingRequest | undefined {
    const pending = this.pending.get(id)
    if (pending === undefined) return undefined
    this.pending.delete(id)
    clearTimeout(pending.timer)
    return pending
  }

  private failPending(error: Error): void {
    for (const id of [...this.pending.keys()]) this.takePending(id)?.reject(error)
  }
}

function safeUpstreamError(value: unknown): string {
  if (!isRecord(value) || typeof value.message !== 'string') return 'OpenCode ACP rejected the request.'
  const message = value.message.toLowerCase()
  if (message.includes('auth') || message.includes('login') || message.includes('api key')) {
    return 'OpenCode ACP authentication failed.'
  }
  if (message.includes('not initialized')) return 'OpenCode ACP is not initialized.'
  return 'OpenCode ACP rejected the request.'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
