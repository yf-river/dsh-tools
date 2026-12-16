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
console.log('[ok] token-meter usage anchor: matching usage overrides an older estimate floor, mismatches and newer meters stay untouched, disposal restores the meter')
