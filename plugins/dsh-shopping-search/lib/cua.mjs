/** Client for the Host's Mac Computer Use MCP gateway (streamable HTTP, loopback). */

export const DEFAULT_CUA_ENDPOINT = 'http://127.0.0.1:18080/mcp'

function parseSseOrJson(text, contentType) {
  const raw = String(text ?? '').trim()
  if (!raw) return null
  if (!/text\/event-stream/i.test(String(contentType ?? '')) && raw.startsWith('{')) return JSON.parse(raw)
  let last = null
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue
    const payload = line.slice(5).trim()
    if (!payload || payload === '[DONE]') continue
    try { last = JSON.parse(payload) } catch (error) { if (!(error instanceof SyntaxError)) throw error }
  }
  if (last) return last
  return JSON.parse(raw)
}

async function postRpc(endpoint, body, { timeoutMs = 120000, signal } = {}) {
  const target = String(endpoint || DEFAULT_CUA_ENDPOINT)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`CUA gateway HTTP ${response.status}: ${text.slice(0, 200)}`)
    return parseSseOrJson(text, response.headers.get('content-type'))
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

async function handshake(endpoint, timeoutMs) {
  const init = await postRpc(endpoint, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'dsh-shopping-search', version: '0.1.0' } } }, { timeoutMs: Math.min(timeoutMs, 20000) })
  if (init?.error) throw new Error(`CUA initialize failed: ${init.error.message ?? JSON.stringify(init.error).slice(0, 160)}`)
  await postRpc(endpoint, { jsonrpc: '2.0', method: 'notifications/initialized' }, { timeoutMs: Math.min(timeoutMs, 10000) }).catch(() => null)
  return init?.result?.serverInfo ?? {}
}

/** Call one tool on the Mac CUA MCP server; returns normalized text/image blocks. */
export async function callCuaTool(name, args, { endpoint, timeoutMs = 180000, signal } = {}) {
  const server = await handshake(endpoint, timeoutMs)
  const response = await postRpc(endpoint, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args ?? {} } }, { timeoutMs, signal })
  if (response?.error) throw new Error(`CUA ${name} failed: ${response.error.message ?? JSON.stringify(response.error).slice(0, 200)}`)
  const result = response?.result ?? {}
  const blocks = []
  for (const block of Array.isArray(result.content) ? result.content : []) {
    if (block?.type === 'text') blocks.push({ type: 'text', text: String(block.text ?? '') })
    else if (block?.type === 'image' && block.data) blocks.push({ type: 'image', data: String(block.data), mimeType: block.mimeType ?? 'image/png' })
  }
  if (result.isError && !blocks.length) blocks.push({ type: 'text', text: `CUA ${name} returned an error` })
  return { blocks, isError: result.isError === true, server }
}

/** Whether the gateway answers and which CUA tools it exposes. */
export async function cuaStatus(endpoint, { timeoutMs = 8000 } = {}) {
  try {
    const server = await handshake(endpoint, timeoutMs)
    const list = await postRpc(endpoint, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, { timeoutMs })
    const tools = (list?.result?.tools ?? []).map((tool) => tool.name).filter(Boolean)
    return { ok: tools.length > 0 || Boolean(server?.name), tools, server: server?.name ?? '', message: tools.length ? `可用（${tools.join('/')}）` : '已连接但未返回工具' }
  } catch (error) {
    const message = error?.name === 'AbortError' ? `超时（${timeoutMs}ms）` : String(error?.message ?? error).slice(0, 160)
    return { ok: false, tools: [], server: '', message }
  }
}

/** Run a TypeScript program against the global `cua` object on the Mac. */
export async function cuaRunCode({ code, description = 'shopping research', endpoint, timeoutMs = 180000, signal } = {}) {
  return callCuaTool('cua_run_code', { code: String(code ?? ''), description }, { endpoint, timeoutMs, signal })
}

export async function cuaApiReference({ endpoint, timeoutMs = 30000 } = {}) {
  return callCuaTool('cua_get_api_reference', {}, { endpoint, timeoutMs })
}
