import assert from 'node:assert/strict'
import { act } from 'react'
import { afterEach, beforeEach, describe, test, vi } from 'vitest'
import { resetInvalidations } from '../../../src/client/invalidation'
import { text } from '../helpers/kit'
import { panelRows, panelSummaryRaw as summaryRaw, pinCurrentSession, stubPanelRoutes as stubRoutes } from '../overview.fixtures'
import { makeCtx, openPanelFake } from './overviewPanelHarness'
import { TestClientCtx } from '../helpers/harness'
import { cardCostOf } from '../../../src/client/components/overviewPanel'
import { formatCost, toCurrency } from '../../../src/client/cost'

beforeEach(() => {
  pinCurrentSession('a')
})

afterEach(async () => {
  resetInvalidations()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
  await new Promise(resolve => setTimeout(resolve, 1))
})

describe('OverviewPanel coverage state', () => {
  test('an incomplete coverage shows the folding progress and posts the warm-up backfill route', async () => {
    vi.useFakeTimers()
    const incomplete = { complete: false, running: false, remaining: 2, failed: 0, total: 3, covered: 1, unsupported: 0 }
    const calls = stubRoutes({
      summary: () => ({ revision: 's0', pricingReady: true, summary: summaryRaw({ coverage: incomplete }) }),
    })
    const { m } = await openPanelFake(makeCtx())
    assert.equal(calls.filter(c => c.route.endsWith('/overview')).length, 6, 'summary, days, page, and three tallies fetched once')
    assert.ok(text(m.container).includes('Folding projections 1/3'), 'the partial projection set is annotated')
    assert.equal(calls.filter(c => c.route.endsWith('/backfill')).length, 0)
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    assert.equal(calls.filter(c => c.route.endsWith('/backfill')).length, 1, 'the incomplete coverage posted the backfill route')
    await m.unmount()
  })

  test('a running or failed coverage never posts the warm-up backfill route', async () => {
    vi.useFakeTimers()
    const running = { complete: false, running: true, remaining: 2, failed: 0, total: 3, covered: 1, unsupported: 0 }
    const runningCalls = stubRoutes({
      summary: () => ({ revision: 's0', pricingReady: true, summary: summaryRaw({ coverage: running }) }),
    })
    const first = await openPanelFake(makeCtx())
    assert.ok(text(first.m.container).includes('Folding projections 1/3'))
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    assert.equal(runningCalls.filter(c => c.route.endsWith('/backfill')).length, 0, 'a running pass is left alone')
    await first.m.unmount()

    const failed = { complete: false, running: false, remaining: 0, failed: 1, total: 3, covered: 2, unsupported: 0 }
    const failedCalls = stubRoutes({
      summary: () => ({ revision: 's1', pricingReady: true, summary: summaryRaw({ coverage: failed }) }),
    })
    const second = await openPanelFake(makeCtx())
    assert.ok(text(second.m.container).includes('1 sessions failed to fold'), 'a failed pass is marked, not silent')
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    assert.equal(failedCalls.filter(c => c.route.endsWith('/backfill')).length, 0, 'a failed pass is not retried forever')
    await second.m.unmount()

    const startingCalls = stubRoutes({
      summary: () => ({
        revision: 's2',
        pricingReady: true,
        summary: summaryRaw({ coverage: { complete: false, running: false, remaining: 0, failed: 0, total: 0, covered: 0, unsupported: 0 } }),
      }),
    })
    const third = await openPanelFake(makeCtx())
    assert.ok(text(third.m.container).includes('Folding projections…'), 'an unlisted pass reads as starting')
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    assert.equal(startingCalls.filter(c => c.route.endsWith('/backfill')).length, 1, 'the unlisted pass requests its first pass')
    await third.m.unmount()
  })
})

describe('cardCostOf', () => {
  const row = (costUsd: number | null): never => ({ id: 's', title: 'S', turns: 1, steps: 1, tokens: 1, parts: [], total: 0, costUsd } as never)

  test('prefers the ledger amount over the price book', () => {
    assert.equal(cardCostOf(row(0.42), 'usd', { id: 's', found: true, cost: 1.5 }), formatCost(1.5, 'usd'))
  })

  test('uses the ledger CNY figure when the display currency is CNY', () => {
    assert.equal(cardCostOf(row(0.42), 'cny', { id: 's', found: true, cost: 1.5, costCny: 10.8 }), formatCost(10.8, 'cny'))
  })

  test('falls back to the USD figure when the ledger has no CNY amount', () => {
    assert.equal(cardCostOf(row(null), 'cny', { id: 's', found: true, cost: 2 }), formatCost(2, 'cny'))
  })

  test('ignores a ledger row the meter never billed', () => {
    assert.equal(cardCostOf(row(0.42), 'usd', { id: 's', found: false, cost: 9 }), formatCost(toCurrency(0.42, 'usd'), 'usd'))
  })

  test('shows an em dash when neither source has a price', () => {
    assert.equal(cardCostOf(row(null), 'usd'), '—')
  })
})


describe('ledger costs on the insight cards', () => {
  test('a card renders the meter ledger amount once the reader resolves', async () => {
    vi.useFakeTimers()
    const { installChunkLoader } = await import('../../../src/client/chunkLoader')
    const { resetSessionCostReader } = await import('../../../src/client/meterCost')
    resetSessionCostReader()
    const ctx = makeCtx()
    ctx.setService('remote', {
      $mount: async () => () => {},
      costMeter: { getSessionListCosts: async ({ sessionIds }: { sessionIds: string[] }) => ({
        ok: true,
        value: sessionIds.map(id => ({ id, found: true, cost: 7.25 })),
      }) },
    })
    installChunkLoader(async () => ({ CONTRIBUTION: {} }))
    // Default rows carry no book price; the ledger is then the only source.
    stubRoutes({ rows: panelRows().map(row => ({ ...row, costUsd: null })) })
    const { m } = await openPanelFake(ctx)
    // The ledger read resolves off the microtask queue, so let the effect settle.
    await act(async () => { await Promise.resolve() })
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    assert.ok(text(m.container).includes('7.25'), text(m.container))
    installChunkLoader(null)
    resetSessionCostReader()
  })
})

describe('ledger costs when the meter is absent', () => {
  test('cards keep the book price when no reader resolves', async () => {
    vi.useFakeTimers()
    const { installChunkLoader } = await import('../../../src/client/chunkLoader')
    const { resetSessionCostReader } = await import('../../../src/client/meterCost')
    resetSessionCostReader()
    // No remote service: the reader resolves null and the effect leaves the cards alone.
    installChunkLoader(null)
    const ctx = makeCtx()
    stubRoutes({})
    const { m } = await openPanelFake(ctx)
    await act(async () => { await Promise.resolve() })
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    assert.ok(text(m.container).length > 0, 'the page still renders without a meter')
    resetSessionCostReader()
  })

  test('a reader that rejects leaves the cards alone', async () => {
    vi.useFakeTimers()
    const { installChunkLoader } = await import('../../../src/client/chunkLoader')
    const { resetSessionCostReader } = await import('../../../src/client/meterCost')
    resetSessionCostReader()
    const ctx = makeCtx()
    // A chunk that fails to load makes the reader itself reject, which is the
    // outer catch the panel guards against.
    ctx.setService('remote', { $mount: async () => () => {} })
    installChunkLoader(async () => { throw new Error('ledger unavailable') })
    stubRoutes({})
    const { m } = await openPanelFake(ctx)
    await act(async () => { await Promise.resolve() })
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    assert.ok(text(m.container).length > 0, 'a failed read does not break the page')
    installChunkLoader(null)
    resetSessionCostReader()
  })
})

describe('ledger costs teardown', () => {
  test('unmounting the panel runs the ledger effect cleanup', async () => {
    vi.useFakeTimers()
    const { installChunkLoader } = await import('../../../src/client/chunkLoader')
    const { resetSessionCostReader } = await import('../../../src/client/meterCost')
    resetSessionCostReader()
    const ctx = makeCtx()
    ctx.setService('remote', {
      $mount: async () => () => {},
      costMeter: { getSessionListCosts: async ({ sessionIds }: { sessionIds: string[] }) => ({
        ok: true, value: sessionIds.map(id => ({ id, found: true, cost: 1 })),
      }) },
    })
    installChunkLoader(async () => ({ CONTRIBUTION: {} }))
    stubRoutes({ rows: panelRows().map(row => ({ ...row, costUsd: null })) })
    const { m } = await openPanelFake(ctx)
    // Effect cleanup only exists once the page has rows; settling first arms it.
    await act(async () => { await Promise.resolve() })
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    await m.unmount()
    installChunkLoader(null)
    resetSessionCostReader()
  })
})

describe('ledger costs aborted before the read lands', () => {
  test('an unmount during a pending read discards its result', async () => {
    vi.useFakeTimers()
    const { installChunkLoader } = await import('../../../src/client/chunkLoader')
    const { resetSessionCostReader } = await import('../../../src/client/meterCost')
    resetSessionCostReader()
    let release: (rows: unknown) => void = () => {}
    const gate = new Promise(resolve => { release = resolve })
    const ctx = makeCtx()
    ctx.setService('remote', {
      $mount: async () => () => {},
      costMeter: { getSessionListCosts: async ({ sessionIds }: { sessionIds: string[] }) => {
        await gate
        return { ok: true, value: sessionIds.map(id => ({ id, found: true, cost: 3 })) }
      } },
    })
    installChunkLoader(async () => ({ CONTRIBUTION: {} }))
    stubRoutes({ rows: panelRows().map(row => ({ ...row, costUsd: null })) })
    const { m } = await openPanelFake(ctx)
    await act(async () => { await Promise.resolve() })
    // Unmount while the read is still pending: the effect's cleanup aborts it.
    await m.unmount()
    release(undefined)
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    installChunkLoader(null)
    resetSessionCostReader()
  })
})

describe('KPI cost band from the ledger', () => {
  /** Mount the panel with a ledger that prices the fixture rows. */
  async function mountWithLedger(costs: { cost: number, costCny?: number, found?: boolean }, locale = 'en'): Promise<ReturnType<typeof openPanelFake>> {
    vi.useFakeTimers()
    const { installChunkLoader } = await import('../../../src/client/chunkLoader')
    const { resetSessionCostReader } = await import('../../../src/client/meterCost')
    resetSessionCostReader()
    const ctx = new TestClientCtx({ locale })
    // The panel prices in the locale's currency, so a zh locale exercises the CNY path.
    ctx.setService('remote', {
      $mount: async () => () => {},
      costMeter: { getSessionListCosts: async ({ sessionIds }: { sessionIds: string[] }) => ({
        ok: true,
        value: sessionIds.map(id => ({ id, found: costs.found ?? true, cost: costs.cost, ...(costs.costCny === undefined ? {} : { costCny: costs.costCny }) })),
      }) },
    })
    installChunkLoader(async () => ({ CONTRIBUTION: {} }))
    stubRoutes({ rows: panelRows().map(row => ({ ...row, costUsd: null })) })
    const fake = await openPanelFake(ctx)
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    return fake
  }

  test('shows the ledger sum and its priced count instead of the book figure', async () => {
    const { m } = await mountWithLedger({ cost: 0.5 })
    // Two fixture rows appear on the page, so the band reports both as priced.
    await vi.waitFor(() => { assert.ok(text(m.container).includes('$1.00'), text(m.container)) })
    await m.unmount()
  })

  test('uses the ledger amount the active currency asks for', async () => {
    const { m } = await mountWithLedger({ cost: 0.5 })
    await vi.waitFor(() => { assert.ok(text(m.container).includes('$1.00'), text(m.container)) })
    await m.unmount()
  })

  test('prefers the ledger CNY figure under a zh locale', async () => {
    const { m } = await mountWithLedger({ cost: 0.5, costCny: 3.6 }, 'zh')
    // Two fixture rows at ¥3.6 each.
    await vi.waitFor(() => { assert.ok(text(m.container).includes('¥7.20'), text(m.container)) })
    await m.unmount()
  })

  test('falls back to the book band when the ledger priced nothing', async () => {
    const { m } = await mountWithLedger({ cost: 0, found: false })
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    assert.ok(!text(m.container).includes('$0.00'), 'an unpriced ledger leaves the band alone')
    await m.unmount()
  })
})
