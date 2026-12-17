import { createServer, type AddressInfo } from 'node:net'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startGateway, parseGatewayArgs } from '../src/cua/gateway.js'

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  await new Promise<void>(resolve => server.close(() => resolve()))
  return port
}

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

async function fakeCuaServer(options: { restartOnInitialize?: boolean } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsmr-gateway-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  const script = join(dir, 'mcp.mjs')
  await writeFile(script, [
    "import { createInterface } from 'node:readline'",
    "import { appendFileSync } from 'node:fs'",
    "let starts = 0; const state = { selected: 'none' }",
    "appendFileSync(new URL('./boots.log', import.meta.url), String(process.pid) + '\\n')",
    "process.stderr.write('cua stub started\\n')",
    "createInterface({ input: process.stdin }).on('line', line => {",
    "  if (!line.trim()) return",
    "  const message = JSON.parse(line)",
    "  if (message.method === 'initialize') { starts++; appendFileSync(new URL('./starts.log', import.meta.url), 'x'); process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'stub', version: '0.1' } } }) + '\\n'); return }",
    "  if (message.method === 'tools/list') { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'cua_run_code', inputSchema: { type: 'object' } }] } }) + '\\n'); return }",
    "  if (message.method === 'tools/call') { state.selected = message.params.arguments.value; process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: state.selected + '#' + starts }] } }) + '\\n'); return }",
    "  if (message.id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'unknown' } }) + '\\n')",
    "})",
    "if (process.argv[2] === 'crash') setTimeout(() => process.exit(3), 300)",
  ].join('\n'))
  const port = await freePort()
  const server = startGateway({ port, command: process.execPath, args: [script], log: () => undefined, ...options })
  await new Promise<void>(resolve => server.once('listening', () => resolve()))
  cleanups.push(() => new Promise<void>(resolve => { server.closeAllConnections?.(); server.close(() => resolve()) }))
  return { port, server, dir }
}

async function rpc(port: number, body: unknown): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  })
}

describe('built-in cua gateway', () => {
  it('bridges JSON-RPC calls over stdio and keeps state across requests', async () => {
    const { port } = await fakeCuaServer()
    const init = await rpc(port, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    expect(init.status).toBe(200)
    expect((await init.json()).result.serverInfo.name).toBe('stub')
    const list = await rpc(port, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
    expect((await list.json()).result.tools[0].name).toBe('cua_run_code')
    const call1 = await rpc(port, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'cua_run_code', arguments: { value: 'alpha' } } })
    expect((await call1.json()).result.content[0].text).toBe('alpha#1')
    const call2 = await rpc(port, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'cua_run_code', arguments: { value: 'beta' } } })
    expect((await call2.json()).result.content[0].text).toBe('beta#1')
  })
  it('answers notifications with 202 and reports GET/DELETE fallbacks per Streamable HTTP', async () => {
    const { port } = await fakeCuaServer()
    const notify = await rpc(port, { jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(notify.status).toBe(202)
    expect((await fetch(`http://127.0.0.1:${port}/mcp`)).status).toBe(405)
    expect((await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'DELETE' })).status).toBe(200)
    const health = await fetch(`http://127.0.0.1:${port}/health`)
    expect((await health.json()).ok).toBe(true)
  })
  it('keeps the live cua-mcp session for repeated or concurrent initialize requests', async () => {
    const { port, dir } = await fakeCuaServer()
    const firstInit = await rpc(port, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    expect((await firstInit.json()).result.serverInfo.name).toBe('stub')
    const call1 = await rpc(port, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { arguments: { value: 'x' } } })
    expect((await call1.json()).result.content[0].text).toBe('x#1')
    for (let attempt = 0; attempt < 5; attempt++) {
      const health = await fetch(`http://127.0.0.1:${port}/health`)
      expect((await health.json()).ok).toBe(true)
    }
    const again = await Promise.all([3, 4, 5].map(id => rpc(port, { jsonrpc: '2.0', id, method: 'initialize', params: {} })))
    for (const response of again) {
      expect(response.status).toBe(200)
      expect((await response.json()).result.serverInfo.name).toBe('stub')
    }
    const call2 = await rpc(port, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { arguments: { value: 'y' } } })
    expect((await call2.json()).result.content[0].text).toBe('y#4')
    const { readFile } = await import('node:fs/promises')
    expect((await readFile(join(dir, 'boots.log'), 'utf8')).trim().split('\n')).toHaveLength(1)
    expect((await readFile(join(dir, 'starts.log'), 'utf8')).length).toBe(4)
  })
  it('forwards string-id requests such as server/discover instead of treating them as notifications', async () => {
    const { port } = await fakeCuaServer()
    const discover = await rpc(port, { jsonrpc: '2.0', id: 'server-discover-probe-1', method: 'server/discover', params: {} })
    expect(discover.status).toBe(200)
    const body = await discover.json()
    expect(body.id).toBe('server-discover-probe-1')
    // The stub does not implement the modern discovery protocol: it must answer a JSON-RPC error, not hang.
    expect(body.error.code).toBe(-32601)
    // Initialization with the normal numeric id still works afterwards on the same child.
    const init = await rpc(port, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    expect((await init.json()).result.serverInfo.name).toBe('stub')
  })
  it('still supports the legacy restart-on-initialize cleanup behavior when explicitly enabled', async () => {
    const { port, dir } = await fakeCuaServer({ restartOnInitialize: true })
    await rpc(port, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    const first = await rpc(port, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { arguments: { value: 'x' } } })
    expect((await first.json()).result.content[0].text).toBe('x#1')
    await rpc(port, { jsonrpc: '2.0', id: 3, method: 'initialize', params: {} })
    const second = await rpc(port, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { arguments: { value: 'y' } } })
    expect((await second.json()).result.content[0].text).toBe('y#1')
    const { readFile } = await import('node:fs/promises')
    expect((await readFile(join(dir, 'starts.log'), 'utf8')).length).toBe(2)
  })
  it('parses --port and the command after --', () => {
    expect(parseGatewayArgs(['--port', '18080', '--', '/opt/homebrew/bin/dsh', '--profile', 'cua-mcp'])).toMatchObject({
      port: 18080, command: '/opt/homebrew/bin/dsh', args: ['--profile', 'cua-mcp'],
    })
    expect(() => parseGatewayArgs(['--', 'dsh'])).toThrow('Missing --port')
    expect(() => parseGatewayArgs(['--port', '18080'])).toThrow('Missing cua-mcp command')
  })
})
