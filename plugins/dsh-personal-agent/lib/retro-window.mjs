/** 复盘的执行时间窗上下文：把同窗口内其它任务的真实轨迹压成一段叙述性背景。 */
import { deliveryKeyOf } from './core.mjs'
import { isQueueWaiting, isWorkerRunning } from './delivery-queue.mjs'

export const RETRO_WINDOW_MARGIN_MS = 2 * 60 * 1000
export const RETRO_WINDOW_MAX_TASKS = 8
export const RETRO_WINDOW_MAX_EVENTS = 4
export const RETRO_WINDOW_MAX_CHARS = 2400

export const RETRO_SPEED_FACTS = [
  '并行提效实测：同口径 9 次实测里多加一个子代理在这组任务上不更快反而更慢（k=0→k=1 中位墙钟 99.431s→117.305s，慢 18.0%；k=1→k=2 再慢 43.3%，两级都不达提速门槛），不要凭世界知识建议靠加子代理提速。',
  '资源上限实测：10 个全量单测并发互抢资源会产生用例抖动，load 25.77 下重复全量 5 次有 2 次在不同单测上失败（acceptance.test.mjs 时序/共享状态），并发超资源上限不是稳妥的提速手段。'
].join('\n')

const num = (value) => Number(value) || 0
const clip = (text, max) => { const s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max - 1) + '…' : s }
const hhmmss = (at) => { const d = new Date(num(at)); return Number.isNaN(d.getTime()) ? '' : [d.getHours(), d.getMinutes(), d.getSeconds()].map(x => String(x).padStart(2, '0')).join(':') }
const secs = (ms) => Math.max(0, Math.round(num(ms) / 1000)) + ' 秒'
const timeOf = (task, field) => num(task[field]) || num(task.doneAt) || num(task.finishedAt) || num(task.acceptedAt) || num(task.updatedAt) || 0

/** 窗口边界：任务 createdAt → finishedAt（缺失时用现有时间字段兜底），两端各留少量余量。 */
export function retroWindowOf(task = {}) {
  const ats = (Array.isArray(task.events) ? task.events : []).map(e => num(e && e.at)).filter(Boolean)
  const start = num(task.createdAt) || (ats.length ? Math.min(...ats) : 0)
  const end = timeOf(task, 'finishedAt') || (ats.length ? Math.max(...ats) : 0)
  if (!start || !end || end < start) return null
  return { from: start - RETRO_WINDOW_MARGIN_MS, to: end + RETRO_WINDOW_MARGIN_MS, start, end }
}

const EVENT_LABELS = {
  created: '建档', dispatched: '开跑', done: '交回', delivered: '交回', verified: '验收', effective: '生效', retro: '复盘', learned: '落学习',
  failed: '出错', retry: '重试', 'review-judged': '判官判定', 'review-notified': '复核通知', 'merge-check': '合并检查',
  'accept-notified': '验收通知', 'suggestion-notified': '建议卡通知', 'graded-check-cache-hit': '合并检查命中缓存',
  'write-scope-queued': '写范围排队', 'write-scope-queue-timeout': '写范围排队超时', 'auto-continue': '自动续跑',
  'worker-new-problems': '新问题', 'conversation-decision': '会话决定', question: '提问', answered: '回答', closed: '收口', dismissed: '忽略'
}
function milestoneLabel(event) { return EVENT_LABELS[String(event && event.type)] || clip(String(event && event.type || ''), 12) }

/** 从已有任务事件里挑出窗口内的关键时间点，作为叙述性时间线。 */
function milestonesOf(task, window) {
  const events = (Array.isArray(task.events) ? task.events : []).filter(e => e && num(e.at) >= window.from && num(e.at) <= window.to)
  const seen = new Set(); const rows = []
  for (const e of events.sort((a, b) => num(a.at) - num(b.at))) {
    const label = milestoneLabel(e); const key = hhmmss(e.at) + label
    if (!label || seen.has(key)) continue
    seen.add(key); rows.push(hhmmss(e.at) + ' ' + label)
    if (rows.length >= RETRO_WINDOW_MAX_EVENTS) break
  }
  return rows
}

function phaseOf(task) {
  if (task.state === 'done') return '已交回'
  if (task.state === 'shelved') return '已搁置'
  if (isQueueWaiting(task)) return task.flagText === '等待前序处理' ? '排队等前序' : '排队中'
  if (isWorkerRunning(task)) return '在跑'
  if (task.state === 'doing') return String(task.flagText || task.sub || '处理中')
  return String(task.state || '未开始')
}

function factsOf(task, window, state, mainKey) {
  const bits = []
  const deps = Array.isArray(task.blockedBy) ? task.blockedBy.map(String).filter(Boolean) : []
  if (deps.length) bits.push('依赖 ' + clip(deps.join('、'), 60) + '（blockedBy，前序未完成前不开始）')
  const key = deliveryKeyOf(task)
  if (!String(key).startsWith('task:') && key === mainKey) bits.push('与本次复盘任务同一交付组 ' + clip(key, 40) + '，按 FIFO 顺序交付')
  else if (!String(key).startsWith('task:')) bits.push('交付组 ' + clip(key, 40) + '（组内 FIFO）')
  const group = (state.tasks || []).filter(x => x && x.owner !== 'human' && deliveryKeyOf(x) === key)
  if (!String(key).startsWith('task:') && group.length > 1) {
    const ordered = [...group].sort((a, b) => (num(a.queuedAt) || num(a.createdAt) || 0) - (num(b.queuedAt) || num(b.createdAt) || 0))
    const pos = ordered.findIndex(x => x.id === task.id)
    bits.push('同组 ' + group.length + ' 件、按 queuedAt/createdAt 排第 ' + (pos + 1))
  }
  if (num(task.queuedAt)) bits.push('排队时间 ' + hhmmss(task.queuedAt) + (num(task.finishedAt) ? '，到交回等了 ' + secs(num(task.finishedAt) - num(task.queuedAt)) : ''))
  const copy = task.copyMerge || {}
  if (copy.copyDir || copy.startedAt || copy.baselineHash) {
    const merge = copy.result || {}
    bits.push('副本执行：基线 ' + clip(copy.baselineHash || '', 16) + (copy.startedAt ? '、' + hhmmss(copy.startedAt) + ' 开副本' : '') +
      (copy.observation ? '、已观测 diff' : '') + (copy.result ? '、合并' + (merge.ok === false ? '失败' : merge.ok ? '完成' : '已处理') : '') +
      (copy.conflicts || copy.mergeStage === 'conflict' ? '、有冲突' : '') + (copy.cleaned ? '、副本已清理' : ''))
  }
  return bits
}

/** 同窗口内其它任务的叙述性背景；无其它任务或材料不可用时返回空串（不产生噪音段落）。 */
export function buildRetroWindowContext(mainTask, state = {}, options = {}) {
  const window = retroWindowOf(mainTask)
  if (!window) return ''
  const maxTasks = Math.max(1, Math.min(RETRO_WINDOW_MAX_TASKS, Number(options.maxTasks) || RETRO_WINDOW_MAX_TASKS))
  const maxChars = Math.max(200, Math.min(RETRO_WINDOW_MAX_CHARS, Number(options.maxChars) || RETRO_WINDOW_MAX_CHARS))
  const tasks = (Array.isArray(state.tasks) ? state.tasks : []).filter(t => t && t.id && t.id !== mainTask.id && t.owner !== 'human')
  const mainKey = deliveryKeyOf(mainTask)
  const overlapOf = (t) => {
    const s = num(t.createdAt) || timeOf(t, 'updatedAt')
    const e = timeOf(t, 'finishedAt') || (Array.isArray(t.events) ? Math.max(0, ...t.events.map(x => num(x && x.at)).filter(Boolean)) : 0) || num(t.updatedAt) || s
    const lo = Math.max(window.from, s), hi = Math.min(window.to, e || window.to)
    return Math.max(0, hi - lo)
  }
  const peers = tasks.map(t => ({ t, overlap: overlapOf(t), inWindow: overlapOf(t) > 0 || (num(t.createdAt) >= window.from && num(t.createdAt) <= window.to) || (Array.isArray(t.events) ? t.events : []).some(e => e && num(e.at) >= window.from && num(e.at) <= window.to) }))
    .filter(x => x.inWindow).sort((a, b) => b.overlap - a.overlap || (num(a.t.createdAt) || 0) - (num(b.t.createdAt) || 0)).slice(0, maxTasks)
  if (!peers.length) return ''
  const lines = ['本次执行时间窗 ' + hhmmss(window.from) + '–' + hhmmss(window.to) + '（含前后余量）；窗口内还有 ' + peers.length + ' 件其它任务：']
  for (const { t, overlap } of peers) {
    const head = '· ' + clip(t.title || t.id, 60) + '（' + phaseOf(t) + '，' + hhmmss(t.createdAt || t.updatedAt) + ' 建档' + (num(t.finishedAt) ? '、' + hhmmss(t.finishedAt) + ' 交回' : '') + (overlap ? '，与本次重叠约 ' + secs(overlap) : '') + '）'
    const bits = factsOf(t, window, state, mainKey)
    const milestones = milestonesOf(t, window)
    const tail = []
    if (milestones.length) tail.push('事件时间线：' + milestones.join(' → '))
    if (bits.length) tail.push(bits.join('；'))
    lines.push(head + (tail.length ? '：' + tail.join('；') : ''))
    if (lines.join('\n').length > maxChars) break
  }
  if (lines.length > peers.length + 1) lines.push('（其余任务因材料长度上限未展开）')
  const queue = peers.filter(({ t }) => isQueueWaiting(t)).length
  const running = peers.filter(({ t }) => isWorkerRunning(t)).length
  const stats = state.pipelineStats || options.pipelineStats || {}
  const overlaps = num(stats.recycle?.overlap)
  lines.push('窗口并行小结：同时段在跑 ' + running + ' 件、排队 ' + queue + ' 件' + (overlaps ? '；执行队列与回收/检查/判官队列重叠计数 ' + overlaps : '；队列重叠计数未记录') + '。请据此回看是否本可并行却串行、是否存在排队或资源争用，在既有十个维度里判断，不要另造并行度评分。')
  return lines.join('\n').slice(0, maxChars)
}
