import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { HostWebServerLike } from './control-route.js'
import type { SafeLogger } from './logging.js'

/** Same-origin prefix through which the Remote page loads the connected Host's client plugins. */
export const REMOTE_PLUGIN_PROXY_PREFIX = '/dsh-mac-remote-plugins'

interface ProxyConnectionLike {
  requestRejection?(request: { headers: Record<string, unknown> }): number | undefined
  admit?(request: unknown): { rejection?: number } | undefined
}

export interface RemotePluginProxyOptions {
  webServer: HostWebServerLike | undefined
  connection: ProxyConnectionLike | undefined
  readBundle: (path: string, signal: AbortSignal) => Promise<unknown>
  logger: SafeLogger
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** Registers the authenticated page-facing proxy for remote client-plugin bundles. */
export function registerRemotePluginProxyRoute(options: RemotePluginProxyOptions): () => Promise<void> {
  const { webServer, connection } = options
  if (webServer === undefined) return async () => undefined
  let disposed = false
  const dispose = webServer.register({
    kind: 'prefix',
    path: REMOTE_PLUGIN_PROXY_PREFIX,
    handler: async (req: IncomingMessage, res: ServerResponse) => {
      if (disposed) { json(res, 503, { error: 'proxy-disposed' }); return }
      const rejection = connection?.requestRejection?.(req as unknown as { headers: Record<string, unknown> })
      if (rejection !== undefined) {
        res.writeHead(rejection)
        res.end(rejection === 401 ? 'unauthorized' : 'forbidden')
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { allow: 'GET, HEAD' })
        res.end('method not allowed')
        return
      }
      const url = new URL(req.url ?? '/', 'http://dsh.internal')
      if (!url.pathname.startsWith(`${REMOTE_PLUGIN_PROXY_PREFIX}/`)) { json(res, 404, { error: 'not-found' }); return }
      const path = `/${url.pathname.slice(REMOTE_PLUGIN_PROXY_PREFIX.length + 1)}${url.search}`
      if (!path.startsWith('/plugins/') || path.split('/').some(segment => segment === '..' || segment === '.')) { json(res, 400, { error: 'invalid-path' }); return }
      try {
        const result = await options.readBundle(path, AbortSignal.timeout(30_000))
        if (!isRecord(result) || typeof result.status !== 'number' || typeof result.contentType !== 'string' || typeof result.body !== 'string') {
          json(res, 502, { error: 'invalid-proxy-response' })
          return
        }
        if (result.status !== 200) {
          res.writeHead(result.status === 404 ? 404 : 502, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
          res.end(result.status === 404 ? 'not found' : 'remote plugin bundle unavailable')
          return
        }
        const bytes = Buffer.from(result.body, 'base64')
        const etag = `"${createHash('sha1').update(bytes).digest('hex')}"`
        const headers: Record<string, string> = {
          'content-type': result.contentType,
          'content-length': String(bytes.byteLength),
          'cache-control': 'no-cache',
          'x-content-type-options': 'nosniff',
          etag,
        }
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, { etag, 'cache-control': 'no-cache' })
          res.end()
          return
        }
        res.writeHead(200, headers)
        res.end(req.method === 'HEAD' ? undefined : bytes)
      } catch (error) {
        options.logger.warn('remote plugin bundle proxy failed', { code: error instanceof Error ? error.name : 'unknown' })
        if (!res.headersSent) json(res, 502, { error: 'remote-plugin-bundle-unavailable' })
        else res.end()
      }
    },
  })
  return async () => {
    disposed = true
    await dispose()
  }
}
