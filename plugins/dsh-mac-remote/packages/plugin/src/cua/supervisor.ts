import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { SafeLogger } from '../logging.js'
import { tunnelArgs, type ResolvedCuaClientConfig } from './config.js'
import { parseCommandLine } from './profile.js'

export type CuaSupervisorPhase = 'disabled' | 'waiting-config' | 'starting' | 'running' | 'degraded' | 'stopped'

export interface CuaProcessStatus {
  running: boolean
  pid?: number
  restarts: number
  lastError?: string
  lastExitAt?: number
}

export interface CuaGatewayStatus extends CuaProcessStatus {
  healthy: boolean
  lastCheckAt?: number
}

export interface CuaSupervisorStatus {
  enabled: boolean
  phase: CuaSupervisorPhase
  gateway: CuaGatewayStatus
  tunnel: CuaProcessStatus
  endpoint: string
  tunnelTarget?: string
  error?: string
}

export interface CuaSupervisorOptions {
  /** Spawn function override for tests. */
  spawn?: typeof spawn
  /** Health-check override for tests; resolves true when the MCP endpoint answers initialize. */
  checkHealth?: (endpoint: string, timeoutMs: number) => Promise<boolean>
  /** MCP endpoint used for the health check; defaults to the loopback gateway URL. */
  healthUrl?: string
  /** Path to the built-in gateway entry; defaults to the sibling gateway-bin.js of the built bundle. */
  gatewayEntry?: string
  /** Prepares the cua-mcp profile before processes start; failures surface in the status. */
  prepare?: () => Promise<void>
}

const MAX_LOG_LINES = 20
const STOP_GRACE_MS = 2_000

/**
 * Supervises the Mac-side Computer Use channel: starts the stdio-to-HTTP gateway
 * (`cua-mcp` through supergateway) and the SSH reverse tunnel to the server, checks
 * the gateway endpoint periodically, and restarts either process with capped backoff.
 */
export class CuaClientSupervisor {
  private stopped = true
  private phase: CuaSupervisorPhase = 'disabled'
  private gateway?: ChildProcess
  private tunnel?: ChildProcess
  private gatewayRestarts = 0
  private tunnelRestarts = 0
  private gatewayLastError?: string
  private tunnelLastError?: string
  private gatewayLastExitAt?: number
  private tunnelLastExitAt?: number
  private gatewayHealthy = false
  private lastCheckAt?: number
  private error?: string
  private gatewayLogs: string[] = []
  private tunnelLogs: string[] = []
  private healthTimer?: ReturnType<typeof setInterval>
  private restartTimer?: ReturnType<typeof setTimeout>
  private restartDelayMs: number
  private healthInFlight = false
  private readonly spawnFn: typeof spawn
  private readonly checkHealth: (endpoint: string, timeoutMs: number) => Promise<boolean>
  private readonly healthUrl: string
  private readonly gatewayEntry: string
  private readonly profileReady: Promise<void> | undefined

  constructor(
    private readonly config: ResolvedCuaClientConfig,
    private readonly logger: SafeLogger,
    options: CuaSupervisorOptions = {},
  ) {
    this.spawnFn = options.spawn ?? spawn
    // The built-in gateway exposes an idempotent /health probe. Never use an
    // MCP initialize as the default probe: initialize starts a fresh session
    // and would replace the child process while the Host is connected.
    this.checkHealth = options.checkHealth ?? (config.builtinGateway ? defaultGatewayHealth : defaultCheckHealth)
    this.healthUrl = options.healthUrl ?? (config.builtinGateway
      ? `http://127.0.0.1:${config.port}/health`
      : `http://127.0.0.1:${config.port}/mcp`)
    this.gatewayEntry = options.gatewayEntry ?? fileURLToPath(new URL('./gateway-bin.js', import.meta.url))
    this.profileReady = options.prepare?.()
    this.restartDelayMs = config.restartInitialDelayMs
  }

  /** Whether the tunnel target is configured; without it the supervisor waits instead of spawning. */
  get configured(): boolean {
    return this.config.sshTarget.trim() !== ''
  }

  start(): void {
    this.stopped = false
    if (!this.configured) {
      this.phase = 'waiting-config'
      this.error = 'CUA_SSH_TARGET_MISSING'
      return
    }
    this.error = undefined
    this.phase = 'starting'
    if (this.profileReady === undefined) { this.beginProcesses(); return }
    void this.profileReady.then(
      () => { if (!this.stopped) this.beginProcesses() },
      (error: unknown) => {
        if (this.stopped) return
        this.phase = 'degraded'
        this.error = error instanceof Error ? error.message : String(error)
      },
    )
  }

  private beginProcesses(): void {
    this.startGateway()
    this.startTunnel()
    this.healthTimer = setInterval(() => void this.checkOnce(), this.config.healthIntervalMs)
    this.healthTimer.unref?.()
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.phase = 'stopped'
    if (this.healthTimer !== undefined) { clearInterval(this.healthTimer); this.healthTimer = undefined }
    if (this.restartTimer !== undefined) { clearTimeout(this.restartTimer); this.restartTimer = undefined }
    await Promise.all([this.stopProcess('gateway'), this.stopProcess('tunnel')])
  }

  status(): CuaSupervisorStatus {
    return {
      enabled: this.configured,
      phase: this.phase,
      gateway: {
        running: this.isAlive(this.gateway),
        ...(this.gateway?.pid === undefined ? {} : { pid: this.gateway.pid }),
        restarts: this.gatewayRestarts,
        healthy: this.gatewayHealthy,
        ...(this.gatewayLastError === undefined ? {} : { lastError: this.gatewayLastError }),
        ...(this.gatewayLastExitAt === undefined ? {} : { lastExitAt: this.gatewayLastExitAt }),
        ...(this.lastCheckAt === undefined ? {} : { lastCheckAt: this.lastCheckAt }),
      },
      tunnel: {
        running: this.isAlive(this.tunnel),
        ...(this.tunnel?.pid === undefined ? {} : { pid: this.tunnel.pid }),
        restarts: this.tunnelRestarts,
        ...(this.tunnelLastError === undefined ? {} : { lastError: this.tunnelLastError }),
        ...(this.tunnelLastExitAt === undefined ? {} : { lastExitAt: this.tunnelLastExitAt }),
      },
      endpoint: this.healthUrl,
      ...(this.config.sshTarget === '' ? {} : { tunnelTarget: this.config.sshTarget }),
      ...(this.error === undefined ? {} : { error: this.error }),
    }
  }

  /** Recent gateway and tunnel output, newest last, for the settings panel diagnostics. */
  recentLogs(): { gateway: string[]; tunnel: string[] } {
    return { gateway: [...this.gatewayLogs], tunnel: [...this.tunnelLogs] }
  }

  private isAlive(child: ChildProcess | undefined): boolean {
    return child !== undefined && child.exitCode === null && !child.killed
  }

  private startGateway(): void {
    if (this.stopped) return
    const env: NodeJS.ProcessEnv = { ...process.env, ...this.config.gatewayEnv }
    try {
      const child = this.config.builtinGateway
        ? this.spawnFn(process.execPath, [this.gatewayEntry, '--port', String(this.config.port), '--', ...parseCommandLine(this.config.dshCommand)], {
            env, stdio: ['ignore', 'pipe', 'pipe'],
          })
        : this.spawnFn(this.config.gatewayCommand, this.config.gatewayArgs, {
            env, stdio: ['ignore', 'pipe', 'pipe'],
          })
      this.gateway = child
      this.capture(child, 'gateway')
      child.on('error', error => this.handleExit('gateway', error))
      child.on('exit', (code, signal) => this.handleExit('gateway', new Error(`gateway exited (${code ?? signal})`)))
      this.logger.info('cua gateway started', { pid: child.pid, port: this.config.port })
    } catch (error) {
      this.handleExit('gateway', error instanceof Error ? error : new Error(String(error)))
    }
  }

  private startTunnel(): void {
    if (this.stopped) return
    try {
      const child = this.spawnFn(this.config.sshBinary, tunnelArgs(this.config), {
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      this.tunnel = child
      this.capture(child, 'tunnel')
      child.on('error', error => this.handleExit('tunnel', error))
      child.on('exit', (code, signal) => this.handleExit('tunnel', new Error(`tunnel exited (${code ?? signal})`)))
      this.logger.info('cua tunnel started', { pid: child.pid })
    } catch (error) {
      this.handleExit('tunnel', error instanceof Error ? error : new Error(String(error)))
    }
  }

  private capture(child: ChildProcess, kind: 'gateway' | 'tunnel'): void {
    const push = (chunk: unknown): void => {
      const lines = String(chunk).split(/\r?\n/).filter(line => line.trim() !== '')
      const target = kind === 'gateway' ? this.gatewayLogs : this.tunnelLogs
      for (const line of lines) target.push(line.slice(0, 500))
      if (target.length > MAX_LOG_LINES) target.splice(0, target.length - MAX_LOG_LINES)
    }
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', push)
    child.stderr?.on('data', push)
  }

  private handleExit(kind: 'gateway' | 'tunnel', reason: Error): void {
    const current = kind === 'gateway' ? this.gateway : this.tunnel
    if (kind === 'gateway') this.gateway = undefined
    else this.tunnel = undefined
    if (current !== undefined) current.removeAllListeners()
    if (kind === 'gateway') {
      this.gatewayLastError = errorMessage(reason)
      this.gatewayLastExitAt = Date.now()
      this.gatewayHealthy = false
    } else {
      this.tunnelLastError = errorMessage(reason)
      this.tunnelLastExitAt = Date.now()
    }
    if (this.stopped) return
    this.phase = 'degraded'
    this.logger.warn(`cua ${kind} stopped; restarting`, { code: 'CUA_PROCESS_EXIT', reason: errorMessage(reason) })
    this.scheduleRestart()
  }

  private scheduleRestart(): void {
    if (this.stopped || this.restartTimer !== undefined) return
    const delay = this.restartDelayMs
    this.restartDelayMs = Math.min(this.restartDelayMs * 2, this.config.restartMaxDelayMs)
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined
      if (this.stopped) return
      if (!this.isAlive(this.gateway)) { this.gatewayRestarts++; this.startGateway() }
      if (!this.isAlive(this.tunnel)) { this.tunnelRestarts++; this.startTunnel() }
      this.phase = 'starting'
    }, delay)
    this.restartTimer.unref?.()
  }

  private async checkOnce(): Promise<void> {
    if (this.stopped || this.healthInFlight) return
    if (!this.isAlive(this.gateway)) return
    this.healthInFlight = true
    try {
      const healthy = await this.checkHealth(this.healthUrl, this.config.healthTimeoutMs)
      if (this.stopped) return
      this.lastCheckAt = Date.now()
      const wasHealthy = this.gatewayHealthy
      this.gatewayHealthy = healthy
      if (healthy) {
        this.phase = this.isAlive(this.tunnel) ? 'running' : 'degraded'
        this.restartDelayMs = this.config.restartInitialDelayMs
        this.error = undefined
      } else {
        this.phase = 'degraded'
        this.error = 'CUA_GATEWAY_UNHEALTHY'
        if (wasHealthy) {
          this.logger.warn('cua gateway health check failed; restarting gateway', { code: 'CUA_GATEWAY_UNHEALTHY' })
          await this.stopProcess('gateway')
          if (!this.stopped) { this.gatewayRestarts++; this.startGateway() }
        }
      }
    } finally {
      this.healthInFlight = false
    }
  }

  private async stopProcess(kind: 'gateway' | 'tunnel'): Promise<void> {
    const child = kind === 'gateway' ? this.gateway : this.tunnel
    if (child === undefined || !this.isAlive(child)) return
    if (kind === 'gateway') this.gateway = undefined
    else this.tunnel = undefined
    child.removeAllListeners()
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL') } catch { /* already gone */ }
        resolve()
      }, STOP_GRACE_MS)
      timer.unref?.()
      child.once('exit', () => { clearTimeout(timer); resolve() })
      try { child.kill('SIGTERM') } catch { clearTimeout(timer); resolve() }
    })
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Probe the built-in gateway without starting or resetting an MCP session. */
export async function defaultGatewayHealth(endpoint: string, timeoutMs: number): Promise<boolean> {
  try {
    const response = await fetch(endpoint, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) })
    if (!response.ok) return false
    const value: unknown = await response.json()
    return typeof value === 'object' && value !== null && (value as { ok?: unknown }).ok === true
  } catch {
    return false
  }
}

/** Send one MCP initialize request to a third-party loopback gateway; any successful response means it is serving. */
export async function defaultCheckHealth(endpoint: string, timeoutMs: number): Promise<boolean> {
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'dsh-mac-remote', version: '0.1' } },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    return response.ok
  } catch {
    return false
  }
}
