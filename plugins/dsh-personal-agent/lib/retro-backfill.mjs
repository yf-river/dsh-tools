/** 静默复盘补跑的候选判定与预算：纯函数，供 index.js 的巡检、批量动作与单测共用。 */
import { isTaskAccepted } from './core.mjs'

/** 已验收的 AI 任务若没复盘过，或上次复盘是空正文/解析失败，需要幂等补跑。 */
export function retroNeedsBackfill(task) {
  if (!task || task.owner === 'human' || task.kind === 'suggestion' || !isTaskAccepted(task)) return false
  const retro = task.retro
  if (!retro) return true
  return String(retro.error || '') === 'bad_output'
}

/** 按创建时间稳定排序，限量返回候选 id；ids 显式指定时只取其中仍需要补跑的。 */
export function selectRetroBackfill(state, options = {}) {
  const tasks = Array.isArray(state?.tasks) ? state.tasks : []
  const ids = Array.isArray(options.ids) ? options.ids.map(String).filter(Boolean) : null
  const wanted = ids && ids.length ? new Set(ids) : null
  const candidates = tasks.filter(t => retroNeedsBackfill(t) && (!wanted || wanted.has(String(t.id))))
    .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0) || String(a.id).localeCompare(String(b.id)))
  const limit = Math.max(0, Math.min(50, Number(options.limit) || 0)) || 2
  return candidates.slice(0, limit).map(t => String(t.id))
}

/** 第一次调用拿不到正文时，重试提示词追加一句提醒，不跳过复核也不交回人工。 */
export function withRetroRetryReminder(prompt) {
  return { system: prompt.system, user: prompt.user + '\n\n【重试提醒】上一次调用没有返回可解析的 JSON 正文。请只输出一个 JSON 对象：{"findings":[...]} 或 {"none":true}，不要输出思考过程或其它文字。' }
}