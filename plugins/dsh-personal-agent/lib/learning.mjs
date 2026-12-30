/** 学习落点与复盘落账：三档权限（skill 自动改、其余需确认、工具/新做法主动建议）。 */
import { addTaskEvent, createHumanTask, ensureTaskShape } from './core.mjs'
import { decideSink, buildSuggestionCard } from './adapters.mjs'

/** 把一次复盘产出写进任务账：自动档记录已生效（由调用方写入 DSH 本地 skill），确认档生成派给你的任务或建议。 */
export function applyRetroFindings(state, task, findings = [], input = {}) {
  ensureTaskShape(task)
  const now = input.at || Date.now()
  const created = []
  const applied = []
  const log = Array.isArray(state.learningLog) ? state.learningLog : (state.learningLog = [])
  for (const f of findings) {
    const sink = decideSink(f)
    const entry = { at: now, taskId: task.id, dimension: f.dimension, type: f.type, target: sink.sink, permission: sink.permission, scope: sink.scope, suggestion: f.suggestion, applied: false, ref: '' }
    if (sink.permission === 'auto' && input.applyAuto) {
      const result = input.applyAuto(f, sink) || {}
      entry.applied = !!result.ok
      entry.ref = result.ref || ''
      entry.before = result.before || ''
      entry.after = result.after || ''
      entry.name = result.name || ''
      if (entry.applied) {
        log.push(entry)
        task.learning.push({ at: now, kind: 'skill', target: sink.sink, applied: true, ref: entry.ref, name: entry.name || '' })
        addTaskEvent(state, task.id, 'learned', { at: now, target: sink.sink, applied: true, ref: entry.ref, key: 'learned:' + now + ':' + applied.length })
        applied.push(entry)
        continue
      }
      // 自动写回失败：仍然落到「派给你的任务」，不默默丢掉
    }
    // 需要你确认：派给你一张任务；工具/新做法也走同一张卡，写清五件事
    const isTool = sink.sink === 'tool-proposal'
    const { card, options } = buildSuggestionCard(f, { isTool })
    const child = createHumanTask(state, {
      title: card.title,
      kind: 'suggestion', parentTaskId: (task.state === 'doing' ? task.id : ''), at: now,
      sub: isTool ? '我主动提的建议，等你点头' : '复盘发现的改进，等你确认',
      detail: card.action,
      reason: card.why,
      options,
      recommend: 'accept',
      card,
      suggestion: {
        dimension: f.dimension, type: f.type, basis: f.basis, gap: f.gap, benefit: f.benefit, how: f.how, risk: f.risk, target: sink.sink, shared: sink.scope === 'shared',
        evidence: String(f.evidence || '').slice(0, 400), cardTitle: card.title, cardAction: card.action, cardWhy: card.why,
        ...(Array.isArray(f.cardOptions) && f.cardOptions.length ? { cardOptions: options } : {})
      }
    })
    state.suggestions = Array.isArray(state.suggestions) ? state.suggestions : (state.suggestions = [])
    state.suggestions.push({ at: now, taskId: task.id, childId: child.id, dimension: f.dimension, type: f.type, target: sink.sink })
    longLogPush(log, { ...entry, applied: false, ref: child.id, taskId: task.id })
    addTaskEvent(state, task.id, 'learned', { at: now, target: sink.sink, applied: false, childTaskId: child.id, key: 'learned:' + now + ':' + applied.length + ':' + child.id })
    created.push(child)
  }
  return { applied, created }
}
function longLogPush(log, entry) { log.push(entry); if (log.length > 500) log.splice(0, log.length - 500) }

/**
 * 你的答复落在建议卡上时记下反馈。「不改」（value=reject）只是这一个候选不采纳，不通知秘书，也不封禁整个维度；
 * UI 已不再提供「先放着」「以后同类不再提」按钮；旧数据/API 显式传 value=never 或 userExplicitNever=true 时仍保留兼容，写入 rejectedSuggestionTypes。
 */
export function recordSuggestionFeedback(state, task, feedback, at = Date.now(), meta = {}) {
  if (!task || task.kind !== 'suggestion') return
  state.suggestionFeedback = Array.isArray(state.suggestionFeedback) ? state.suggestionFeedback : (state.suggestionFeedback = [])
  const sig = (task.suggestion && task.suggestion.dimension) || '其他'
  const explicitNever = feedback === 'never' || meta.userExplicitNever === true
  const entry = { at, taskId: task.id, feedback: explicitNever ? 'never' : feedback, dimension: sig, target: (task.suggestion && task.suggestion.target) || '' }
  if (explicitNever) entry.explicitNever = true
  state.suggestionFeedback.push(entry)
  if (explicitNever) {
    state.rejectedSuggestionTypes = Array.isArray(state.rejectedSuggestionTypes) ? state.rejectedSuggestionTypes : (state.rejectedSuggestionTypes = [])
    if (!state.rejectedSuggestionTypes.includes(sig)) state.rejectedSuggestionTypes.push(sig)
  }
  if (entry.feedback === 'reject' || entry.feedback === 'not-now') {
    for (const s of (Array.isArray(state.suggestions) ? state.suggestions : [])) {
      if (s && s.childId === task.id) { if (entry.feedback === 'reject') s.dismissedAt = at; else s.snoozedAt = at }
    }
  }
}

/** 修正旧记录：把不是明确「以后同类不再提」的 reject 记成 dismissed（仅收起/已处理），并按明确拒绝重建维度封禁表。 */
export function repairSuggestionRejectRecords(state, at = Date.now(), options = {}) {
  const list = Array.isArray(state.suggestionFeedback) ? state.suggestionFeedback : []
  const only = Array.isArray(options.taskIds) && options.taskIds.length ? new Set(options.taskIds.map(String)) : null
  let corrected = 0
  for (const f of list) {
    if (only && !only.has(String(f && f.taskId))) continue
    if (f && f.feedback === 'reject' && f.explicitNever !== true) {
      f.correctedFrom = 'reject'
      f.feedback = 'dismissed'
      f.correctedAt = at
      corrected++
    }
  }
  const kept = []
  for (const f of list) {
    if (f && (f.feedback === 'never' || f.explicitNever === true) && f.dimension && !kept.includes(f.dimension)) kept.push(f.dimension)
  }
  if (Array.isArray(state.rejectedSuggestionTypes) || kept.length) state.rejectedSuggestionTypes = kept
  return { corrected, keptDimensions: kept }
}

/** 复盘前检查：这个维度是否已被你明确驳回、或已在草稿里有待处理的建议（避免重复提同一类）。 */
export function shouldSkipSuggestion(state, dimension) {
  return Array.isArray(state.rejectedSuggestionTypes) && state.rejectedSuggestionTypes.includes(dimension)
}
