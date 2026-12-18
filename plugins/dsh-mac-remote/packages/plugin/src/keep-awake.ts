import { spawn, type ChildProcess } from 'node:child_process'
import type { SafeLogger } from './logging.js'

export interface KeepAwakeStatus {
  enabled: boolean
  supported: boolean
  running: boolean
  pid?: number
  lastError?: string
}

export interface KeepAwakeOptions {
  /** Spawn implementation override for tests. */
  spawn?: typeof spawn
  /** Platform override for tests. */
  platform?: NodeJS.Platform
  /** Executable used to keep the machine awake; defaults to macOS caffeinate. */
  command?: string
  /** Arguments passed to the keep-awake executable. */
  args?: readonly string[]
}

const DEFAULT_ARGS = ['-i', '-s'] as const

/**
 * Keeps a macOS client awake while the Remote plugin is active in client role.
 * Uses `caffeinate -i -s`: idle sleep and system sleep on AC power stay off.
 * Closing the lid still sleeps on Macs without clamshell mode; that is outside
 * what a user-space process can prevent.
 */
export class KeepAwakeSupervisor {
  private child?: ChildProcess
  private wanted = false
  private disposed = false
  private lastError?: string
  private readonly spawnFn: typeof spawn
  private readonly platform: NodeJS.Platform
  private readonly command: string
  private readonly args: readonly string[]

  constructor(private readonly logger?: SafeLogger, options: KeepAwakeOptions = {}) {
    this.spawnFn = options.spawn ?? spawn
    this.platform = options.platform ?? process.platform
    this.command = options.command ?? 'caffeinate'
    this.args = options.args ?? DEFAULT_ARGS
  }

  /** Whether this platform supports the keep-awake process. */
  get supported(): boolean {
    return this.platform === 'darwin'
  }

  status(): KeepAwakeStatus {
    return {
      enabled: this.wanted,
      supported: this.supported,
      running: this.child !== undefined && this.child.exitCode === null && !this.child.killed,
      ...(this.child?.pid === undefined ? {} : { pid: this.child.pid }),
      ...(this.lastError === undefined ? {} : { lastError: this.lastError }),
    }
  }

  /** Start or stop the keep-awake process to match `enabled`. Safe to call repeatedly. */
  setEnabled(enabled: boolean): void {
    this.wanted = enabled
    if (this.disposed) return
    if (enabled) this.ensureRunning()
    else this.stopChild()
  }

  /** Stop the child and refuse future starts. */
  dispose(): void {
    this.disposed = true
    this.wanted = false
    this.stopChild()
  }

  private ensureRunning(): void {
    if (!this.supported) return
    if (this.child !== undefined && this.child.exitCode === null && !this.child.killed) return
    this.lastError = undefined
    let child: ChildProcess
    try {
      child = this.spawnFn(this.command, [...this.args], { stdio: 'ignore' })
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.logger?.warn('keep-awake process could not start', { code: 'KEEP_AWAKE_START_FAILED' })
      return
    }
    this.child = child
    child.once('error', error => {
      if (this.child === child) this.child = undefined
      this.lastError = error instanceof Error ? error.message : String(error)
      this.logger?.warn('keep-awake process failed', { code: 'KEEP_AWAKE_FAILED' })
    })
    child.once('exit', () => {
      if (this.child === child) this.child = undefined
      // Unexpected exit while still wanted: restart once to survive transient
      // signals; a deliberate stop() clears `wanted` first.
      if (this.wanted && !this.disposed) {
        this.lastError = 'exited unexpectedly'
        this.ensureRunning()
      }
    })
  }

  private stopChild(): void {
    const child = this.child
    this.child = undefined
    if (child === undefined) return
    try {
      child.kill()
    } catch {
      // Process already gone.
    }
  }
}
