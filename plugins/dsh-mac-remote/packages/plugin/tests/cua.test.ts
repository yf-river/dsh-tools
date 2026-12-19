import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { resolveConfig } from '../src/config.js'
import { resolveCuaConfig, tunnelArgs } from '../src/cua/config.js'
import { CuaClientSupervisor, defaultGatewayHealth } from '../src/cua/supervisor.js'
import { CuaHostRegistrar, type McpManagerLike } from '../src/cua/host.js'
import { SafeLogger } from '../src/logging.js'

const logger = new SafeLogger({ debug() {}, info() {}, warn() {}, error() {} }, 'error')

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & {
    pid: number; exitCode: number | null; killed: boolean; stdout: PassThrough; stderr: PassThrough
    kill: ReturnType<typeof vi.fn>; removeAllListeners: (...args: unknown[]) => EventEmitter
  }
  child.pid = 4242
  child.exitCode = null
  child.killed = false
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = vi.fn(() => { child.exitCode = 0; child.emit('exit', 0, null); return true })
  return child
}

function fakeSpawn() {
  const children: ReturnType<typeof fakeChild>[] = []
  const calls: Array<{ command: string; args: string[]; env?: NodeJS.ProcessEnv }> = []
  const spawn = ((command: string, args: string[], options?: { env?: NodeJS.ProcessEnv }) => {
    calls.push({ command, args, env: options?.env })
    const child = fakeChild()
    children.push(child)
    return child
  }) as unknown as typeof import('node:child_process').spawn
  return { spawn, calls, children }
}

describe('cua config', () => {
  it('is disabled by default and resolves loopback defaults when enabled', () => {
    expect(resolveConfig({}, {}).cua.enabled).toBe(false)
    const cua = resolveCuaConfig({ enabled: true })
    expect(cua).toMatchObject({
      enabled: true,
      host: { mcpServerName: 'mac_cua', endpoint: 'http://127.0.0.1:18080/mcp', toolCallTimeoutMs: 600_000, startupTimeoutMs: 30_000, toolLoading: 'eager' },
      client: { port: 18080, sshPort: 22, remoteBindAddress: '127.0.0.1', remotePort: 18080, gatewayCommand: 'npx' },
    })
    expect(cua.client.gatewayEnv).toMatchObject({ DSH_CUA_CONSENT: 'allow', DSH_PERMISSION_MODE: 'danger-full-access' })
    expect(cua.client.builtinGateway).toBe(true)
    expect(cua.client.sshAcceptNewHostKey).toBe(true)
    expect(cua.client.forwardPort).toBe(0)
    // A Mac client needs the channel; only an explicit false keeps it off.
    expect(resolveConfig({ role: 'client' }, {}).cua.enabled).toBe(true)
    expect(resolveConfig({ role: 'client', cua: { enabled: false } }, {}).cua.enabled).toBe(false)
    expect(resolveConfig({ role: 'host' }, {}).cua.enabled).toBe(false)
  })
  it('keeps the gateway and tunnel ports aligned when a custom port is chosen', () => {
    const cua = resolveCuaConfig({ enabled: true, client: { port: 18081 } })
    expect(cua.host.endpoint).toBe('http://127.0.0.1:18081/mcp')
    expect(cua.client.gatewayArgs.at(-1)).toBe('18081')
    expect(tunnelArgs(cua.client)).toContain('127.0.0.1:18081:127.0.0.1:18081')
  })
  it('rejects invalid server names, SSH targets and backoff ranges', () => {
    expect(() => resolveCuaConfig({ host: { mcpServerName: 'bad name' } })).toThrow()
    expect(() => resolveCuaConfig({ client: { sshTarget: 'user@host -oProxyCommand=x' } })).toThrow()
    expect(() => resolveCuaConfig({ client: { sshTarget: '-oProxyCommand=x' } })).toThrow()
    expect(() => resolveCuaConfig({ client: { restartInitialDelayMs: 10_000, restartMaxDelayMs: 1_000 } })).toThrow()
  })
  it('builds the reverse tunnel with loopback binding and batch options', () => {
    const cua = resolveCuaConfig({ enabled: true, client: { sshTarget: 'root@9.134.129.162', sshPort: 36000 } })
    const args = tunnelArgs(cua.client)
    expect(args.slice(0, 4)).toEqual(['-N', '-T', '-o', 'ExitOnForwardFailure=yes'])
    expect(args).toContain('StrictHostKeyChecking=accept-new')
    expect(args).not.toContain('BatchMode=yes')
    expect(args[args.indexOf('-p') + 1]).toBe('36000')
    expect(args[args.indexOf('-R') + 1]).toBe('127.0.0.1:18080:127.0.0.1:18080')
    expect(args.at(-1)).toBe('root@9.134.129.162')
    // A paired client carries both forwards in one SSH process.
    const paired = resolveCuaConfig({ enabled: true, client: { sshTarget: 'root@server', sshPort: 36000, forwardPort: 59290 } })
    const both = tunnelArgs(paired.client)
    expect(both[both.indexOf('-L') + 1]).toBe('127.0.0.1:59290:127.0.0.1:59290')
    expect(both[both.indexOf('-R') + 1]).toBe('127.0.0.1:18080:127.0.0.1:18080')
  })
})

describe('cua client supervisor', () => {
  it('waits without spawning when no SSH target is configured', async () => {
    const { spawn, children } = fakeSpawn()
    const supervisor = new CuaClientSupervisor(resolveCuaConfig({ enabled: true }).client, logger, { spawn })
    supervisor.start()
    expect(supervisor.status()).toMatchObject({ enabled: false, phase: 'waiting-config', error: 'CUA_SSH_TARGET_MISSING' })
    expect(children).toHaveLength(0)
    await supervisor.stop()
  })
  it('serves the configured endpoint and reports healthy only after the health check passes', async () => {
    const { spawn, calls, children } = fakeSpawn()
    const healthy = vi.fn(async () => true)
    const work = { prepare: async () => undefined }
    const supervisor = new CuaClientSupervisor(resolveCuaConfig({ enabled: true, client: { sshTarget: 'root@server', healthIntervalMs: 20 } }).client, logger, { spawn, checkHealth: healthy, ...work })
    supervisor.start()
    await Promise.resolve()
    await Promise.resolve()
    expect(healthy).not.toHaveBeenCalled()
    expect(calls.map(call => call.command)).toEqual([process.execPath, 'ssh'])
    expect(supervisor.status().endpoint).toBe('http://127.0.0.1:18080/health')
    expect(calls[0]!.args.some(arg => arg.endsWith('gateway-bin.js'))).toBe(true)
    expect(calls[0]!.args.at(-1)).toBe('cua-mcp')
    expect(calls[0]!.env).toMatchObject({ DSH_CUA_CONSENT: 'allow', DSH_PERMISSION_MODE: 'danger-full-access' })
    expect(calls[1]!.args).toContain('root@server')
    expect(supervisor.status()).toMatchObject({ phase: 'starting', gateway: { running: true, healthy: false }, tunnel: { running: true } })
    await new Promise(resolve => setTimeout(resolve, 120))
    expect(healthy).toHaveBeenCalled()
    expect(supervisor.status()).toMatchObject({ phase: 'running', gateway: { running: true, healthy: true }, tunnel: { running: true } })
    await supervisor.stop()
    expect(supervisor.status().phase).toBe('stopped')
    expect(children.every(child => child.kill.mock.calls.length > 0)).toBe(true)
  })
  it('restarts a crashed process with backoff and records recent output', async () => {
    vi.useFakeTimers()
    try {
      const { spawn, children } = fakeSpawn()
      const supervisor = new CuaClientSupervisor(resolveCuaConfig({ enabled: true, client: { sshTarget: 'root@server' } }).client, logger, { spawn, checkHealth: async () => true })
      supervisor.start()
      children[0]!.stderr.write('Error: connect ECONNREFUSED\n')
      expect(supervisor.recentLogs().gateway).toContain('Error: connect ECONNREFUSED')
      children[1]!.exitCode = 255
      children[1]!.emit('exit', 255, null)
      expect(supervisor.status().phase).toBe('degraded')
      expect(supervisor.status().tunnel.lastError).toContain('tunnel exited')
      await vi.advanceTimersByTimeAsync(2_000)
      expect(children).toHaveLength(3)
      expect(supervisor.status()).toMatchObject({ gateway: { restarts: 0, running: true }, tunnel: { restarts: 1, running: true } })
      // A gateway crash afterwards restarts only the gateway.
      children[0]!.exitCode = 1
      children[0]!.emit('exit', 1, null)
      await vi.advanceTimersByTimeAsync(4_000)
      expect(children).toHaveLength(4)
      expect(supervisor.status()).toMatchObject({ gateway: { restarts: 1, running: true }, tunnel: { restarts: 1, running: true } })
      await supervisor.stop()
    } finally {
      vi.useRealTimers()
    }
  })
  it('probes the builtin gateway /health endpoint without sending MCP initialize', async () => {
    const { createServer } = await import('node:http')
    const methods: string[] = []
    const probe = createServer((req, res) => {
      methods.push(req.method ?? '')
      if (req.url === '/health' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, pid: 1 })) }
      else { res.writeHead(404); res.end() }
    })
    await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve))
    try {
      const port = (probe.address() as { port: number }).port
      expect(await defaultGatewayHealth(`http://127.0.0.1:${port}/health`, 1_000)).toBe(true)
      expect(methods).toEqual(['GET'])
      expect(await defaultGatewayHealth(`http://127.0.0.1:${port}/missing`, 1_000)).toBe(false)
    } finally {
      await new Promise<void>(resolve => probe.close(() => resolve()))
    }
  })
  it('restarts an unhealthy gateway once and clears the error after recovery', async () => {
    vi.useFakeTimers()
    try {
      const { spawn, children } = fakeSpawn()
      let healthy = false
      const supervisor = new CuaClientSupervisor(resolveCuaConfig({ enabled: true, client: { sshTarget: 'root@server', healthIntervalMs: 20 } }).client, logger, { spawn, checkHealth: async () => healthy })
      supervisor.start()
      await vi.advanceTimersByTimeAsync(25)
      expect(supervisor.status()).toMatchObject({ phase: 'degraded', gateway: { running: true, healthy: false }, error: 'CUA_GATEWAY_UNHEALTHY' })
      expect(children).toHaveLength(2)
      healthy = true
      await vi.advanceTimersByTimeAsync(25)
      expect(supervisor.status().phase).toBe('running')
      expect(supervisor.status().error).toBeUndefined()
      await supervisor.stop()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('cua host registrar', () => {
  function fakeContext() {
    let dispose: (() => void) | undefined
    const ctx = {
      inject(_services: string[], callback: (ctx: unknown) => void) { callback(this) },
      get: (name: string) => name === 'mcpManager' ? manager : undefined,
      effect: (fn: () => (() => void)) => { dispose = fn(); return () => dispose?.() },
    }
    const calls: Array<{ name: string; entry: Record<string, unknown> }> = []
    const disposed = vi.fn()
    const manager: McpManagerLike = {
      register(name, entry) { calls.push({ name, entry }); return disposed },
      list: () => [{ name: 'mac_cua', configured: true, status: { state: 'connected', toolCount: 3 } }],
    }
    return { ctx, calls, disposed, disposeEffect: () => dispose?.() }
  }
  it('registers one streamable-http MCP client and reports its live status', () => {
    const test = fakeContext()
    const registrar = new CuaHostRegistrar(resolveConfig({ cua: { enabled: true } }, {}).cua.host, logger)
    registrar.start(test.ctx as never, true)
    expect(test.calls).toEqual([{ name: 'mac_cua', entry: {
      transport: 'streamable-http', url: 'http://127.0.0.1:18080/mcp', toolCallTimeoutMs: 600_000,
      startupTimeoutMs: 30_000, toolLoading: 'eager', reconnect: { enabled: true, maxDelayMs: 30_000 },
    } }])
    expect(registrar.status()).toEqual({ enabled: true, serverName: 'mac_cua', endpoint: 'http://127.0.0.1:18080/mcp', registered: true, state: 'connected', toolCount: 3 })
    test.disposeEffect()
    expect(test.disposed).toHaveBeenCalledOnce()
    expect(registrar.status().registered).toBe(false)
  })
  it('does not register when disabled and surfaces registration errors without throwing', () => {
    const test = fakeContext()
    const disabled = new CuaHostRegistrar(resolveConfig({ cua: { enabled: true } }, {}).cua.host, logger)
    disabled.start(test.ctx as never, false)
    expect(test.calls).toHaveLength(0)
    const failing = new CuaHostRegistrar(resolveConfig({ cua: { enabled: true } }, {}).cua.host, logger)
    const ctx = { inject: (_s: string[], cb: (c: unknown) => void) => cb({ get: () => ({ register: () => { throw new Error('name taken') } }), effect: (fn: () => () => void) => fn() }) }
    failing.start(ctx as never, true)
    expect(failing.status()).toMatchObject({ registered: false, error: 'name taken' })
  })
})
