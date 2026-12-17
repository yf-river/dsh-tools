import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

export interface GatewayOptions {
  port: number
  command: string
  args: string[]
  env?: NodeJS.ProcessEnv
  log?: (line: string) => void
  /** Restart the child on every initialize (legacy cleanup behavior). Leave disabled for Streamable HTTP clients that retry initialize concurrently. */
  restartOnInitialize?: boolean
  /** Test hook for the child spawner. */
  spawn?: typeof spawn
}

type RequestId = string | number

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

/** JSON-RPC 2.0 permits string and number request ids; the MCP SDK uses string ids for its server/discover probe. */
function isRequestId(value: unknown): value is RequestId {
  return typeof value === 'number' || typeof value === 'string'
}

const MAX_BODY_BYTES = 16 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 15 * 60_000

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Minimal stdio-to-Streamable-HTTP MCP bridge. One `cua-mcp` stdio child
 * process is reused by every HTTP request, so MCP state such as selected
 * application and window objects survives across calls. A repeated
 * `initialize` on the live child is idempotent so a reconnecting client does
 * not disrupt a session already in use. The child is reaped when the gateway
 * exits. GET SSE and DELETE terminate follow the Streamable HTTP fallback
 * contract (405 / 200).
 */
export function startGateway(options: GatewayOptions): Server {
  const log = options.log ?? (() => undefined)
  const spawnChildProcess = options.spawn ?? spawn
  const restartOnInitialize = options.restartOnInitialize ?? false
  const pending = new Map<RequestId, PendingRequest>()
  let child: ChildProcess | undefined
  let childAlive = false
  let sessionStarted = false
  let buffer = ''

  const writeToChild = (message: unknown): void => {
    if (!childAlive || child?.stdin === null || child?.stdin === undefined) return
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  const failAll = (reason: string): void => {
    for (const [id, request] of pending) {
      clearTimeout(request.timer)
      request.reject(new Error(reason))
      pending.delete(id)
    }
  }

  const handleChildLine = (line: string): void => {
    if (line.trim() === '') return
    let message: unknown
    try { message = JSON.parse(line) } catch { log(`ignored non-JSON output: ${line.slice(0, 200)}`); return }
    if (!isObject(message)) return
    if (isRequestId(message.id) && !('method' in message)) {
      const request = pending.get(message.id)
      if (request === undefined) return
      pending.delete(message.id)
      clearTimeout(request.timer)
      request.resolve(message)
      return
    }
    if (isRequestId(message.id) && typeof message.method === 'string') {
      writeToChild({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not supported by the bridge' } })
      return
    }
    log(`notification: ${String(message.method ?? '')}`)
  }

  const markDead = (reason: string): void => {
    if (!childAlive) return
    childAlive = false
    sessionStarted = false
    failAll(reason)
  }

  const killChild = (): void => {
    const current = child
    child = undefined
    childAlive = false
    if (current === undefined) return
    current.removeAllListeners()
    try { current.kill('SIGTERM') } catch { /* already gone */ }
  }

  const spawnChild = (): void => {
    buffer = ''
    const next: ChildProcess = spawnChildProcess(options.command, options.args, {
      env: { ...process.env, ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    child = next
    childAlive = true
    sessionStarted = false
    next.stdout?.setEncoding('utf8')
    next.stdout?.on('data', (chunk: unknown) => {
      buffer += String(chunk)
      for (;;) {
        const newline = buffer.indexOf('\n')
        if (newline < 0) break
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        handleChildLine(line)
      }
    })
    next.stderr?.setEncoding('utf8')
    next.stderr?.on('data', (chunk: unknown) => {
      for (const line of String(chunk).split(/\r?\n/)) if (line.trim() !== '') log(line.slice(0, 500))
    })
    next.on('error', error => markDead(`cua-mcp failed to start: ${error.message}`))
    next.on('exit', (code, signal) => markDead(`cua-mcp exited (${code ?? signal})`))
  }

  const sendRequest = (message: Record<string, unknown>): Promise<unknown> => {
    if (!childAlive) return Promise.reject(new Error('cua-mcp is not running'))
    const id = message.id as RequestId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('cua-mcp request timed out'))
      }, REQUEST_TIMEOUT_MS)
      timer.unref?.()
      pending.set(id, { resolve, reject, timer })
      writeToChild(message)
    })
  }

  const readBody = (request: IncomingMessage): Promise<string> => new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) { reject(new Error('request body too large')); request.destroy(); return }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })

  const respondJson = (response: ServerResponse, status: number, value: unknown): void => {
    const body = JSON.stringify(value)
    response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
    response.end(body)
  }

  const handlePost = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    let parsed: unknown
    try { parsed = JSON.parse(await readBody(request)) } catch { respondJson(response, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return }
    const messages = Array.isArray(parsed) ? parsed : [parsed]
    const requests: Array<Record<string, unknown>> = []
    for (const message of messages) {
      if (!isObject(message) || typeof message.method !== 'string') {
        respondJson(response, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } })
        return
      }
      if (isRequestId(message.id)) requests.push(message)
      else writeToChild(message)
    }
    if (requests.some(message => message.method === 'initialize')) {
      if (restartOnInitialize && sessionStarted) {
        failAll('cua-mcp restarted for a new connection')
        killChild()
      }
      if (!childAlive) spawnChild()
      sessionStarted = true
    }
    if (requests.length === 0) {
      response.writeHead(202)
      response.end()
      return
    }
    try {
      const answers = await Promise.all(requests.map(message => sendRequest(message)))
      respondJson(response, 200, Array.isArray(parsed) ? answers : answers[0])
    } catch (error) {
      respondJson(response, 502, { jsonrpc: '2.0', id: null, error: { code: -32603, message: error instanceof Error ? error.message : String(error) } })
    }
  }

  const server = createServer((request, response) => {
    const path = (request.url ?? '/').split('?')[0]
    if (request.method === 'GET' && path === '/health') {
      respondJson(response, childAlive ? 200 : 503, { ok: childAlive, pid: child?.pid })
      return
    }
    if (request.method === 'GET' && path === '/mcp') {
      response.writeHead(405, { allow: 'POST' })
      response.end()
      return
    }
    if (request.method === 'DELETE' && path === '/mcp') {
      response.writeHead(200)
      response.end()
      return
    }
    if (request.method === 'POST' && path === '/mcp') {
      void handlePost(request, response).catch(error => {
        if (!response.headersSent) respondJson(response, 500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: String(error) } })
      })
      return
    }
    response.writeHead(404)
    response.end()
  })
  server.listen(options.port, '127.0.0.1')
  server.on('error', error => {
    log(`gateway listen failed: ${error.message}`)
    process.exitCode = 1
  })
  spawnChild()
  const shutdown = (): void => {
    server.close()
    markDead('gateway stopped')
    killChild()
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
  child?.on('exit', () => { process.exitCode = 1 })
  return server
}

/** Parse `--port N -- <command> [args...]` for the standalone gateway entry. */
export function parseGatewayArgs(argv: readonly string[]): GatewayOptions {
  let port: number | undefined
  const separator = argv.indexOf('--')
  const head = separator < 0 ? [...argv] : argv.slice(0, separator)
  const command = separator < 0 ? [] : argv.slice(separator + 1)
  for (let index = 0; index < head.length; index++) {
    if (head[index] === '--port') { port = Number(head[index + 1]); index++ }
  }
  if (port === undefined || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Missing --port for the gateway.')
  if (command.length === 0) throw new Error('Missing cua-mcp command after --.')
  return {
    port,
    command: command[0]!,
    args: command.slice(1),
    env: { DSH_CUA_CONSENT: process.env.DSH_CUA_CONSENT ?? 'allow', DSH_CUA_WORKSPACE: process.env.DSH_CUA_WORKSPACE ?? '' },
    log: line => { process.stderr.write(`[dsh-mac-remote-gateway] ${line}\n`) },
  }
}

/** Entry used by the standalone `gateway-bin.js` script. */
export function runGatewayCli(argv: readonly string[]): void {
  startGateway(parseGatewayArgs(argv))
}
