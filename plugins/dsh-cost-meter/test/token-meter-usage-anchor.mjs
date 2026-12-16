// The fork corrects an older token-meter that preferred its heuristic floor over
// a smaller provider usage sample. Newer meters already return usage baselines.
import assert from 'node:assert/strict'
import { installTokenMeterUsageAnchor } from '../lib/token-meter-usage-anchor.js'

const header = { config: { provider: 'deepseek', model: 'deepseek-v4-flash', reasoningEffort: 'high', temperature: 0.2, maxTokens: 8192 } }
const usage = { inputTokens: 1000, cacheReadTokens: 40000, cacheWriteTokens: 200, outputTokens: 3000, totalTokens: 44200 }
const anchorHeaderEvent = (seq, value = header) => ({ type: 'request/header', seq, data: { header: value } })

function harness(measurement, records, sessionHeader = header) {
  const signals = []
  const session = { snapshotEvents: () => records }
  if (sessionHeader !== null) session.requestHeader = () => sessionHeader
  const impl = {
    measure(...args) { signals.push(args); return measurement },
    estimateMessage: () => 1,
  }
  const meter = new Proxy(impl, { get(target, prop) { return prop === Symbol.for('cordis.original') ? target : Reflect.get(target, prop) } })
  const cleanups = []
  const ctx = {
    inject(deps, callback) {
      assert.deepEqual(deps, ['tokenMeter'])
      callback({
        tokenMeter: meter,
        effect(setup, label) { assert.equal(label, 'cost-meter: token meter usage anchor'); cleanups.push(setup()); return () => {} },
      })
    },
  }
  return { ctx, impl, meter, session, records, signals, cleanups, dispose: () => cleanups.splice(0).reverse().forEach(fn => fn?.()) }
}

const floor = { logRevision: 7, baseline: { kind: 'estimated', tokens: 180000 }, surfaceDeltaTokens: 1200, totalTokens: 181200, surfaceTokens: 179000, nodes: [] }
{
  const records = [anchorHeaderEvent(1), { type: 'step/start', seq: 2, data: { turn: 1, step: 1 } }, { type: 'assistant/message', seq: 3, data: { turn: 1, step: 1, usage } }, { type: 'step/end', seq: 4, data: { turn: 1, step: 1 } }]
  const h = harness(floor, records)
  installTokenMeterUsageAnchor(h.ctx)
  const result = h.meter.measure(h.session)
  assert.equal(result.baseline.kind, 'usage')
  assert.equal(result.baseline.tokens, 44200)
  assert.deepEqual(result.baseline.usage, usage)
  assert.equal(result.totalTokens, 44200 + 1200)
  assert.equal(result.surfaceDeltaTokens, 1200)
  assert.equal(result.surfaceTokens, 179000)
  assert.equal(result.logRevision, 7)
  assert.equal(h.meter.measure(h.session) === result, false, 'each corrected read returns a detached result')
  assert.equal(Object.isFrozen(result) && Object.isFrozen(result.baseline), true)
  assert.equal(h.signals.length, 2, 'the underlying meter still runs once per call')
  assert.equal(floor.baseline.kind, 'estimated', 'the original measurement is never mutated')
  h.dispose()
  assert.equal(h.meter.measure(h.session), floor, 'disposal restores the original method')
  assert.deepEqual(Object.keys(h.impl), ['measure', 'estimateMessage'], 'no wrapper is left on the instance')
}
{
  // A newer token-meter already reports usage; never pay the log scan again.
  const records = [anchorHeaderEvent(1), { type: 'assistant/message', seq: 2, data: { usage } }]
  const already = { ...floor, baseline: { kind: 'usage', tokens: 44200, usage }, totalTokens: 45400 }
  const h = harness(already, records)
  installTokenMeterUsageAnchor(h.ctx)
  assert.equal(h.meter.measure(h.session), already)
}
for (const [name, records, sessionHeader, requestHeader] of [
  ['anchor has no usage', [anchorHeaderEvent(1), { type: 'assistant/message', seq: 2, data: {} }]],
  ['no assistant message', [anchorHeaderEvent(1)]],
  ['no header before the message', [{ type: 'assistant/message', seq: 1, data: { usage } }]],
  ['latest header differs', [anchorHeaderEvent(1), { type: 'assistant/message', seq: 2, data: { usage } }, anchorHeaderEvent(3, { config: { provider: 'deepseek', model: 'deepseek-v4-pro' } })], { config: { provider: 'deepseek', model: 'deepseek-v4-pro' } }],
  ['explicit request header differs', [anchorHeaderEvent(1), { type: 'assistant/message', seq: 2, data: { usage } }], header, { config: { provider: 'deepseek', model: 'deepseek-v4-pro' } }],
]) {
  const h = harness(floor, records, sessionHeader)
  installTokenMeterUsageAnchor(h.ctx)
  const actual = requestHeader === undefined ? h.meter.measure(h.session) : h.meter.measure(h.session, requestHeader)
  assert.equal(actual, floor, name)
}
for (const [name, anchorConfig, effectiveConfig] of [
  ['empty tools and absent adapter defaults are canonical', { ...header, tools: [] }, header],
  ['matching tools compare in order', { ...header, tools: [{ name: 'a' }, { name: 'b' }] }, { ...header, tools: [{ name: 'a' }, { name: 'b' }] }],
  ['adapter defaults match', { ...header, adapterDefaults: { reasoningEffort: true, maxTokens: false } }, { ...header, adapterDefaults: { reasoningEffort: true, maxTokens: false } }],
]) {
  const records = [anchorHeaderEvent(1, anchorConfig), { type: 'assistant/message', seq: 2, data: { usage } }]
  const h = harness(floor, records, effectiveConfig)
  installTokenMeterUsageAnchor(h.ctx)
  assert.equal(h.meter.measure(h.session).baseline.kind, 'usage', name)
}
for (const [name, anchorConfig, effectiveConfig] of [
  ['a different tool schema rejects the anchor', { ...header, tools: [{ name: 'a', description: 'one' }] }, { ...header, tools: [{ name: 'a', description: 'two' }] }],
  ['adapter defaults differ', { ...header, adapterDefaults: { reasoningEffort: true } }, header],
  ['sampling scalar differs', { ...header, config: { ...header.config, temperature: 0.9 } }, header],
  ['provider differs', { ...header, config: { ...header.config, provider: 'another' } }, header],
]) {
  const records = [anchorHeaderEvent(1, anchorConfig), { type: 'assistant/message', seq: 2, data: { usage } }]
  const h = harness(floor, records, effectiveConfig)
  installTokenMeterUsageAnchor(h.ctx)
  assert.equal(h.meter.measure(h.session).baseline.kind, 'estimated', name)
}
{
  // An explicit request header can restore the anchor route while the log tail moved on.
  const records = [anchorHeaderEvent(1), { type: 'assistant/message', seq: 2, data: { usage } }, anchorHeaderEvent(3, { config: { provider: 'deepseek', model: 'deepseek-v4-pro' } })]
  const h = harness(floor, records, { config: { provider: 'deepseek', model: 'deepseek-v4-pro' } })
  installTokenMeterUsageAnchor(h.ctx)
  assert.equal(h.meter.measure(h.session, header).baseline.kind, 'usage')
  assert.equal(h.meter.measure(h.session, header).totalTokens, 44200 + 1200)
}
{
  // Session mocks without requestHeader() fall back to their last header event.
  const records = [anchorHeaderEvent(1), { type: 'assistant/message', seq: 2, data: { usage } }]
  const h = harness(floor, records, null)
  installTokenMeterUsageAnchor(h.ctx)
  assert.equal(h.meter.measure(h.session).baseline.kind, 'usage')
}
{
  // The anchor is the latest assistant message, not the first one.
  const older = { inputTokens: 10, outputTokens: 1 }
  const records = [anchorHeaderEvent(1), { type: 'assistant/message', seq: 2, data: { usage: older } }, { type: 'user/message', seq: 3 }, { type: 'assistant/message', seq: 4, data: { usage } }]
  const h = harness(floor, records)
  installTokenMeterUsageAnchor(h.ctx)
  assert.equal(h.meter.measure(h.session).baseline.tokens, 44200)
}
{
  // Installed twice (for example, both the GUI hook and core apply): one wrapper only.
  const records = [anchorHeaderEvent(1), { type: 'assistant/message', seq: 2, data: { usage } }]
  const h = harness(floor, records)
  installTokenMeterUsageAnchor(h.ctx)
  installTokenMeterUsageAnchor(h.ctx)
  h.meter.measure(h.session)
  assert.equal(h.signals.length, 1)
  h.dispose()
  assert.equal(h.meter.measure(h.session), floor, 'the wrapper stays until the last owner releases it')
}
{
  // Missing optional usage buckets count as zero, matching TokenMeter.
  const minimal = { inputTokens: 4, outputTokens: 2 }
  const records = [anchorHeaderEvent(1), { type: 'assistant/message', seq: 2, data: { usage: minimal } }]
  const h = harness(floor, records)
  installTokenMeterUsageAnchor(h.ctx)
  const result = h.meter.measure(h.session)
  assert.equal(result.baseline.tokens, 6)
  assert.equal(result.totalTokens, 6 + 1200)
  assert.equal(h.meter.measure(Object.create(null)), floor, 'a session without events is untouched')
}
{
  // A non-configurable measure stays unchanged; no effect is registered.
  const records = [anchorHeaderEvent(1), { type: 'assistant/message', seq: 2, data: { usage } }]
  const impl = { measure: () => floor }
  Object.defineProperty(impl, 'measure', { configurable: false, value: () => floor })
  let effects = 0
  installTokenMeterUsageAnchor({ inject(deps, callback) { callback({ tokenMeter: impl, effect() { effects++ } }) } })
  assert.equal(effects, 0)
  assert.equal(impl.measure({ snapshotEvents: () => records }), floor)
}
{
  // An interrupted turn anchored an assistant message without usage. The newest
  // earlier usage-bearing message still on the surface keeps the provider anchor.
  const nodes = [
    { seq: 2, tokens: 108, heuristicTokens: 108 },
    { seq: 3, tokens: 18, heuristicTokens: 18 },
    { seq: 4, tokens: 11, heuristicTokens: 11 },
    { seq: 5, tokens: 28, heuristicTokens: 28 },
  ]
  const estimated = { ...floor, surfaceDeltaTokens: 57, totalTokens: 180057, surfaceTokens: 57, nodes }
  const records = [
    anchorHeaderEvent(1),
    { type: 'assistant/message', seq: 2, data: { usage, message: { role: 'assistant', content: [{ type: 'text', text: 'abcd'.repeat(100) }] } } },
    { type: 'user/message', seq: 3, data: { role: 'user', content: [{ type: 'text', text: 'x'.repeat(40) }] } },
    { type: 'assistant/message', seq: 4, data: { message: { role: 'assistant', content: [{ type: 'reasoning', text: 'interrupted' }] } } },
    { type: 'tool/result', seq: 5, data: { message: { role: 'tool', content: [{ type: 'text', text: 'y'.repeat(80) }] } } },
  ]
  const h = harness(estimated, records)
  installTokenMeterUsageAnchor(h.ctx)
  const result = h.meter.measure(h.session)
  assert.equal(result.baseline.kind, 'usage')
  assert.equal(result.baseline.tokens, 44200)
  assert.deepEqual(result.baseline.usage, usage)
  assert.equal(result.surfaceTokens, 57)
  assert.equal(result.surfaceDeltaTokens, 57 - 108, 'the surface after the usage-bearing message is the movement')
  assert.equal(result.totalTokens, Math.max(0, 44200 + 57 - 108))
  assert.equal(Object.isFrozen(result) && Object.isFrozen(result.baseline), true)
  h.dispose()
}
{
  // The earlier usage message was replaced away from the measured surface.
  const nodes = [{ seq: 1, tokens: 500, heuristicTokens: 500 }, { seq: 5, tokens: 400, heuristicTokens: 400 }]
  const estimated = { ...floor, surfaceDeltaTokens: 900, totalTokens: 180900, surfaceTokens: 900, nodes }
  const records = [
    anchorHeaderEvent(1),
    { type: 'assistant/message', seq: 2, data: { usage } },
    { type: 'assistant/message', seq: 4, data: {} },
    { type: 'tool/result', seq: 5, data: {} },
  ]
  const h = harness(estimated, records)
  installTokenMeterUsageAnchor(h.ctx)
  assert.equal(h.meter.measure(h.session), estimated, 'shadowed usage-bearing messages are ignored')
}
{
  // The earlier message belongs to an earlier header; it must not be reused.
  const otherHeader = { config: { ...header.config, reasoningEffort: 'low' } }
  const currentHeader = header
  const nodes = [
    { seq: 1, tokens: 500, heuristicTokens: 500 },
    { seq: 2, tokens: 600, heuristicTokens: 600 },
    { seq: 4, tokens: 600, heuristicTokens: 600 },
  ]
  const estimated = { ...floor, surfaceDeltaTokens: 600, totalTokens: 180600, surfaceTokens: 1700, nodes }
  const records = [
    anchorHeaderEvent(1, otherHeader),
    { type: 'assistant/message', seq: 2, data: { usage } },
    anchorHeaderEvent(3, currentHeader),
    { type: 'assistant/message', seq: 4, data: {} },
  ]
  const h = harness(estimated, records, currentHeader)
  installTokenMeterUsageAnchor(h.ctx)
  assert.equal(h.meter.measure(h.session), estimated, 'only a usage-bearing message on the matching header can anchor')
}
{
  // When the latest anchor header no longer matches, do not fall back either.
  const otherHeader = { config: { ...header.config, reasoningEffort: 'low' } }
  const nodes = [
    { seq: 1, tokens: 500, heuristicTokens: 500 },
    { seq: 2, tokens: 600, heuristicTokens: 600 },
    { seq: 4, tokens: 600, heuristicTokens: 600 },
  ]
  const estimated = { ...floor, surfaceDeltaTokens: 600, totalTokens: 180600, surfaceTokens: 1700, nodes }
  const records = [
    anchorHeaderEvent(1, header),
    { type: 'assistant/message', seq: 2, data: { usage } },
    anchorHeaderEvent(3, otherHeader),
    { type: 'assistant/message', seq: 4, data: {} },
  ]
  const h = harness(estimated, records, otherHeader)
  installTokenMeterUsageAnchor(h.ctx)
  assert.equal(h.meter.measure(h.session), estimated, 'a mismatched latest anchor keeps the estimate')
}
console.log('[ok] token-meter usage anchor: matching usage overrides an older estimate floor, mismatches and newer meters stay untouched, disposal restores the meter')
