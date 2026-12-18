import type { Context, Volatile } from '@deepseek-ai/cordis'

export interface Config {
  enabled?: boolean
  role?: 'host' | 'client' | 'both'
  serverUrl?: string
  deviceName?: string
  terminal?: { enabled?: boolean }
  keepAwake?: boolean
  remotePlugins?: boolean
  loopback?: { ports?: number[] }
  lan?: {
    enabled?: boolean
    bindAddress?: string
    port?: number
    accessToken?: string
    connectTimeoutMs?: number
    handshakeTimeoutMs?: number
    heartbeatIntervalMs?: number
    maxConnections?: number
    hosts?: Array<{ id: string; name: string; host: string; port: number; accessToken?: string }>
  }
  forceRelay?: boolean
  logLevel?: 'debug' | 'info' | 'warn' | 'error'
  reconnect?: boolean | {
    initialDelayMs?: number
    maxDelayMs?: number
    jitter?: number
  }
}

export declare const name: 'dsh-mac-remote'
export declare const Config: unknown
export declare function apply(ctx: Context, config?: Config | Volatile<Config>): void
export declare function runCli(args?: readonly string[]): Promise<number>
