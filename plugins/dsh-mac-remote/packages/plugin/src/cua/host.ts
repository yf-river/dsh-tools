import type { Context } from '@deepseek-ai/cordis'
import type { SafeLogger } from '../logging.js'
import type { ResolvedCuaHostConfig } from './config.js'

/** Structural view of the mcp-manager service this plugin contributes a server to. */
export interface McpManagerLike {
  register(name: string, entry: Record<string, unknown>): () => void
  list?(): Array<{ name: string; configured?: boolean; status?: Record<string, unknown> }>
}

export interface CuaMcpStatus {
  enabled: boolean
  serverName: string
  endpoint: string
  registered: boolean
  state?: string
  toolCount?: number
  lastError?: string
  error?: string
}

/**
 * Registers the Computer Use MCP server with the Host's mcp-manager so the
 * server-side sessions receive mcp__<serverName>__cua_* tools. The registration
 * lasts for the owning plugin's lifetime and is withdrawn on close.
 */
export class CuaHostRegistrar {
  private dispose?: () => void
  private disposeEffect?: () => void
  private mcpManager?: McpManagerLike
  private error?: string
  private started = false

  constructor(
    private readonly config: ResolvedCuaHostConfig,
    private readonly logger: SafeLogger,
  ) {}

  get enabled(): boolean {
    return this.config.mcpServerName !== ''
  }

  /** Mount the MCP manager dependency and register the server entry. */
  start(ctx: Context, enabled: boolean): void {
    if (!enabled || this.started) return
    this.started = true
    ctx.inject(['mcpManager'], managerContext => {
      const disposeEffect = managerContext.effect(() => {
        const manager = managerContext.get('mcpManager') as McpManagerLike | undefined
        if (manager === undefined) return () => undefined
        this.mcpManager = manager
        try {
          const dispose = manager.register(this.config.mcpServerName, {
            transport: 'streamable-http',
            url: this.config.endpoint,
            toolCallTimeoutMs: this.config.toolCallTimeoutMs,
            startupTimeoutMs: this.config.startupTimeoutMs,
            toolLoading: this.config.toolLoading,
            reconnect: { enabled: true, maxDelayMs: 30_000 },
          })
          this.dispose = dispose
          this.error = undefined
          this.logger.info('cua mcp client registered', { serverName: this.config.mcpServerName, endpoint: this.config.endpoint })
          return () => {
            this.dispose = undefined
            dispose()
          }
        } catch (error) {
          this.error = error instanceof Error ? error.message : String(error)
          this.logger.warn('cua mcp client registration failed', { code: 'CUA_MCP_REGISTER_FAILED', reason: this.error })
          return () => undefined
        }
      }, 'dsh-mac-remote cua mcp client')
      this.disposeEffect = () => { void disposeEffect() }
    })
  }

  /** Withdraw the MCP client registration while the plugin stays active. */
  stop(): void {
    this.disposeEffect?.()
    this.disposeEffect = undefined
    this.dispose = undefined
  }

  status(): CuaMcpStatus {
    const view = this.mcpManager?.list?.().find(entry => entry.name === this.config.mcpServerName)
    const state = typeof view?.status?.state === 'string' ? view.status.state : undefined
    return {
      enabled: this.enabled,
      serverName: this.config.mcpServerName,
      endpoint: this.config.endpoint,
      registered: this.dispose !== undefined,
      ...(state === undefined ? {} : { state }),
      ...(typeof view?.status?.toolCount === 'number' ? { toolCount: view.status.toolCount } : {}),
      ...(typeof view?.status?.lastError === 'string' ? { lastError: view.status.lastError } : {}),
      ...(this.error === undefined ? {} : { error: this.error }),
    }
  }
}
