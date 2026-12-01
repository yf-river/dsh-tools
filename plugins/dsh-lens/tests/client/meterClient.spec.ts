import assert from 'node:assert/strict'
import { afterEach, describe, test, vi } from 'vitest'
import { installChunkLoader } from '../../src/client/chunkLoader'
import { TestClientCtx, asClientCtx } from './helpers/harness'

/** Import a fresh module so each spec controls the chunk loader itself. */
async function mountWith(loader: ((spec: string) => Promise<unknown>) | undefined, ctx: TestClientCtx): Promise<void> {
  const { mountMeterClient } = await import('../../src/client/meterClient')
  installChunkLoader(loader ?? null)
  mountMeterClient(asClientCtx(ctx))
}

describe('mountMeterClient', () => {
  afterEach(() => { installChunkLoader(null) })
  test('does nothing when the bundle loader has no chunk operation', async () => {
    const ctx = new TestClientCtx()
    const plugged: unknown[] = []
    ;(ctx as unknown as { plugin: (p: unknown, n?: string) => unknown }).plugin = (p) => { plugged.push(p); return {} }
    await mountWith(undefined, ctx)
    assert.deepEqual(plugged, [], 'no chunk means no meter half')
  })

  test('mounts the meter chunk as a child plugin', async () => {
    const ctx = new TestClientCtx()
    const plugged: { apply: unknown, inject: unknown }[] = []
    const names: (string | undefined)[] = []
    ;(ctx as unknown as { plugin: (p: never, n?: string) => unknown }).plugin = (p, n) => {
      plugged.push(p as never)
      names.push(n)
      return {}
    }
    let requested: string | undefined
    await mountWith(async (spec) => {
      requested = spec
      return { apply: () => {}, inject: ['remote'] }
    }, ctx)
    await vi.waitFor(() => { assert.equal(plugged.length, 1) })
    assert.equal(requested, './client.meter.js', 'the meter chunk name')
    assert.deepEqual(plugged[0].inject, ['remote'])
    assert.deepEqual(names, ['dsh-lens-cost-meter'], 'the child fiber is named')
  })

  test('ignores a chunk whose export has no apply', async () => {
    const ctx = new TestClientCtx()
    let called = 0
    ;(ctx as unknown as { plugin: () => unknown }).plugin = () => { called += 1; return {} }
    await mountWith(async () => ({}), ctx)
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(called, 0)
  })

  test('disposing before the chunk lands suppresses the mount', async () => {
    const ctx = new TestClientCtx()
    let called = 0
    ;(ctx as unknown as { plugin: () => unknown }).plugin = () => { called += 1; return {} }
    let release: (value: unknown) => void = () => {}
    const gate = new Promise(resolve => { release = resolve })
    installChunkLoader(async () => await gate)
    const { mountMeterClient } = await import('../../src/client/meterClient')
    mountMeterClient(asClientCtx(ctx))
    ctx.dispose()
    release({ apply: () => {}, inject: [] })
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(called, 0, 'a disposed fiber mounts no meter half')
  })

  test('swallows a failed chunk load', async () => {
    const ctx = new TestClientCtx()
    let called = 0
    ;(ctx as unknown as { plugin: () => unknown }).plugin = () => { called += 1; return {} }
    await mountWith(async () => { throw new Error('chunk missing') }, ctx)
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(called, 0, 'a missing chunk leaves the context half intact')
  })
})
