/** Pure projection of DSH native session events into the plugin's chat view model. */

function textOf(content) {
  if (!Array.isArray(content)) return String(content || '')
  return content.map((b) => (b && b.type === 'text' ? b.text : '')).join('')
}

function shortText(value, max = 800) {
  const s = typeof value === 'string' ? value : JSON.stringify(value ?? '')
  return s.length > max ? s.slice(0, max) + '…' : s
}

function argsSummary(args) {
  if (typeof args !== 'string') return shortText(args, 160)
  const s = args.trim()
  return s.length > 160 ? s.slice(0, 160) + '…' : s
}

const FAIL_NOTICE = { cancelled: '已停止', aborted: '已停止', error: '这一轮出错了', interrupted: '这一轮被中断了', 'max-steps': '步数到上限了' }

/**
 * Project durable session events into chat messages.
 * @param {Array<object>} events session events (or history entries with .event)
 */
export function projectEvents(events) {
  const messages = []
  const stepsByCall = new Map()
  let current = null
  let running = false
  let usage = null
  let model = null
  let lastTurnAt = 0
  let title = ''
  const pushBot = () => {
    const m = { role: 'bot', text: '', at: Date.now(), steps: [], meta: {} }
    messages.push(m)
    current = m
    return m
  }
  for (const raw of events || []) {
    const e = raw && raw.event ? raw.event : raw
    if (!e || !e.type) continue
    const data = e.data || {}
    const time = Number(e.time) || 0
    if (e.type === 'session/title') { title = String(data.title || ''); continue }
    if (e.type === 'model/selection') { model = { provider: String(data.provider || ''), model: String(data.model || ''), effort: String(data.reasoningEffort || '') }; continue }
    if (e.type === 'user/message') {
      if (!data.source || data.source.kind !== 'user') continue
      const text = textOf(data.content).trim()
      if (!text) continue
      running = true
      messages.push({ role: 'user', text: text.slice(0, 4000), at: time })
      current = null
      continue
    }
    if (e.type === 'turn/start') { running = true; continue }
    if (e.type === 'turn/end') {
      running = false
      lastTurnAt = time
      const reason = data.reason || { kind: 'completed' }
      if (reason.kind && reason.kind !== 'completed') { const target = current || messages[messages.length - 1]; if (target) target.notice = reason.message || FAIL_NOTICE[reason.kind] || String(reason.kind) }
      continue
    }
    if (e.type === 'assistant/message') {
      const msg = data.message || {}
      const content = Array.isArray(msg.content) ? msg.content : []
      const text = textOf(content).trim()
      const src = msg.source || {}
      if (!current || current.text || current.steps.length) current = pushBot()
      if (text) current.text = (current.text ? current.text + '\n\n' : '') + text.slice(0, 8000)
      current.at = time || current.at
      current.meta = Object.assign({}, current.meta, { provider: src.provider || '', model: src.model || '', effort: src.reasoningEffort || '' })
      if (data.usage) { current.meta.usage = data.usage; usage = data.usage }
      continue
    }
    if (e.type === 'tool/call') {
      const callId = String(data.callId || data.id || ('c' + (e.seq || messages.length)))
      if (!current) current = pushBot()
      let step = stepsByCall.get(callId)
      if (!step) {
        step = { id: callId, name: String(data.name || 'tool'), args: argsSummary(data.arguments), at: time, done: false, text: '', isError: false }
        stepsByCall.set(callId, step)
        current.steps.push(step)
      }
      continue
    }
    if (e.type === 'tool/result') {
      const msg = data.message || data
      const callId = String(msg.toolCallId || data.callId || '')
      const step = stepsByCall.get(callId)
      if (step) {
        step.done = true
        step.isError = !!msg.isError
        step.text = shortText(textOf(msg.content).trim() || '（无输出）', 600)
      }
      continue
    }
  }
  for (const m of messages) {
    if (m.role === 'bot' && !m.text && !m.steps.length) { m.text = '' }
    if (m.role === 'bot' && m.steps.length) m.meta.stepCount = m.steps.length
  }
  // The newest answer is the live partial tail when the session is still running.
  return { messages, running, usage, model, title, lastTurnAt }
}

/**
 * Read footer metrics from DSH session projections: output speed, cache hit rate, context occupancy.
 * @param {object|null} values session projection values
 * @returns {{tps:number|null,cacheHitPercent:number|null,contextPercent:number|null,contextUsed:number|null,contextWindow:number|null,totalTokens:number|null}}
 */
export function metricsOf(values) {
  const out = { tps: null, cacheHitPercent: null, contextPercent: null, contextUsed: null, contextWindow: null, totalTokens: null }
  if (!values || typeof values !== 'object') return out
  const stats = values.sessionStats
  if (stats && Number(stats.decodeMs) > 0) {
    const raw = Math.max(0, Number(stats.decodeTokens) || 0) / (Number(stats.decodeMs) / 1000)
    out.tps = raw >= 10 ? Math.round(raw) : Math.round(raw * 10) / 10
  }
  const rawUsage = values.tokenUsage
  const totals = rawUsage && (rawUsage.totals || rawUsage)
  if (totals && (totals.cacheReadTokens != null || totals.uncachedInputTokens != null)) {
    const read = Number(totals.cacheReadTokens) || 0
    const uncached = Number(totals.uncachedInputTokens) || 0
    const write = Number(totals.cacheWriteTokens) || 0
    const output = Number(totals.outputTokens) || 0
    const denom = uncached + read + write
    if (denom > 0) {
      let pct = Math.round(read / denom * 1000) / 10
      if (pct >= 100 && read < denom) pct = 99.9
      out.cacheHitPercent = pct
    }
    out.totalTokens = denom + output
  }
  const pressure = values.contextPressure
  if (pressure && Number(pressure.contextWindow) > 0) {
    const used = Number(pressure.projectedTokens != null ? pressure.projectedTokens : pressure.pressureTokens)
    if (Number.isFinite(used) && used >= 0) {
      out.contextUsed = used
      out.contextWindow = Number(pressure.contextWindow)
      out.contextPercent = Math.min(100, Math.round(used / out.contextWindow * 100))
    }
  }
  return out
}

/** Accumulate live assistant stream frames into plain text. */
export function projectStream(frames) {
  let out = ''
  for (const f of frames || []) {
    if (!f) continue
    if (f.type === 'text-chunks' && Array.isArray(f.texts)) out += f.texts.join('')
    else if (f.type === 'chunk' && f.chunk) {
      const c = f.chunk
      if (c.type === 'block-end' && c.block && c.block.type === 'text') out = c.block.text
    }
  }
  return out
}
