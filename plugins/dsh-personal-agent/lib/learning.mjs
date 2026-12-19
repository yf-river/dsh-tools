/** 学习落点与复盘落账：三档权限（skill 自动改、其余需确认、工具/新做法主动建议）。 */
import { addTaskEvent, createHumanTask, ensureTaskShape } from './core.mjs'
import { decideSink } from './adapters.mjs'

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
    const child = createHumanTask(state, {
      title: isTool ? '建议：' + String(f.suggestion).slice(0, 60) : '采纳这一条改进：' + String(f.suggestion).slice(0, 60),
      kind: 'suggestion', parentTaskId: (task.state === 'doing' ? task.id : ''), at: now,
      sub: isTool ? '我主动提的建议，等你点头' : '复盘发现的改进，等你确认',
      detail: String(f.evidence || ''),
      reason: String(f.basis || f.evidence || ''),
      options: [{ label: isTool ? '同意出方案' : '采纳', value: 'accept' }, { label: isTool ? '先放着' : '先放着', value: 'later' }, { label: '不用', value: 'reject' }],
      recommend: 'accept',
      suggestion: { dimension: f.dimension, type: f.type, basis: f.basis, gap: f.gap, benefit: f.benefit, how: f.how, risk: f.risk, target: sink.sink, shared: sink.scope === 'shared' }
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

/** 你的答复落在建议卡上时，记下反馈：同类建议以后更准；明确驳回的类型以后不再重复提。 */
export function recordSuggestionFeedback(state, task, feedback, at = Date.now()) {
  if (!task || task.kind !== 'suggestion') return
  state.suggestionFeedback = Array.isArray(state.suggestionFeedback) ? state.suggestionFeedback : (state.suggestionFeedback = [])
  const sig = (task.suggestion && task.suggestion.dimension) || '其他'
  state.suggestionFeedback.push({ at, taskId: task.id, feedback, dimension: sig, target: (task.suggestion && task.suggestion.target) || '' })
  if (feedback === 'reject') {
    state.rejectedSuggestionTypes = Array.isArray(state.rejectedSuggestionTypes) ? state.rejectedSuggestionTypes : (state.rejectedSuggestionTypes = [])
    if (!state.rejectedSuggestionTypes.includes(sig)) state.rejectedSuggestionTypes.push(sig)
  }
}

/** 复盘前检查：这个维度是否已被你明确驳回、或已在草稿里有待处理的建议（避免重复提同一类）。 */
export function shouldSkipSuggestion(state, dimension) {
  return Array.isArray(state.rejectedSuggestionTypes) && state.rejectedSuggestionTypes.includes(dimension)
}
