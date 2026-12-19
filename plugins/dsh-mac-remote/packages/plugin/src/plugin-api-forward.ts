import type { PluginApiRequest, PluginApiResponse } from './client-plugins-bridge.js'

export interface PluginApiConnectionLike {
  createSharedFetchHandler?(channel: '/api'): { fetch(request: Request, peer?: unknown): Promise<Response> }
  authenticatedUrl?(baseUrl: string): string
}

/** Forwards a bounded same-origin `/api/*` request from a Remote plugin to the Host's authenticated local carrier. */
export function createPluginApiForwarder(
  readConnection: () => PluginApiConnectionLike | undefined,
  readPort: () => number | undefined,
  peer?: unknown,
  resolveLaunchUrl?: (origin: string) => string | undefined,
): (request: PluginApiRequest, signal: AbortSignal) => Promise<PluginApiResponse> {
  let cookie: string | undefined
  return async (request, signal) => {
    signal.throwIfAborted()
    const connection = readConnection()
    const handler = connection?.createSharedFetchHandler?.('/api')
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD' && request.body !== undefined
    const headers: Record<string, string> = {}
    if (hasBody) headers['content-type'] = request.contentType ?? 'application/json'
    let response: Response | undefined
    if (handler !== undefined) {
      response = await withSignal(handler.fetch(new Request(`http://127.0.0.1${request.path}`, {
        method: request.method,
        headers,
        ...(hasBody ? { body: request.body } : {}),
        signal,
      }), peer), signal)
    }
    // Plugin webServer routes (e.g. /api/pinned-sessions/layout) are not on the
    // connection Fetch carrier, which answers 404 for them.
    const port = readPort()
    if ((response === undefined || response.status === 404) && typeof port === 'number') {
      let origin = `http://127.0.0.1:${port}`
      const launchUrl = connection?.authenticatedUrl?.(`${origin}/`) ?? resolveLaunchUrl?.(origin)
      if (launchUrl !== undefined) {
        try { origin = new URL(launchUrl).origin } catch { /* keep the loopback origin */ }
      }
      if (cookie === undefined && launchUrl !== undefined) {
        const launch = await fetch(launchUrl, { redirect: 'manual', signal })
        const setCookie = typeof launch.headers.getSetCookie === 'function' ? launch.headers.getSetCookie() : []
        cookie = setCookie.map(item => item.split(';', 1)[0]).join('; ') || undefined
      }
      response = await fetch(`${origin}${request.path}`, {
        method: request.method,
        headers: { ...headers, ...(cookie === undefined ? {} : { cookie }) },
        ...(hasBody ? { body: request.body } : {}),
        signal,
      })
      if (response.status === 401) cookie = undefined
    }
    if (response === undefined) {
      return { status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'gateway/unavailable', message: 'The local plugin route carrier is unavailable.' } }) }
    }
    return {
      status: response.status,
      contentType: response.headers.get('content-type') ?? 'application/json',
      body: await response.text(),
    }
  }
}

function withSignal<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
    void pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}
