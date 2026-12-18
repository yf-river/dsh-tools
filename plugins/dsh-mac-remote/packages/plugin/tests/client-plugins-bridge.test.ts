import { describe, expect, it, vi } from 'vitest'
import { ClientPluginsBridge, type ClientModulesLike, type PluginApiDispatcher } from '../src/client-plugins-bridge.js'

const modules = (overrides: Partial<ClientModulesLike> = {}): ClientModulesLike => ({
  graph: () => ({ rev: 'r1', entries: [], batches: [] }),
  fetchBundle: vi.fn(async () => new Response('console.log(1)', { status: 200, headers: { 'content-type': 'text/javascript' } })),
  ...overrides,
})

describe('ClientPluginsBridge', () => {
  it('returns the Host graph', async () => {
    const bridge = new ClientPluginsBridge(() => modules(), undefined)
    await expect(bridge.graph()).resolves.toEqual({ graph: { rev: 'r1', entries: [], batches: [] } })
  })

  it('reports FEATURE_NOT_SUPPORTED without a client module system', async () => {
    const bridge = new ClientPluginsBridge(() => undefined, undefined)
    await expect(bridge.graph()).rejects.toMatchObject({ code: 'FEATURE_NOT_SUPPORTED' })
    await expect(bridge.bundle({ path: '/plugins/a.js' })).rejects.toMatchObject({ code: 'FEATURE_NOT_SUPPORTED' })
  })

  it('fetches a bundle and returns base64 text metadata', async () => {
    const source = modules()
    const bridge = new ClientPluginsBridge(() => source, undefined)
    const result = await bridge.bundle({ path: '/plugins/a.js?v=1' })
    expect(result).toEqual({ status: 200, contentType: 'text/javascript', body: Buffer.from('console.log(1)').toString('base64') })
    expect(source.fetchBundle).toHaveBeenCalledWith(expect.any(Request))
  })

  it('rejects traversal and non-plugin paths', async () => {
    const source = modules()
    const bridge = new ClientPluginsBridge(() => source, undefined)
    await expect(bridge.bundle({ path: '/plugins/../secret' })).rejects.toMatchObject({ code: 'INVALID_MESSAGE' })
    await expect(bridge.bundle({ path: '/api/x' })).rejects.toMatchObject({ code: 'INVALID_MESSAGE' })
    await expect(bridge.bundle({})).rejects.toMatchObject({ code: 'INVALID_MESSAGE' })
    expect(source.fetchBundle).not.toHaveBeenCalled()
  })

  it('caps bundle size', async () => {
    const bridge = new ClientPluginsBridge(() => modules({ fetchBundle: async () => new Response('x'.repeat(3 * 1024 * 1024 + 1)) }), undefined)
    await expect(bridge.bundle({ path: '/plugins/big.js' })).rejects.toMatchObject({ code: 'RESPONSE_TOO_LARGE' })
  })

  it('forwards allowed API requests and validates inputs', async () => {
    const dispatch = vi.fn<PluginApiDispatcher>(async () => ({ status: 200, contentType: 'application/json', body: '{}' }))
    const bridge = new ClientPluginsBridge(() => modules(), dispatch)
    await expect(bridge.fetchApi({ method: 'GET', path: '/api/pinned/layout' })).resolves.toMatchObject({ status: 200 })
    expect(dispatch).toHaveBeenCalledWith({ method: 'GET', path: '/api/pinned/layout' }, expect.any(AbortSignal))
    await expect(bridge.fetchApi({ method: 'POST', path: '/api/../secret', body: '{}' })).rejects.toMatchObject({ code: 'INVALID_MESSAGE' })
    await expect(bridge.fetchApi({ method: 'TRACE', path: '/api/x' })).rejects.toMatchObject({ code: 'INVALID_MESSAGE' })
    await expect(bridge.fetchApi({ method: 'GET', path: '/other' })).rejects.toMatchObject({ code: 'INVALID_MESSAGE' })
  })

  it('reports unsupported API forwarding and cap the response size', async () => {
    await expect(new ClientPluginsBridge(() => modules(), undefined).fetchApi({ method: 'GET', path: '/api/x' })).rejects.toMatchObject({ code: 'FEATURE_NOT_SUPPORTED' })
    const big = new ClientPluginsBridge(() => modules(), async () => ({ status: 200, contentType: 'text/plain', body: 'x'.repeat(1024 * 1024 + 1) }))
    await expect(big.fetchApi({ method: 'GET', path: '/api/x' })).rejects.toMatchObject({ code: 'RESPONSE_TOO_LARGE' })
  })
})
