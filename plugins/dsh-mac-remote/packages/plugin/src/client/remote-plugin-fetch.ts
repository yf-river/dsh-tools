import { CONTROL_RPC_PREFIX } from '../control-route.js'

type Fetch = typeof globalThis.fetch

interface ControlEnvelope {
  type?: string
  rpcId?: string
  result?: { ok?: boolean; value?: unknown }
}

/** Forward same-origin /api and /plugin requests made by Remote-loaded plugins to the connected Host. */
export function installRemotePluginApiFetch(
  target: { fetch: Fetch },
  baseUrl: string,
  isRemotePluginsActive: () => boolean,
): () => void {
  const previous = target.fetch
  const original: Fetch = (input, init) => previous.call(target, input, init)
  let nextRpcId = 0
  let active = true

  const rpc = async (method: string, payload: unknown, signal?: AbortSignal): Promise<unknown> => {
    const rpcId = `remote-plugin-api-${++nextRpcId}`
    const response = await original(new URL(`${CONTROL_RPC_PREFIX.slice(1)}/${method}`, baseUrl), {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId, method, payload }), ...(signal === undefined ? {} : { signal }),
    })
    if (!response.ok) throw new Error(`remote plugin API control failed (HTTP ${response.status})`)
    const envelope = await response.json() as ControlEnvelope
    if (envelope.type !== 'server-response' || envelope.rpcId !== rpcId || envelope.result?.ok !== true) {
      throw new Error('The Remote Host rejected the plugin API request.')
    }
    return envelope.result.value
  }

  const fetch: Fetch = async (input, init) => {
    if (!active || !isRemotePluginsActive() || typeof document === 'undefined') return original(input, init)
    let requestUrl: URL
    let request: Request
    try {
      requestUrl = new URL(input instanceof Request ? input.url : String(input), baseUrl)
      if (requestUrl.origin !== new URL(baseUrl).origin) return original(input, init)
      request = input instanceof Request ? new Request(input, init) : new Request(requestUrl, init)
    } catch {
      return original(input, init)
    }
    const path = `${requestUrl.pathname}${requestUrl.search}`
    const method = request.method.toUpperCase()
    if (!(path.startsWith('/api/') || path.startsWith('/plugin/')) && !(method === 'POST' && path === '/api/bot')) return original(input, init)
    if (method === 'GET' || method === 'HEAD' || method === 'DELETE' || method === 'POST' || method === 'PUT' || method === 'PATCH') {
      try {
        const hasBody = method !== 'GET' && method !== 'HEAD' && request.body !== null
        const body = hasBody ? await request.clone().text() : undefined
        const contentType = request.headers.get('content-type') ?? undefined
        const signal = init?.signal ?? request.signal
        const result = await rpc('clientPlugins.fetchApi', {
          method, path,
          ...(contentType === undefined ? {} : { contentType }),
          ...(body === undefined ? {} : { body }),
        }, signal ?? undefined) as { status: number; contentType: string; body: string } | undefined
        if (result === undefined) return original(input, init)
        return new Response([204, 205, 304].includes(result.status) ? null : result.body, {
          status: result.status,
          headers: { 'content-type': result.contentType },
        })
      } catch (error) {
        if ((error as { name?: string } | null)?.name === 'AbortError') throw error
        return new Response(JSON.stringify({ ok: false, error: { code: 'remote-plugin/api-unavailable', message: 'The Remote Host plugin route is unavailable.' } }), {
          status: 502, headers: { 'content-type': 'application/json' },
        })
      }
    }
    return original(input, init)
  }
  target.fetch = fetch
  return () => {
    if (!active) return
    active = false
    if (target.fetch === fetch) target.fetch = previous
  }
}
