import { describe, expect, it, vi } from 'vitest'
import { registerRemotePluginProxyRoute, REMOTE_PLUGIN_PROXY_PREFIX } from '../src/remote-plugin-proxy-route.js'

function fixture(readBundle: (path: string) => Promise<unknown>) {
  let handler: ((req: any, res: any) => Promise<void>) | undefined
  const webServer = { port: 8080, register: (route: any) => { handler = route.handler; return async () => undefined } }
  const logger = { warn: vi.fn(), debug: vi.fn(), info: vi.fn(), error: vi.fn() }
  registerRemotePluginProxyRoute({ webServer: webServer as never, connection: undefined, readBundle: readBundle as never, logger: logger as never })
  const request = async (url: string, method = 'GET', headers: Record<string, string> = {}) => {
    const req = { url, method, headers }
    const captured: { status?: number; headers?: Record<string, string>; body?: unknown } = {}
    const res = {
      headersSent: false,
      writeHead(status: number, responseHeaders?: Record<string, string>) { captured.status = status; captured.headers = responseHeaders; this.headersSent = true },
      end(body?: unknown) { captured.body = body },
    }
    await handler!(req, res)
    return captured
  }
  return { request, logger }
}

describe('remote plugin proxy route', () => {
  it('maps prefixed bundle paths and returns decoded bytes', async () => {
    const readBundle = vi.fn(async (path: string) => ({ status: 200, contentType: 'text/javascript', body: Buffer.from('console.log(1)').toString('base64') }))
    const { request } = fixture(readBundle)
    const result = await request(`${REMOTE_PLUGIN_PROXY_PREFIX}/plugins/a.js?x=1`)
    expect(readBundle).toHaveBeenCalledWith('/plugins/a.js?x=1', expect.any(AbortSignal))
    expect(result.status).toBe(200)
    expect(result.headers?.['content-type']).toBe('text/javascript')
    expect(String(result.body)).toBe('console.log(1)')
  })

  it('supports conditional requests and HEAD', async () => {
    const { request } = fixture(async () => ({ status: 200, contentType: 'text/javascript', body: Buffer.from('x').toString('base64') }))
    const first = await request(`${REMOTE_PLUGIN_PROXY_PREFIX}/plugins/a.js`)
    const etag = first.headers?.etag ?? ''
    expect(etag).toMatch(/^"[0-9a-f]{40}"$/)
    const second = await request(`${REMOTE_PLUGIN_PROXY_PREFIX}/plugins/a.js`, 'GET', { 'if-none-match': etag })
    expect(second.status).toBe(304)
    const head = await request(`${REMOTE_PLUGIN_PROXY_PREFIX}/plugins/a.js`, 'HEAD')
    expect(head.status).toBe(200)
    expect(head.body).toBeUndefined()
  })

  it('rejects non-GET methods, traversal, and maps remote failures', async () => {
    const { request, logger } = fixture(async (path) => {
      if (path.includes('missing')) return { status: 404, contentType: 'text/plain', body: '' }
      if (path.includes('broken')) throw new Error('boom')
      return { status: 200, contentType: 'text/javascript', body: '' }
    })
    expect((await request(`${REMOTE_PLUGIN_PROXY_PREFIX}/plugins/a.js`, 'POST')).status).toBe(405)
    expect((await request(`${REMOTE_PLUGIN_PROXY_PREFIX}/plugins/../x`)).status).toBe(400)
    expect((await request(`${REMOTE_PLUGIN_PROXY_PREFIX}/plugins/missing.js`)).status).toBe(404)
    const broken = await request(`${REMOTE_PLUGIN_PROXY_PREFIX}/plugins/broken.js`)
    expect(broken.status).toBe(502)
    expect(logger.warn).toHaveBeenCalled()
  })
})
