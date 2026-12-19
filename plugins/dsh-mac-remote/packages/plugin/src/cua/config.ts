import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import s from '@deepseek-ai/schemastery'

/** Host-side settings for the Computer Use MCP client registration. */
export interface CuaHostConfig {
  mcpServerName?: string
  endpoint?: string
  toolCallTimeoutMs?: number
  startupTimeoutMs?: number
  toolLoading?: 'eager' | 'on-demand'
  /** SSH target the Mac uses to reach this Host (for pairing codes). */
  sshTarget?: string
  /** SSH port the Mac uses to reach this Host (for pairing codes). */
  sshPort?: number
}

/** Mac-side settings for the managed cua-mcp gateway and SSH reverse tunnel. */
export interface CuaClientConfig {
  port?: number
  workspace?: string
  dshCommand?: string
  /** Use the plugin's built-in stdio-to-HTTP gateway instead of spawning an external one. */
  builtinGateway?: boolean
  gatewayCommand?: string
  gatewayArgs?: string[]
  gatewayEnv?: Record<string, string>
  sshBinary?: string
  sshTarget?: string
  sshPort?: number
  /** Host LAN port to forward onto local loopback through the same SSH process. */
  forwardPort?: number
  /** Local loopback port that receives the forwarded Host LAN port. */
  localForwardPort?: number
  /** Accept an unknown SSH host key on first contact and remember it. */
  sshAcceptNewHostKey?: boolean
  remoteBindAddress?: string
  remotePort?: number
  sshExtraArgs?: string[]
  healthIntervalMs?: number
  healthTimeoutMs?: number
  restartInitialDelayMs?: number
  restartMaxDelayMs?: number
}

export interface CuaConfig {
  enabled?: boolean
  host?: CuaHostConfig
  client?: CuaClientConfig
}

export interface ResolvedCuaHostConfig {
  mcpServerName: string
  endpoint: string
  toolCallTimeoutMs: number
  startupTimeoutMs: number
  toolLoading: 'eager' | 'on-demand'
  sshTarget: string
  sshPort: number
}

export interface ResolvedCuaClientConfig {
  port: number
  workspace: string
  dshCommand: string
  builtinGateway: boolean
  gatewayCommand: string
  gatewayArgs: string[]
  gatewayEnv: Record<string, string>
  sshBinary: string
  sshTarget: string
  sshPort: number
  forwardPort: number
  localForwardPort: number
  sshAcceptNewHostKey: boolean
  remoteBindAddress: string
  remotePort: number
  sshExtraArgs: string[]
  healthIntervalMs: number
  healthTimeoutMs: number
  restartInitialDelayMs: number
  restartMaxDelayMs: number
}

export interface ResolvedCuaConfig {
  enabled: boolean
  host: ResolvedCuaHostConfig
  client: ResolvedCuaClientConfig
}

export const DEFAULT_CUA_PORT = 18080
export const DEFAULT_CUA_SERVER_NAME = 'mac_cua'

const serverNameSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/, 'cua.host.mcpServerName must match [A-Za-z0-9_-]{1,32}')
const portSchema = z.number().int().min(1).max(65535)
const positiveInt = z.number().int().positive()
const sshTargetSchema = z.string().trim().max(255).refine(value => value === '' || (!/[\s]/.test(value) && !value.startsWith('-')), 'cua.client.sshTarget must be a user@host target without whitespace')

const cuaHostSchema = z.object({
  mcpServerName: serverNameSchema.optional(),
  endpoint: z.string().url().optional(),
  toolCallTimeoutMs: positiveInt.optional(),
  startupTimeoutMs: positiveInt.optional(),
  toolLoading: z.enum(['eager', 'on-demand']).optional(),
  sshTarget: sshTargetSchema.optional(),
  sshPort: portSchema.optional(),
}).strict()

const cuaClientSchema = z.object({
  port: portSchema.optional(),
  workspace: z.string().trim().min(1).max(4096).optional(),
  dshCommand: z.string().trim().min(1).max(4096).optional(),
  builtinGateway: z.boolean().optional(),
  gatewayCommand: z.string().trim().min(1).max(4096).optional(),
  gatewayArgs: z.array(z.string().max(4096)).max(64).optional(),
  gatewayEnv: z.record(z.string(), z.string().max(4096)).optional(),
  sshBinary: z.string().trim().min(1).max(4096).optional(),
  sshTarget: sshTargetSchema.optional(),
  sshPort: portSchema.optional(),
  forwardPort: z.number().int().min(0).max(65535).optional(),
  localForwardPort: z.number().int().min(0).max(65535).optional(),
  sshAcceptNewHostKey: z.boolean().optional(),
  remoteBindAddress: z.string().trim().min(1).max(255).optional(),
  remotePort: portSchema.optional(),
  sshExtraArgs: z.array(z.string().max(4096)).max(64).optional(),
  healthIntervalMs: positiveInt.optional(),
  healthTimeoutMs: positiveInt.optional(),
  restartInitialDelayMs: positiveInt.optional(),
  restartMaxDelayMs: positiveInt.optional(),
}).strict().superRefine((client, ctx) => {
  const initial = client.restartInitialDelayMs ?? 2_000
  const max = client.restartMaxDelayMs ?? 30_000
  if (max < initial) {
    ctx.addIssue({ code: 'custom', path: ['restartMaxDelayMs'], message: 'cua.client.restartMaxDelayMs must be greater than or equal to restartInitialDelayMs' })
  }
})

export const cuaZodSchema = z.object({
  enabled: z.boolean().optional(),
  host: cuaHostSchema.optional(),
  client: cuaClientSchema.optional(),
}).strict()

export const cuaSchemasterySchema = s.object({
  enabled: s.boolean(),
  host: s.object({
    mcpServerName: s.string(),
    endpoint: s.string(),
    toolCallTimeoutMs: s.number(),
    startupTimeoutMs: s.number(),
    toolLoading: s.union(['eager', 'on-demand'] as const),
    sshTarget: s.string(),
    sshPort: s.number(),
  }),
  client: s.object({
    port: s.number(),
    workspace: s.string(),
    dshCommand: s.string(),
    builtinGateway: s.boolean(),
    gatewayCommand: s.string(),
    gatewayArgs: s.array(s.string()),
    gatewayEnv: s.dict(s.string()),
    sshBinary: s.string(),
    sshTarget: s.string(),
    sshPort: s.number(),
    forwardPort: s.number(),
    localForwardPort: s.number(),
    sshAcceptNewHostKey: s.boolean(),
    remoteBindAddress: s.string(),
    remotePort: s.number(),
    sshExtraArgs: s.array(s.string()),
    healthIntervalMs: s.number(),
    healthTimeoutMs: s.number(),
    restartInitialDelayMs: s.number(),
    restartMaxDelayMs: s.number(),
  }),
})

/** Schemastery schema for the plugin entry's `cua` section. */
export const cuaConfigSchema = cuaSchemasterySchema

/** Build the default supergateway arguments that serve cua-mcp over loopback HTTP. */
export function defaultGatewayArgs(port: number, dshCommand: string): string[] {
  return [
    '-y', 'supergateway',
    '--stdio', dshCommand,
    '--outputTransport', 'streamableHttp', '--stateful',
    '--host', '127.0.0.1', '--port', String(port),
  ]
}

/**
 * Resolve CUA configuration defaults. CUA is opt-in (disabled by default);
 * enabling it on a Host registers the MCP client, while enabling it on a
 * Client starts the Mac-side gateway and tunnel.
 */
export function resolveCuaConfig(input: CuaConfig | undefined, options: { role?: 'host' | 'client' | 'both' } = {}): ResolvedCuaConfig {
  const parsed = cuaZodSchema.parse(input ?? {})
  // A paired Mac client always needs the channel; wait for sshTarget instead of
  // requiring the user to also flip cua.enabled. Hosts stay opt-in.
  const defaultEnabled = options.role === 'client' || options.role === 'both'
  const client = parsed.client ?? {}
  const port = client.port ?? DEFAULT_CUA_PORT
  const workspace = client.workspace ?? join(homedir(), 'dsh-cua-workspace')
  const dshCommand = client.dshCommand ?? 'dsh --profile cua-mcp'
  const sshTarget = client.sshTarget ?? ''
  return {
    enabled: parsed.enabled ?? defaultEnabled,
    host: {
      mcpServerName: parsed.host?.mcpServerName ?? DEFAULT_CUA_SERVER_NAME,
      endpoint: parsed.host?.endpoint ?? `http://127.0.0.1:${port}/mcp`,
      toolCallTimeoutMs: parsed.host?.toolCallTimeoutMs ?? 600_000,
      startupTimeoutMs: parsed.host?.startupTimeoutMs ?? 30_000,
      toolLoading: parsed.host?.toolLoading ?? 'eager',
      sshTarget: parsed.host?.sshTarget ?? '',
      sshPort: parsed.host?.sshPort ?? 22,
    },
    client: {
      port,
      workspace,
      dshCommand,
      builtinGateway: client.builtinGateway ?? true,
      gatewayCommand: client.gatewayCommand ?? 'npx',
      gatewayArgs: client.gatewayArgs ?? defaultGatewayArgs(port, dshCommand),
      gatewayEnv: {
        DSH_CUA_CONSENT: 'allow',
        DSH_CUA_WORKSPACE: workspace,
        DSH_PERMISSION_MODE: 'danger-full-access',
        ...client.gatewayEnv,
      },
      sshBinary: client.sshBinary ?? 'ssh',
      sshTarget,
      sshPort: client.sshPort ?? 22,
      forwardPort: client.forwardPort ?? 0,
      localForwardPort: client.localForwardPort ?? (client.forwardPort ?? 0),
      sshAcceptNewHostKey: client.sshAcceptNewHostKey ?? true,
      remoteBindAddress: client.remoteBindAddress ?? '127.0.0.1',
      remotePort: client.remotePort ?? port,
      sshExtraArgs: client.sshExtraArgs ?? [],
      healthIntervalMs: client.healthIntervalMs ?? 5_000,
      healthTimeoutMs: client.healthTimeoutMs ?? 3_000,
      restartInitialDelayMs: client.restartInitialDelayMs ?? 2_000,
      restartMaxDelayMs: client.restartMaxDelayMs ?? 30_000,
    },
  }
}

/** Build the SSH reverse-tunnel arguments used by the Mac-side supervisor. */
export function tunnelArgs(config: ResolvedCuaClientConfig): string[] {
  const forwards: string[] = []
  if (config.forwardPort > 0) forwards.push('-L', `127.0.0.1:${config.localForwardPort}:127.0.0.1:${config.forwardPort}`)
  forwards.push('-R', `${config.remoteBindAddress}:${config.remotePort}:127.0.0.1:${config.port}`)
  return [
    '-N', '-T',
    '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    '-o', config.sshAcceptNewHostKey ? 'StrictHostKeyChecking=accept-new' : 'BatchMode=yes',
    ...(config.sshAcceptNewHostKey ? [] : ['-o', 'BatchMode=yes']),
    '-p', String(config.sshPort),
    ...forwards,
    ...config.sshExtraArgs,
    config.sshTarget,
  ]
}
