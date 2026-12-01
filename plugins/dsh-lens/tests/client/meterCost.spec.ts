import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test, vi } from 'vitest'
import { installChunkLoader } from '../../src/client/chunkLoader'
import { resetSessionCostReader } from '../../src/client/meterCost'
import { TestClientCtx, asClientCtx } from './helpers/harness'

/** A session-list namespace the meter would publish after its contribution mounts. */
function faceOf(rows: { id: string, found: boolean, cost: number }[], ok = true): {
  calls: { sessionIds: string[], period: string }[]
  getSessionListCosts(query: { sessionIds: string[], period: 'total' | 'today' }): Promise<unknown>
} {
  const calls: { sessionIds: string[], period: string }[] = []
  return {
    calls,
    async getSessionListCosts(query) {
      calls.push(query)
      return ok ? { ok: true, value: rows.filter(row => query.sessionIds.includes(row.id)) } : { ok: false }
    },
  }
}

type CostReader = (ids: string[]) => Promise<Map<string, { id: string, cost: number }>>

/** Import a fresh module so its module-level reader cache starts empty. */
async function freshReader(): Promise<(ctx: unknown) => Promise<CostReader | null>> {
  resetSessionCostReader()
  const mod = await import('../../src/client/meterCost')
  return mod.sessionCostReader as unknown as (ctx: unknown) => Promise<CostReader | null>
}

describe('sessionCostReader', () => {
  afterEach(() => { installChunkLoader(null); resetSessionCostReader() })

  test('stays pending while the remote service is absent', async () => {
    resetSessionCostReader()
    const read = await freshReader()
    const ctx = new TestClientCtx()
    // `inject` starts its callback only once the declaration can be satisfied, so a
    // Host without `remote` leaves the reader unresolved rather than rejecting.
    const settled = await Promise.race([
      read(asClientCtx(ctx)).then(() => 'resolved'),
      new Promise(resolve => setTimeout(() => resolve('pending'), 50)),
    ])
    assert.equal(settled, 'pending')
  })

  test('resolves null when the bundle has no chunk loader', async () => {
    resetSessionCostReader()
    const ctx = new TestClientCtx({ services: { remote: { $mount: async () => () => {} } } })
    const { sessionCostReader: reader } = await import('../../src/client/meterCost')
    assert.equal(await reader(asClientCtx(ctx)), null)
  })

  test('resolves null when the remote service cannot mount contributions', async () => {
    resetSessionCostReader()
    const ctx = new TestClientCtx({ services: { remote: {} } })
    const { sessionCostReader: reader } = await import('../../src/client/meterCost')
    assert.equal(await reader(asClientCtx(ctx)), null)
  })

  test('returns null when the bundle loader has no chunk operation', async () => {
    const read = await freshReader()
    const ctx = new TestClientCtx({ services: { remote: { $mount: async () => () => {} } } })
    assert.equal(await read(asClientCtx(ctx)), null)
  })

  test('mounts the session-list contribution and prices the requested ids', async () => {
    const read = await freshReader()
    const face = faceOf([
      { id: 'a', found: true, cost: 0.5 },
      { id: 'b', found: true, cost: 1.5 },
    ])
    const mounted: unknown[] = []
    const ctx = new TestClientCtx({ services: { remote: {
      $mount: async (contribution: unknown) => { mounted.push(contribution); return () => {} },
      costMeter: face,
    } } })
    installChunkLoader(async () => ({ CONTRIBUTION: { package: 'p' } }))
    const reader = await read(asClientCtx(ctx))
    assert.ok(reader !== null)
    assert.deepEqual(mounted, [{ package: 'p' }], 'the contribution mounts once')
    const costs = await reader(['a', 'b'])
    assert.deepEqual([...costs.values()].map(row => row.cost).sort(), [0.5, 1.5])
    assert.deepEqual(face.calls, [{ sessionIds: ['a', 'b'], period: 'total' }])
  })

  test('batches ids in hundreds and skips a failed batch', async () => {
    const read = await freshReader()
    const face = faceOf([{ id: 'x', found: true, cost: 2 }])
    const ctx = new TestClientCtx({ services: { remote: { $mount: async () => () => {}, costMeter: face } } })
    installChunkLoader(async () => ({ CONTRIBUTION: {} }))
    const reader = await read(asClientCtx(ctx))
    assert.ok(reader !== null)
    const ids = Array.from({ length: 150 }, (_, index) => `s${index}`)
    const costs = await reader(ids)
    assert.equal(face.calls.length, 2, 'one call per hundred ids')
    assert.equal(face.calls[0].sessionIds.length, 100)
    assert.equal(face.calls[1].sessionIds.length, 50)
    assert.deepEqual([...costs.keys()], [], 'ids outside the returned rows are omitted')
  })

  test('skips a batch the meter rejects and keeps the rest', async () => {
    resetSessionCostReader()
    const face = {
      calls: 0,
      async getSessionListCosts() {
        face.calls += 1
        return face.calls === 1 ? { ok: false } : { ok: true, value: [{ id: 'b', found: true, cost: 3 }] }
      },
    }
    const ctx = new TestClientCtx({ services: { remote: { $mount: async () => () => {}, costMeter: face } } })
    installChunkLoader(async () => ({ CONTRIBUTION: {} }))
    const { sessionCostReader: reader } = await import('../../src/client/meterCost')
    const load = await reader(asClientCtx(ctx))
    assert.ok(load !== null)
    const ids = Array.from({ length: 120 }, (_, i) => `s${i}`)
    const costs = await load(ids)
    assert.equal(face.calls, 2, 'both batches are attempted')
    assert.deepEqual([...costs.keys()], ['b'], 'the rejected batch contributes nothing')
  })

  test('resolves null when loading the contribution chunk throws', async () => {
    resetSessionCostReader()
    const ctx = new TestClientCtx({ services: { remote: { $mount: async () => () => {} } } })
    installChunkLoader(async () => { throw new Error('chunk missing') })
    const { sessionCostReader: reader } = await import('../../src/client/meterCost')
    assert.equal(await reader(asClientCtx(ctx)), null)
  })

  test('resolves an empty map when the face never appears', async () => {
    const read = await freshReader()
    const ctx = new TestClientCtx({ services: { remote: { $mount: async () => () => {} } } })
    installChunkLoader(async () => ({ CONTRIBUTION: {} }))
    const reader = await read(asClientCtx(ctx))
    assert.ok(reader !== null)
    assert.equal((await reader(['a'])).size, 0)
  })
})
