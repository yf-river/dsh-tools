import { createPluginRouteCatalogGuard, createPluginRouteFetch } from '../plugin-route-client.js'
import type { PluginRouteSessions } from '../plugin-route-client.js'

type Fetch = typeof globalThis.fetch

/** Own the page's route wrapper for exactly one Client activation. */
export function installClientPluginRouteFetch(
  target: { fetch: Fetch },
  baseUrl: string,
  sessions: PluginRouteSessions,
): () => void {
  const previous = target.fetch
  const original: Fetch = (input, init) => previous.call(target, input, init)
  const controller = new AbortController()
  const routeUrl = new URL('api/bot', baseUrl)
  let active = true
  const routeFetch = createPluginRouteFetch(original, baseUrl, {
    beforeResponse: createPluginRouteCatalogGuard(async () => sessions),
  })
  const fetch: Fetch = (input, init) => {
    // A later plugin may still hold this wrapper after we unload. Bypass our
    // retired authority in that chain instead of touching the other plugin's
    // live wrapper or keeping Remote requests alive after disablement.
    if (!active) return original(input, init)
    const requestUrl = new URL(input instanceof Request ? input.url : String(input), baseUrl)
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (method.toUpperCase() !== 'POST' || requestUrl.href !== routeUrl.href) return original(input, init)
    const signal = init?.signal !== undefined ? init.signal : input instanceof Request ? input.signal : undefined
    return routeFetch(input, {
      ...init,
      signal: signal === undefined || signal === null
        ? controller.signal
        : AbortSignal.any([signal, controller.signal]),
    })
  }
  target.fetch = fetch
  return () => {
    if (!active) return
    active = false
    controller.abort(new DOMException('The Remote client was disabled.', 'AbortError'))
    if (target.fetch === fetch) target.fetch = previous
  }
}
