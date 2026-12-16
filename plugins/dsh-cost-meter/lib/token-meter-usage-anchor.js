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
const GENERATION = Symbol('dsh-cost-meter.token-meter-usage-anchor.generation')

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

function precedingHeader(records, index) {
  for (let i = index - 1; i >= 0; i--) {
    if (records[i]?.type === 'request/header') {
      const header = records[i].data?.header
      return header == null ? null : header
    }
  }
  return null
}

function anchorOf(records) {
  let index = -1
  for (let i = records.length - 1; i >= 0; i--) if (records[i]?.type === 'assistant/message') { index = i; break }
  if (index < 0) return null
  const header = precedingHeader(records, index)
  if (header == null) return null
  return { header, usage: records[index].data?.usage ?? null, seq: records[index].seq }
}

const CHARS_PER_TOKEN = 4
const BLOCK_OVERHEAD = 4
const ROLE_OVERHEAD = 4

function estimateContent(blocks) {
  let tokens = 0
  for (const block of blocks) {
    if (block.type === 'text' || block.type === 'reasoning') tokens += Math.ceil((block.text ?? '').length / CHARS_PER_TOKEN) + BLOCK_OVERHEAD
    else if (block.type === 'tool-call') tokens += Math.ceil((block.name ?? '').length / CHARS_PER_TOKEN) + Math.ceil((block.arguments ?? '').length / CHARS_PER_TOKEN) + BLOCK_OVERHEAD
    else tokens += BLOCK_OVERHEAD + Math.ceil(JSON.stringify(block).length / CHARS_PER_TOKEN)
  }
  return tokens
}

function estimateMessage(message) {
  if (message == null) return 0
  if (message.role === 'system') {
    let characters = 0
    for (const block of message.content ?? []) {
      const text = block.type === 'text' ? block.text.trim() : JSON.stringify(block)
      if (text.length === 0) continue
      if (characters > 0) characters += 2
      characters += text.length
    }
    return characters === 0 ? 0 : Math.ceil(characters / CHARS_PER_TOKEN) + ROLE_OVERHEAD
  }
  return estimateContent(message.content ?? []) + ROLE_OVERHEAD
}

function messageOf(event) {
  if (event.type === 'user/message') return event.data ?? null
  if (event.type === 'system/message' || event.type === 'developer/message' || event.type === 'assistant/message') {
    const message = event.data?.message
    return message && Array.isArray(message.content) && message.content.length > 0 ? message : null
  }
  if (event.type === 'tool/result') return event.data?.message ?? null
  return null
}

function streamBlocks(stream) {
  if (!Array.isArray(stream)) return null
  const blocks = []
  for (const entry of stream) if (entry?.type === 'chunk' && entry.chunk?.type === 'block-end' && entry.chunk.block) blocks.push(entry.chunk.block)
  return blocks
}

/** Reconstruct the anchor surface the meter would have priced for one message. */
function anchorSurfaceTokens(records, targetIndex) {
  const nodes = []
  let headerSeq = null
  for (let index = 0; index <= targetIndex; index++) {
    const event = records[index]
    if (event.type === 'request/header') { headerSeq = event.seq; continue }
    if (index === targetIndex) {
      let assistantTokens = 0
      if (event.data?.usage !== undefined && headerSeq !== null) {
        const blocks = streamBlocks(event.data.stream) ?? messageOf(event)?.content ?? []
        assistantTokens = blocks.length === 0 ? 0 : estimateContent(blocks) + ROLE_OVERHEAD
      } else assistantTokens = estimateMessage(messageOf(event))
      return nodes.reduce((sum, node) => sum + node.tokens, 0) + assistantTokens
    }
    const op = event.surfaceOp
    if (op === undefined) continue
    const message = messageOf(event)
    const tokens = estimateMessage(message)
    if (op === 'append') { if (message) nodes.push({ seq: event.seq, tokens }) }
    else if (op?.op === 'replace') {
      const start = nodes.findIndex(node => node.seq === op.startSeq), end = nodes.findIndex(node => node.seq === op.endSeq)
      if (start >= 0 && end >= 0 && start <= end) nodes.splice(start, end - start + 1, ...(message ? [{ seq: event.seq, tokens }] : []))
    }
  }
  return null
}

/**
 * An interrupted turn can leave an assistant message without provider usage.
 * It still becomes the meter's latest anchor, which would drop a valid usage
 * sample and fall back to the inflated heuristic. Reuse the newest earlier
 * usage-bearing message that is still on the surface and has a matching
 * header, and measure the surface movement since that message.
 */
function earlierUsageAnchor(records, measurement, effective) {
  if (!Array.isArray(measurement.nodes)) return null
  for (let index = records.length - 1; index >= 0; index--) {
    const message = records[index]
    if (message?.type !== 'assistant/message' || message.data?.usage == null) continue
    if (!measurement.nodes.some(node => node?.seq === message.seq)) continue
    const header = precedingHeader(records, index)
    if (header == null || !optionalHeaderEquals(canonicalHeader(header), effective)) continue
    const before = anchorSurfaceTokens(records, index)
    if (before === null || !Number.isFinite(measurement.surfaceTokens)) continue
    return { usage: message.data.usage, delta: measurement.surfaceTokens - before }
  }
  return null
}

function withUsage(measurement, usage, delta) {
  const tokens = usageTokens(usage)
  if (!Number.isFinite(tokens) || !Number.isFinite(delta)) return measurement
  return Object.freeze({
    ...measurement,
    baseline: Object.freeze({ kind: 'usage', tokens, usage }),
    surfaceDeltaTokens: delta,
    totalTokens: Math.max(0, tokens + delta),
  })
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
  const effective = effectiveHeader(records, session, requestHeader)
  const anchor = anchorOf(records)
  if (anchor === null) return measurement
  const anchorMatches = optionalHeaderEquals(canonicalHeader(anchor.header), effective)
  if (anchor.usage != null) {
    return anchorMatches ? withUsage(measurement, anchor.usage, measurement.surfaceDeltaTokens) : measurement
  }
  if (!anchorMatches) return measurement
  const earlier = earlierUsageAnchor(records, measurement, effective)
  return earlier === null ? measurement : withUsage(measurement, earlier.usage, earlier.delta)
}

export function installTokenMeterUsageAnchor(ctx) {
  if (typeof ctx?.inject !== 'function') return
  ctx.inject(['tokenMeter'], scope => {
    const service = scope.tokenMeter
    const meter = service?.[ORIGINAL] ?? service
    if (!meter || typeof meter.measure !== 'function') return
    const own = Object.getOwnPropertyDescriptor(meter, 'measure')
    let record = installed.get(meter)
    if (record && (Object.getOwnPropertyDescriptor(meter, 'measure')?.value !== record.wrapper || own?.value !== record.wrapper)) record = undefined
    // Two owners in the same module generation share one wrapper. A hot reload
    // creates a new generation whose wrapper must replace the stale one while
    // still wrapping the underlying meter method.
    if (record && record.generation === GENERATION) {
      record.count++
    } else {
      let descriptor = own, proto = meter
      while (!descriptor && (proto = Object.getPrototypeOf(proto))) descriptor = Object.getOwnPropertyDescriptor(proto, 'measure')
      const base = record?.base ?? record?.original?.value ?? descriptor?.value
      if (typeof base !== 'function' || own?.configurable === false) return
      const wrapped = function measureWithUsageAnchor(...args) {
        const measurement = Reflect.apply(base, this, args)
        try { return corrected(measurement, args[0], args[1]) } catch { return measurement }
      }
      Object.defineProperty(wrapped, WRAPPED, { value: true })
      Object.defineProperty(wrapped, GENERATION, { value: GENERATION })
      Object.defineProperty(meter, 'measure', { configurable: true, writable: true, value: wrapped })
      const originalOwn = record?.original ?? own
      record = { wrapper: wrapped, original: originalOwn, base, count: 1, generation: GENERATION }
      installed.set(meter, record)
    }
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
