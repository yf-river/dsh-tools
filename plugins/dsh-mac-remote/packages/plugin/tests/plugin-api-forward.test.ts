import { describe, expect, it, vi } from 'vitest'
import { createPluginApiForwarder } from '../src/plugin-api-forward.js'

describe('createPluginApiForwarder', () => {
  it('forwards method, path, headers and body through the shared fetch handler', async () => {
    const fetch = vi.fn(async (request: Request) => Response.json({ ok: true, method: request.method }))
    const forwarder = createPluginApiForwarder(() => ({ createSharedFetchHandler: () => ({ fetch }) }), () => undefined, { peer: 1 })
    const result = await forwarder({ method: 'POST', path: '/api/pinned/layout?a=1', contentType: 'application/json', body: '{"x":1}' }, AbortSignal.timeout(1000))
    expect(fetch).toHaveBeenCalledOnce()
    const request = fetch.mock.calls[0]![0] as Request
    expect(request.method).toBe('POST')
    expect(request.url).toBe('http://127.0.0.1/api/pinned/layout?a=1')
    expect(request.headers.get('content-type')).toBe('application/json')
    expect(await request.text()).toBe('{"x":1}')
    expect(result).toEqual({ status: 200, contentType: 'application/json', body: '{"ok":true,"method":"POST"}' })
  })

  it('returns 503 when neither a handler nor an authenticated HTTP origin is available', async () => {
    const forwarder = createPluginApiForwarder(() => undefined, () => undefined)
    const result = await forwarder({ method: 'GET', path: '/api/x' }, AbortSignal.timeout(1000))
    expect(result.status).toBe(503)
    expect(JSON.parse(result.body)).toMatchObject({ ok: false })
  })

  it('falls back to the local HTTP port when the connection carrier answers 404 for a plugin web route', async () => {
    const original = globalThis.fetch
    const calls: string[] = []
    const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      calls.push(url)
      if (url.endsWith('/?auth=1')) return new Response(null, { status: 302, headers: { 'set-cookie': 'dsh=abc; Path=/; HttpOnly' } })
      return Response.json({ version: 1 })
    })
    vi.stubGlobal('fetch', mock)
    try {
      const fetch = vi.fn(async () => new Response('not found', { status: 404 }))
      const forwarder = createPluginApiForwarder(() => ({ createSharedFetchHandler: () => ({ fetch }), authenticatedUrl: base => `${base}?auth=1` }), () => 43210)
      const result = await forwarder({ method: 'GET', path: '/api/pinned-sessions/layout' }, AbortSignal.timeout(1000))
      expect(fetch).toHaveBeenCalledOnce()
      expect(result.status).toBe(200)
      expect(result.body).toBe('{"version":1}')
      expect(calls).toEqual(['http://127.0.0.1:43210/?auth=1', 'http://127.0.0.1:43210/api/pinned-sessions/layout'])
    } finally {
      vi.stubGlobal('fetch', original)
    }
  })

  it('uses the launch-url resolver when connection.authenticatedUrl is absent', async () => {
    const original = globalThis.fetch
    const calls: string[] = []
    const mock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      calls.push(url)
      if (url.includes('token=abc')) return new Response(null, { status: 302, headers: { 'set-cookie': 'dsh=xyz; Path=/; HttpOnly' } })
      return Response.json({ version: 1 })
    })
    vi.stubGlobal('fetch', mock)
    try {
      const fetch = vi.fn(async () => new Response('not found', { status: 404 }))
      const forwarder = createPluginApiForwarder(() => ({ createSharedFetchHandler: () => ({ fetch }) }), () => 43210, undefined, origin => `${origin}/?token=abc`)
      const result = await forwarder({ method: 'GET', path: '/api/pinned-sessions/layout' }, AbortSignal.timeout(1000))
      expect(result.status).toBe(200)
      expect(calls).toEqual(['http://127.0.0.1:43210/?token=abc', 'http://127.0.0.1:43210/api/pinned-sessions/layout'])
    } finally {
      vi.stubGlobal('fetch', original)
    }
  })

  it('uses authenticatedUrl cookies against the local HTTP port', async () => {
    const original = globalThis.fetch
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, init })
      if (url.endsWith('/?auth=1')) return new Response(null, { status: 302, headers: { 'set-cookie': 'dsh=abc; Path=/; HttpOnly' } })
      return Response.json({ ok: true })
    })
    vi.stubGlobal('fetch', mock)
    try {
      const forwarder = createPluginApiForwarder(() => ({ authenticatedUrl: base => `${base}?auth=1` }), () => 43210)
      const result = await forwarder({ method: 'GET', path: '/api/x?y=2' }, AbortSignal.timeout(1000))
      expect(result.status).toBe(200)
      expect(calls.map(call => call.url)).toEqual(['http://127.0.0.1:43210/?auth=1', 'http://127.0.0.1:43210/api/x?y=2'])
      expect((calls[1]!.init?.headers as Record<string, string>).cookie).toBe('dsh=abc')
    } finally {
      vi.stubGlobal('fetch', original)
    }
  })
})
