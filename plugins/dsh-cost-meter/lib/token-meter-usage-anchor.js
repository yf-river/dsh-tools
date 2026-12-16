/**
 * Prefer provider usage as the request anchor even when it is below the
 * heuristic floor. Older token-meter builds rejected a smaller usage sample
 * and reported the local estimate instead, which made compaction trigger
 * early. Hosts that already return a usage baseline are left unchanged.
 */

const ORIGINAL = Symbol.for('cordis.original')
const WRAPPED = Symbol.for('dsh-cost-meter.token-meter-usage-anchor.v1')
const INSTALLED = Symbol.for('dsh-cost-meter.token-meter-usage-anchor.installed.v1')
const installed = globalThis[INSTALLED] ??= new WeakMap()

function canonicalHeader(header) {
  const adapterDefaults = header.adapterDefaults
  return {
    config: header.config,
    ...adapterDefaults?.reasoningEffort === true || adapterDefaults?.maxTokens === true ? { adapterDefaults } : {},
    ...header.tools !== undefined && header.tools.length > 0 ? { tools: header.tools } : {},
  }
}

function callConfigEquals(a, b) {
  if (a.provider !== b.provider || a.model !== b.model || a.reasoningEffort !== b.reasoningEffort || a.temperature !== b.temperature || a.maxTokens !== b.maxTokens) return false
  if (a.stop === undefined || b.stop === undefined) return a.stop === b.stop
  return a.stop.length === b.stop.length && a.stop.every((value, index) => value === b.stop?.[index])
}

function headerEquals(a, b) {
  if (!callConfigEquals(a.config, b.config) || a.adapterDefaults?.reasoningEffort !== b.adapterDefaults?.reasoningEffort || a.adapterDefaults?.maxTokens !== b.adapterDefaults?.maxTokens) return false
  const at = a.tools ?? [], bt = b.tools ?? []
  return at.length === bt.length && at.every((tool, index) => JSON.stringify(tool) === JSON.stringify(bt[index]))
}

function optionalHeaderEquals(left, right) {
  if (left === undefined || right === undefined) return left === right
  return headerEquals(left, right)
}

function usageTokens(usage) {
  return usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0) + usage.outputTokens
}

function anchorOf(records) {
  let index = -1
  for (let i = records.length - 1; i >= 0; i--) if (records[i]?.type === 'assistant/message') { index = i; break }
  if (index < 0) return null
  const message = records[index]
  const usage = message.data?.usage
  if (usage == null) return null
  for (let i = index - 1; i >= 0; i--) {
    if (records[i]?.type === 'request/header') {
      const header = records[i].data?.header
      return header == null ? null : { header, usage }
    }
  }
  return null
}

function effectiveHeader(records, session, requestHeader) {
  if (requestHeader !== undefined) return canonicalHeader(requestHeader)
  if (typeof session.requestHeader === 'function') {
    const header = session.requestHeader()
    return header == null ? undefined : canonicalHeader(header)
  }
  for (let i = records.length - 1; i >= 0; i--) if (records[i]?.type === 'request/header') return canonicalHeader(records[i].data.header)
  return undefined
}

function corrected(measurement, session, requestHeader) {
  if (measurement?.baseline?.kind !== 'estimated' || typeof session?.snapshotEvents !== 'function') return measurement
  const records = session.snapshotEvents()
  if (!Array.isArray(records)) return measurement
  const anchor = anchorOf(records)
  if (anchor === null) return measurement
  const anchorHeader = canonicalHeader(anchor.header)
  if (!optionalHeaderEquals(anchorHeader, effectiveHeader(records, session, requestHeader))) return measurement
  const tokens = usageTokens(anchor.usage)
  if (!Number.isFinite(tokens) || !Number.isFinite(measurement.surfaceDeltaTokens)) return measurement
  return Object.freeze({
    ...measurement,
    baseline: Object.freeze({ kind: 'usage', tokens, usage: anchor.usage }),
    totalTokens: Math.max(0, tokens + measurement.surfaceDeltaTokens),
  })
}

export function installTokenMeterUsageAnchor(ctx) {
  if (typeof ctx?.inject !== 'function') return
  ctx.inject(['tokenMeter'], scope => {
    const service = scope.tokenMeter
    const meter = service?.[ORIGINAL] ?? service
    if (!meter || typeof meter.measure !== 'function') return
    const own = Object.getOwnPropertyDescriptor(meter, 'measure')
    let record = installed.get(meter)
    // A hot reload can replace the wrapper before the previous owner's cleanup
    // runs. Share the live wrapper and release it with the last owner.
    if (record && (Object.getOwnPropertyDescriptor(meter, 'measure')?.value !== record.wrapper || own?.value !== record.wrapper)) record = undefined
    if (!record) {
      if (own?.value?.[WRAPPED]) return
      let descriptor = own, proto = meter
      while (!descriptor && (proto = Object.getPrototypeOf(proto))) descriptor = Object.getOwnPropertyDescriptor(proto, 'measure')
      const original = descriptor?.value
      if (typeof original !== 'function' || own?.configurable === false) return
      const wrapped = function measureWithUsageAnchor(...args) {
        const measurement = Reflect.apply(original, this, args)
        try { return corrected(measurement, args[0], args[1]) } catch { return measurement }
      }
      Object.defineProperty(wrapped, WRAPPED, { value: true })
      Object.defineProperty(meter, 'measure', { configurable: true, writable: true, value: wrapped })
      record = { wrapper: wrapped, original: own, count: 0 }
      installed.set(meter, record)
    }
    record.count++
    scope.effect(() => () => {
      if (record.count > 0) record.count--
      if (record.count > 0) return
      if (installed.get(meter) === record) installed.delete(meter)
      if (Object.getOwnPropertyDescriptor(meter, 'measure')?.value !== record.wrapper) return
      if (record.original) Object.defineProperty(meter, 'measure', record.original)
      else delete meter.measure
    }, 'cost-meter: token meter usage anchor')
  })
}
