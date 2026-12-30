/** Pure state logic for dsh-personal-agent. Real wall-clock time; no simulated time, no demo data. */
import { createSeed } from './seed.mjs'
import { doneReportOf, doneInferredConclusion } from './done-report.mjs'
import * as doneReportHelpers from './done-report.mjs'

export { createSeed, doneReportOf, doneInferredConclusion }

const pad2 = (n) => (n < 10 ? '0' : '') + n

function nowDate(state) { return state && state._now instanceof Date ? state._now : new Date() }
export function setNow(state, date) { Object.defineProperty(state, '_now', { value: date, configurable: true, enumerable: false }) }

function dayKeyOf(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) }

/** 项目底稿：挂在现有 stream 上（stream 就是后台资料夹/项目），旧 state 缺失时补空结构。 */
export const BRIEF_LIMITS = { goal: 200, next: 200, item: 120, decisions: 40, questions: 20, totalChars: 6000, autoItem: 520, archiveVersions: 20 }
export const BRIEF_FACT_DECISIONS = 4

/** 占位文本不算当前有效事实；底稿结论与对话注入都要过滤。 */
export function isPlaceholderBriefText(text) {
  return /^(?:无|无。|暂无|暂无。|（无）|\(无\)|未定|（还没定）|没有|待补|占位.*)$/.test(String(text || '').trim())
}

/** 当前有效的最近已定结论（按写入顺序取末尾若干条）。 */
export function factDecisions(b, limit = BRIEF_FACT_DECISIONS) {
  return (b?.decisions || []).filter(x => x && x.active !== false && !isPlaceholderBriefText(x.text)).slice(-limit)
}
export const ACTIVE_WINDOW_MS = 3 * 24 * 3600 * 1000
export function emptyBrief(at = Date.now()) {
  return { version: 0, goal: '', decisions: [], openQuestions: [], next: '', goalHistory: [], links: { sessions: [], files: [], tasks: [] }, updatedAt: at, updatedBy: '' }
}

export function ensureBrief(stream, at = Date.now()) {
  if (!stream || typeof stream !== 'object') return null
  if (!stream.brief || typeof stream.brief !== 'object') stream.brief = emptyBrief(at)
  const b = stream.brief
  if (!Number.isInteger(b.version) || b.version < 0) b.version = 0
  if (typeof b.goal !== 'string') b.goal = ''
  if (typeof b.next !== 'string') b.next = ''
  // 向后兼容：旧数据只有 stream.goal / stream.next 时读进 brief（单一真源）。
  if (!b.goal && typeof stream.goal === 'string' && stream.goal) b.goal = stream.goal
  if (!b.next && typeof stream.next === 'string' && stream.next) b.next = stream.next
  if (!Array.isArray(b.decisions)) b.decisions = []
  if (!Array.isArray(b.openQuestions)) b.openQuestions = []
  if (!Array.isArray(b.goalHistory)) b.goalHistory = []
  if (!b.links || typeof b.links !== 'object') b.links = { sessions: [], files: [], tasks: [] }
  if (!Array.isArray(b.links.sessions)) b.links.sessions = []
  if (!Array.isArray(b.links.files)) b.links.files = []
  if (!Array.isArray(b.links.tasks)) b.links.tasks = []
  if (typeof b.updatedAt !== 'number') b.updatedAt = at
  if (typeof b.updatedBy !== 'string') b.updatedBy = ''
  if (!Array.isArray(b.history)) b.history = []
  return b
}

/** 改动文件字段可能是 Markdown 链接、反引号相对路径，或顿号/分号分隔的混合清单；统一解析成去重路径。 */
export function parseChangedFiles(raw, options = {}) {
  const pluginDir = String(options.pluginDir || '/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/')
  let text = String(raw || '').replace(/\r\n?/g, '\n').trim()
  if (!text || text === '无' || text === '无。' || /^未修改/.test(text)) return []
  const found = []
  const extRe = /\.(?:mjs|js|ts|tsx|json|md|html|css|png|jpe?g|cjs|txt|ya?ml|sh)$/i
  const trimEdges = (v) => String(v || '').replace(/^[\s\x60*\-•《》「」\[\]<>()]+|[\s\x60*。.,，；;：:）)「」》<>\]]+$/g, '')
  let lastDir = pluginDir
  const pushAbs = (value) => {
    let x = trimEdges(value).replace(/\/+/g, '/').replace(/\/$/, '')
    if (!x.startsWith('/') || x.length > 300 || /[\s。；，]/.test(x)) return
    if (!found.includes(x)) found.push(x)
    lastDir = /\.[A-Za-z0-9]+$/.test(x) ? x.slice(0, x.lastIndexOf('/') + 1) : x + '/'
  }
  const pushRelative = (value, baseDir) => {
    let x = trimEdges(value)
    if (!x || /^https?:|^www\./.test(x)) return
    if (!extRe.test(x) && !x.endsWith('/')) return
    if (x.endsWith('/') && !x.includes('/')) return
    if (x.startsWith('/')) return
    let resolved
    if (/^plugins\/dsh-personal-agent\//.test(x)) resolved = '/data/ida/dsh-plugin/dsh-tools/' + x
    else if (/^dsh-personal-agent\//.test(x)) resolved = pluginDir + x.slice('dsh-personal-agent/'.length)
    else if (/^(lib|test|skills|src)\//.test(x)) resolved = pluginDir + x
    else resolved = (baseDir || pluginDir) + x
    resolved = resolved.replace(/\/+/g, '/').replace(/\/$/, '')
    if (!found.includes(resolved)) found.push(resolved)
  }
  let base = pluginDir
  const baseM = /[（(]均位于\s*(\/[^\s）)]+)/.exec(text)
  if (baseM) base = baseM[1].replace(/\/+/g, '/').replace(/\/+$/, '') + '/'
  lastDir = base
  const linkRe = /\[([^\]\n]*)\]\(\s*<?([^)\n>]+?)>?\s*\)/g
  text = text.replace(linkRe, (_, label, target) => { const t = trimEdges(target); if (t.startsWith('/')) pushAbs(t); return '、' })
  text = text.replace(/[（(][^（）()\n]{0,80}[）)]/g, '、')
  const absRe = /(?:^|[\s\x60（(、；;：:，,])(\/[^\s\x60、；;，,。\[\]<>（）()]*)/g
  for (const seg of text.split(/[\n、；;]+/)) {
    let part = seg.trim()
    const ci = Math.max(part.lastIndexOf('：'), part.lastIndexOf(':'))
    if (ci >= 0 && !/^[A-Za-z]:/.test(part) && !/^https?:/.test(part)) {
      const tail = part.slice(ci + 1).trim()
      if (tail && (tail.startsWith('/') || extRe.test(tail) || tail.includes('/'))) part = tail
    }
    part = part.replace(/\x60/g, '')
    const absHits = []
    let m
    absRe.lastIndex = 0
    while ((m = absRe.exec(part)) !== null) {
      const hit = m[1]
      if (/^\/(?:data|root|opt|usr|tmp|etc|var|home|srv|mnt)\//.test(hit) || extRe.test(hit) || /^\/[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)+$/.test(hit)) absHits.push(hit)
    }
    for (const hit of absHits) pushAbs(hit)
    let rest = part
    for (const hit of absHits) rest = rest.split(hit).join(' ')
    for (const token of rest.split(/[\s，,]+/).filter(Boolean)) {
      const z = trimEdges(token)
      if (!z || z === '未修改生产代码' || z === '未修改') continue
      pushRelative(z, lastDir)
    }
  }
  const uniq = [...new Set(found)]
  return uniq.filter(p => !uniq.some(q => q !== p && q.startsWith(p + '/'))).slice(0, 24)
}

/** 项目关联的任务、会话、文件自动汇总进 links，不用手填；包含全部归属任务，按最近活动排序。 */
export function briefLinksOf(state, stream) {
  const tasks = (state?.tasks || []).filter(t => t && t.streamId === stream.id && t.owner !== 'human')
  const stamp = (t) => Math.max(Number(t.updatedAt || 0), Number(t.finishedAt || 0), Number(t.acceptedAt || 0), Number(t.createdAt || 0), ...(Array.isArray(t.events) ? t.events.map(e => Number(e && e.at) || 0) : []))
  const sorted = tasks.slice().sort((a, b) => stamp(b) - stamp(a))
  const sessions = Array.from(new Set(tasks.map(t => t.sessionId).filter(Boolean))).slice(-30)
  const files = []
  for (const t of sorted) {
    const parsed = parseReportLines(t.report || '')
    const raw = String(parsed.files && parsed.files !== '无' ? parsed.files : (t.review?.files || '')).trim()
    for (const f of parseChangedFiles(raw)) { if (!files.includes(f)) files.push(f.slice(0, 260)) }
  }
  return { sessions, files: files.slice(0, 60), tasks: sorted.slice(0, 80).map(t => ({ id: t.id, title: t.title, state: t.state, accepted: !!t.acceptedAt, at: Number(t.acceptedAt || t.updatedAt || t.createdAt || 0) })) }
}

function syncBriefLinks(state, b, stream) {
  if (!state || !stream) return
  const auto = briefLinksOf(state, stream)
  // links 只是自动汇总的索引：每次从归属任务重建，避免旧实现把整行 Markdown 或带说明的文字当文件名留下。
  b.links.sessions = auto.sessions
  b.links.files = auto.files
  b.links.tasks = auto.tasks
  b.links.updatedAt = Date.now()
}

/** 自动沉淀进底稿的条目（结论+改动文件摘要）；压缩预算时只淘汰这类，不淘汰手写决定和已采纳建议。 */
function isAutoSedimentItem(x) {
  if (!x || x.pinned === true) return false
  const key = String(x.key || '')
  return x.kind === 'accept' || x.kind === 'file' || x.kind === 'accept-group' || /^(?:accept|accept-group|file|files):/.test(key) || (Array.isArray(x.taskIds) && x.taskIds.length > 0)
}

/** 项目活跃度只由任务活跃度算出，不落库、不设完结态：有进行中/待验收任务或最近活跃任务=活跃，否则休眠；新任务挂上自动醒来。 */
export function briefActivityOf(state, stream, now = Date.now()) {
  const tasks = (state?.tasks || []).filter(t => t && t.streamId === stream.id && t.owner !== 'human')
  const doing = tasks.filter(t => t.state === 'doing').length
  const latestAt = tasks.reduce((max, t) => Math.max(max, Number(t.acceptedAt || t.finishedAt || t.updatedAt || t.createdAt || 0), ...(t.events || []).map(e => Number(e.at) || 0)), 0)
  const briefAt = Number(stream?.brief?.updatedAt || stream?.updatedAt || 0)
  const lastActiveAt = Math.max(latestAt, briefAt)
  const active = doing > 0 || (lastActiveAt > 0 && now - lastActiveAt <= ACTIVE_WINDOW_MS)
  return { status: active ? 'active' : 'dormant', active, doing, tasks: tasks.length, lastActiveAt }
}

function briefItem(x, at, by, fallbackSource) {
  if (typeof x === 'string') return { id: '', text: x.trim(), active: true, source: fallbackSource || '', at, by }
  const item = { id: String(x.id || x.key || ''), text: String(x.text === undefined || x.text === null ? '' : x.text).trim(), active: x.active !== false, source: String(x.source || fallbackSource || ''), at: Number(x.at) || at, by: String(x.by || by || ''), key: String(x.key || ''), kind: String(x.kind || '') }
  if (x.why) item.why = String(x.why)
  if (x.taskId) item.taskId = String(x.taskId)
  if (x.deliveryKey) item.deliveryKey = String(x.deliveryKey)
  if (Array.isArray(x.taskIds)) item.taskIds = x.taskIds.map(String)
  if (Array.isArray(x.files)) item.files = x.files.map(String)
  if (x.pinned === true) item.pinned = true
  return item
}

/** 整理压缩：去掉停用项、按归一化文字去重（保留较新的一条）。 */
export function compactBrief(b) {
  const clean = (list, limit) => {
    const seen = new Map()
    for (const x of list) {
      if (x.active === false || !x.text) continue
      const k = x.text.replace(/\s+/g, ' ').trim().toLowerCase()
      if (!k) continue
      const prev = seen.get(k)
      if (!prev) seen.set(k, x)
      else if (Number(x.at || 0) >= Number(prev.at || 0)) seen.set(k, x)
    }
    return Array.from(seen.values()).slice(-limit)
  }
  b.decisions = clean(b.decisions || [], BRIEF_LIMITS.decisions).filter(x => !isPlaceholderBriefText(x.text))
  b.openQuestions = []
  return b
}

export function briefChars(b) {
  if (!b) return 0
  return String(b.goal || '').length + (b.decisions || []).reduce((n, x) => n + String(x.text || '').length, 0)
}

/** 合并一次底稿补丁（替换式写入：同 id/key/文字即替换旧结论，不保留演进）；成功后 version +1，旧版本只留在 briefHistory 审计。 */
export function applyBriefPatch(state, stream, patch = {}, options = {}) {
  const b = ensureBrief(stream)
  const at = Number(options.at) || Date.now()
  const by = String(options.updatedBy || 'secretary')
  const fallbackSource = String(options.source || '')
  const text = (value, limit, label) => {
    const v = String(value === undefined || value === null ? '' : value).trim()
    if (v.length > limit) throw Object.assign(new Error(label + ' 最多 ' + limit + ' 字'), { status: 400 })
    return v
  }
  const list = (value, limit, label, textLimit) => {
    if (value === undefined) return undefined
    if (!Array.isArray(value)) throw Object.assign(new Error(label + ' 必须是数组'), { status: 400 })
    if (value.length > limit && !options.autoCompact) throw Object.assign(new Error(label + ' 最多 ' + limit + ' 条（请先整理压缩）'), { status: 400 })
    return value.map(x => {
      const item = briefItem(x, at, by, fallbackSource)
      // 验收自动沉淀（结论+改动文件摘要）可按预算写到 520 字；手写决定/待定问题仍是 120 字。
      const limit = item.kind === 'accept' || item.kind === 'accept-group' || item.kind === 'file' ? Math.max(textLimit, BRIEF_LIMITS.autoItem) : textLimit
      item.text = text(item.text, limit, label)
      return item
    }).filter(x => !isPlaceholderBriefText(x.text))
  }
  const goal = patch.goal === undefined ? undefined : text(patch.goal, BRIEF_LIMITS.goal, '目标')
  const decisions = list(patch.decisions, BRIEF_LIMITS.decisions, '已定决定', BRIEF_LIMITS.item)
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase()
  const merge = (current, incoming, prefix, limit, replaceAll) => {
    if (!incoming) return
    if (replaceAll) current.length = 0
    for (const item of incoming) {
      let idx = item.id ? current.findIndex(x => x.id === item.id) : -1
      if (idx < 0 && item.key) idx = current.findIndex(x => (x.key || '') === item.key)
      if (idx < 0 && !item.id && !item.key) idx = current.findIndex(x => norm(x.text) === norm(item.text))
      if (item.active === false) { if (idx >= 0) current.splice(idx, 1); continue }
      if (idx >= 0) { const old = current[idx]; current[idx] = { ...old, ...item, id: old.id || item.id || prefix + '-' + at + '-' + idx, key: item.key || old.key || '' } }
      else current.push({ ...item, id: item.id || (item.key ? prefix + '-k-' + item.key : '') || prefix + '-' + at + '-' + current.length, key: item.key || '' })
    }
    // 硬上限：先自动整理压缩（去重去停用）；仍超限则拒绝并提示拆分或手动整理。
    if (current.length > limit) {
      const deduped = new Map()
      for (const x of current) { const k = norm(x.text) || ('id:' + (x.id || x.key || '')); if (!deduped.has(k)) deduped.set(k, x); else if (Number(x.at || 0) >= Number(deduped.get(k).at || 0)) deduped.set(k, x) }
      const kept = Array.from(deduped.values())
      current.length = 0
      for (const item of kept) current.push(item)
    }
    if (current.length > limit && options.autoCompact && prefix === 'd') {
      // 自动压缩先淘汰旧的验收沉淀，手工决定、已采纳建议和本次新写入的条目保留。
      const fresh = new Set(incoming.map(x => x.key || x.id || x.text))
      while (current.length > limit) {
        const victim = current.findIndex(x => isAutoSedimentItem(x) && !fresh.has(x.key || x.id || x.text))
        if (victim < 0) break
        current.splice(victim, 1)
      }
    }
    if (current.length > limit) {
      if (options.autoCompact) current.splice(0, current.length - limit)
      else throw Object.assign(new Error((prefix === 'd' ? '已定决定' : '待定问题') + ' 超过上限 ' + limit + ' 条：请先整理压缩（删去过时条目或归并），仍装不下就把项目拆开'), { status: 400 })
    }
  }
  const budgetVictim = (b, freshKeys) => {
    for (let i = 0; i < b.decisions.length; i++) {
      const x = b.decisions[i]
      if (isAutoSedimentItem(x) && !freshKeys.has(x.key || x.id || x.text)) return { list: b.decisions, index: i }
    }
    return null
  }
  if (options.archive !== false) {
    if (!Array.isArray(b.history)) b.history = []
    b.history.push({ version: b.version, at: b.updatedAt, by: b.updatedBy, goal: b.goal, next: b.next, decisions: JSON.parse(JSON.stringify(b.decisions || [])), openQuestions: JSON.parse(JSON.stringify(b.openQuestions || [])) })
    b.history = b.history.slice(-BRIEF_LIMITS.archiveVersions)
  }
  const previousGoal = b.goal
  if (goal !== undefined && goal !== previousGoal && previousGoal) b.goalHistory.push({ text: previousGoal, at, by })
  if (goal !== undefined) b.goal = goal
  const replaceAll = patch.replace === true || patch.mode === 'replace'
  merge(b.decisions, decisions, 'd', BRIEF_LIMITS.decisions, replaceAll)
  if (Array.isArray(patch.links?.sessions)) b.links.sessions = patch.links.sessions.map(String).slice(0, 20)
  if (Array.isArray(patch.links?.files)) b.links.files = patch.links.files.map(String).slice(0, 20)
  compactBrief(b)
  if (state) syncBriefLinks(state, b, stream)
  if (briefChars(b) > BRIEF_LIMITS.totalChars) {
    if (options.autoCompact) {
      const freshKeys = new Set((decisions || []).map(x => x.key || x.id || x.text))
      let victim = budgetVictim(b, freshKeys)
      while (briefChars(b) > BRIEF_LIMITS.totalChars && victim) {
        victim.list.splice(victim.index, 1)
        victim = budgetVictim(b, freshKeys)
      }
      while (briefChars(b) > BRIEF_LIMITS.totalChars && b.decisions.length) b.decisions.shift()
    }
    if (briefChars(b) > BRIEF_LIMITS.totalChars) throw Object.assign(new Error('项目底稿超过字数预算（' + BRIEF_LIMITS.totalChars + ' 字）：请整理压缩，仍装不下就拆分成多个项目'), { status: 400 })
  }
  b.goalHistory = b.goalHistory.slice(-20)
  b.version += 1
  b.updatedAt = at
  b.updatedBy = by
  if (state) state.briefInjected = state.briefInjected || {}
  return b
}

/** 纯事实快照渲染成发给秘书会话的一条普通 user 消息：目标 + 最近已定结论 + 相关链接。 */
export function renderBrief(stream) {
  const b = ensureBrief(stream)
  const lines = ['【项目底稿】主线：' + String(stream.title || '') + '（版本 ' + b.version + '）',
    '当前目标：' + (b.goal || '（还没定）'),
    '最近已定结论：' + (factDecisions(b).map(x => x.text).join('；') || '无')]
  if (b.links.files.length) lines.push('相关位置：' + b.links.files.slice(-4).join('、'))
  return lines.join('\n').slice(0, 1600)
}

/** 活跃项目小目录：每个项目一行（标题、目标、最近在干嘛），供秘书派活前判断归属；休眠项目不进目录。 */
export function renderProjectCatalog(state, now = Date.now(), limit = 8) {
  const list = (state?.streams || []).map(st => ({ st, b: ensureBrief(st), act: briefActivityOf(state, st, now) })).filter(x => x.act.active)
  if (!list.length) return ''
  const lines = list.sort((a, b) => b.act.lastActiveAt - a.act.lastActiveAt).slice(0, limit).map(({ st, b, act }) => {
    const ts = (state.tasks || []).filter(t => t && t.streamId === st.id && t.owner !== 'human').sort((a, b2) => Number(b2.updatedAt || b2.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0))
    const nowDoing = ts.find(t => t.state === 'doing')
    const recent = ts[0]
    const doing = nowDoing ? nowDoing.title : recent ? '最近：' + recent.title : '还没派过任务'
    return '- [' + st.id + '] ' + st.title + '：' + (b.goal || '（目标未定）') + '｜' + doing
  })
  return ['【活跃项目小目录】（派活时判断任务挂哪个项目；都不是就新建项目或作为一次性任务不挂。不要为琐碎小事建项目）', ...lines].join('\n').slice(0, 1200)
}

/** 底稿更新只发变化的部分，避免每轮重发整份底稿打断缓存前缀。 */
export function renderBriefDiff(stream, previous) {
  const b = ensureBrief(stream)
  const changes = []
  if (previous && b.goal !== previous.goal) changes.push('目标改为：' + (b.goal || '（空）'))
  const diffItems = (current, before, label) => {
    if (!Array.isArray(before)) return
    const oldBy = new Map(before.map(x => [typeof x === 'string' ? x : String(x.id || x.text || ''), typeof x === 'string' ? x : String(x.text || '')]))
    const added = current.filter(x => x.active !== false && !isPlaceholderBriefText(x.text) && !oldBy.has(x.id || x.text))
    const changed = current.filter(x => x.active !== false && !isPlaceholderBriefText(x.text) && oldBy.has(x.id || x.text) && oldBy.get(x.id || x.text) !== x.text)
    if (added.length) changes.push(label + '：' + added.map(x => x.text).join('；'))
    if (changed.length) changes.push(label.replace('新增', '更新') + '：' + changed.map(x => x.text).join('；'))
  }
  diffItems(b.decisions, previous?.decisions, '新增决定')
  return changes.length ? ['【底稿更新】' + String(stream.title || '') + '（版本 ' + b.version + '）', ...changes].join('\n').slice(0, 1200) : ''
}

/** 12/26 备份里的旧底稿（v5，已去掉后来出现的「无。」空问题），一次性恢复到 life-partner；幂等，仅在 life-partner 还没有任何底稿内容时补上。 */
export const LEGACY_BACKUP_BRIEF = {
  goal: '把人生搭子做成安静的推进助手：优先做任务复核和验收，记事放第二位，不主动弹窗打扰',
  next: 'Worker 正在落实不主动弹窗；后续复核与验收流程按最高优先级对待，8081 验证后再核对 8080 生效',
  decisions: [
    { id: 'quiet-notebook', key: 'quiet-notebook', text: '方向：人生搭子先做成安静的记事和推进助手，不主动弹窗', active: true, source: '恢复自 2026-12-26 备份旧底稿', at: 1798099424780, by: 'worker-review' },
    { id: 'no-popup', key: 'no-popup', text: '通知默认只放应用内/通知记录，不主动弹窗；保留任务状态屏上的待办与卡点', active: true, source: '恢复自 2026-12-26 备份旧底稿', at: 1798099424780, by: 'worker-review' },
    { id: 'review-first', key: 'review-first', text: '优先级：任务复核和验收第一，记事第二', active: true, source: '恢复自 2026-12-26 备份旧底稿', at: 1798099424780, by: 'worker-review' },
    { id: 'discuss-first', key: 'discuss-first', text: '工作约定：以后先讨论再动手，确认方案后才执行', active: true, source: '恢复自 2026-12-26 备份旧底稿', at: 1798099424780, by: 'worker-review' }
  ],
  goalHistory: [{ text: '把人生搭子做成安静的记事和推进助手：记底稿、记待办、盯任务推进，不主动弹窗打扰', at: 1798093252626, by: 'secretary' }]
}

export function restoreLifePartnerBrief(state) {
  if (!state || !Array.isArray(state.streams)) return false
  const st = state.streams.find(x => x && (x.id === 's1797849038235545' || x.title === 'life-partner'))
  if (!st || !st.brief || typeof st.brief !== 'object') return false
  const b = st.brief
  if (b.restoredFromBackup) return false
  if (Number(b.version) > 0 && (b.goal || (b.decisions && b.decisions.length) || (b.openQuestions && b.openQuestions.length))) return false
  const at = 1798099424780
  b.goal = LEGACY_BACKUP_BRIEF.goal
  b.next = LEGACY_BACKUP_BRIEF.next
  b.decisions = JSON.parse(JSON.stringify(LEGACY_BACKUP_BRIEF.decisions))
  b.openQuestions = []
  b.goalHistory = JSON.parse(JSON.stringify(LEGACY_BACKUP_BRIEF.goalHistory))
  if (!b.links || typeof b.links !== 'object') b.links = { sessions: [], files: [], tasks: [] }
  if (!Array.isArray(b.links.sessions)) b.links.sessions = []
  if (!Array.isArray(b.links.files)) b.links.files = []
  if (!Array.isArray(b.links.tasks)) b.links.tasks = []
  b.history = Array.isArray(b.history) ? b.history : []
  b.version = (Number(b.version) || 0) + 1
  b.updatedAt = at
  b.updatedBy = 'restore-20261226-backup'
  b.restoredFromBackup = 'personal-agent-20261226-1350-pre-audit/state.json (secretary-test v5)'
  return true
}

export function ensureState(state) {
  if (!state || typeof state !== 'object') return createSeed()
  if (!state.gateSettings) state.gateSettings = { quietStart: 22, quietEnd: 8, cooldownMin: 5, dailyLimit: 12 }
  if (!Array.isArray(state.gate)) state.gate = []
  if (!Array.isArray(state.decisions)) state.decisions = []
  if (!Array.isArray(state.tasks)) state.tasks = []
  if (!Array.isArray(state.approvals)) state.approvals = []
  if (!Array.isArray(state.chat)) state.chat = []
  if (!Array.isArray(state.handled)) state.handled = []
  if (state.gateRecordSeq === undefined) state.gateRecordSeq = 0
  if (state.nowDelivered === undefined) state.nowDelivered = 0
  if (state.deliveredToday === undefined) state.deliveredToday = 0
  if (state.lastNowAt === undefined) state.lastNowAt = 0
  if (!Array.isArray(state.streams)) state.streams = []
  if (!state.briefInjected || typeof state.briefInjected !== 'object') state.briefInjected = {}
  if (!state.modelSettings || typeof state.modelSettings !== 'object') state.modelSettings = {}
  if (!state.modelSettings.buddyPreset) state.modelSettings.buddyPreset = 'buddy'
  if (!state.modelSettings.consultPreset) state.modelSettings.consultPreset = 'consult'
  if (!state.workerModelSettings || typeof state.workerModelSettings !== 'object' || Array.isArray(state.workerModelSettings)) state.workerModelSettings = {}
  for (const st of state.streams) {
    ensureBrief(st)
    // 主线 goal/next 已并入 brief（单一真源）；删掉旧字段，避免两套并存。
    if (st.goal !== undefined) delete st.goal
    if (st.next !== undefined) delete st.next
  }
  restoreLifePartnerBrief(state)
  if (!state.focus || typeof state.focus !== 'object') state.focus = { date: '', items: [] }
  if (!Array.isArray(state.focus.items)) state.focus.items = []
  if (typeof state.focus.date !== 'string') state.focus.date = ''
  if (state.activeTab === undefined) state.activeTab = 'chat'
  if (!Array.isArray(state.notes)) state.notes = []
  if (!state.qa || typeof state.qa !== 'object') state.qa = { reports: [], signals: [], lastCheckedAt: 0, lastError: '' }
  if (!Array.isArray(state.qa.reports)) state.qa.reports = []
  if (!Array.isArray(state.qa.signals)) state.qa.signals = []
  if (!Array.isArray(state.qa.handbook)) state.qa.handbook = []
  if (typeof state.qa.lastCheckedAt !== 'number') state.qa.lastCheckedAt = 0
  if (typeof state.qa.lastError !== 'string') state.qa.lastError = ''
  for (const t of state.tasks) ensureTaskShape(t)
  if (!Array.isArray(state.learningLog)) state.learningLog = []
  if (!Array.isArray(state.suggestions)) state.suggestions = []
  if (!Array.isArray(state.consultations)) state.consultations = []
  if (!Array.isArray(state.reviewRejections)) state.reviewRejections = []
  for (const c of state.consultations) {
    if (typeof c.specialty !== 'string') c.specialty = 'psychology'
    if (typeof c.topic !== 'string') c.topic = ''
    if (c.status !== 'active' && c.status !== 'ended') c.status = c.endedAt ? 'ended' : 'active'
    if (!Array.isArray(c.visits)) c.visits = []
    if (!Array.isArray(c.minutes)) c.minutes = []
    if (c.endedAt === undefined) c.endedAt = null
    if (c.notifiedAt === undefined) c.notifiedAt = null
  }
  return state
}

/** Consultation specialties with an available professional skill. Add a row to enable a new direction. */
export const CONSULT_SPECIALTIES = [
  { id: 'psychology', label: '心理咨询', skill: 'deep-psychology-hsp' }
]

export function consultSpecialty(id) {
  const key = String(id || '').trim()
  return CONSULT_SPECIALTIES.find(x => x.id === key || x.label === key) || null
}

export function activeConsultations(state) {
  return (state.consultations || []).filter(c => c.status === 'active')
}

export function findConsultationBySession(state, sessionId) {
  if (!sessionId) return null
  return (state.consultations || []).find(c => c.sessionId === sessionId) || null
}

export function createConsultationRecord(state, { specialty, topic, sessionId, at = Date.now() }) {
  const sp = consultSpecialty(specialty) || CONSULT_SPECIALTIES[0]
  const record = {
    id: 'c' + at + Math.floor(Math.random() * 1000),
    specialty: sp.id,
    topic: String(topic || '').trim().slice(0, 80) || sp.label,
    status: 'active',
    sessionId: String(sessionId || ''),
    createdAt: at,
    startedAt: at,
    endedAt: null,
    visits: [{ startedAt: at, endedAt: null }],
    minutes: [],
    notifiedAt: null
  }
  if (!Array.isArray(state.consultations)) state.consultations = []
  state.consultations.push(record)
  return record
}

export function reopenConsultationRecord(record, at = Date.now()) {
  if (!record) return null
  record.status = 'active'
  record.endedAt = null
  if (!Array.isArray(record.visits)) record.visits = []
  record.visits.push({ startedAt: at, endedAt: null })
  return record
}

export function endConsultationRecord(state, id, { at = Date.now(), text = '' } = {}) {
  const record = (state.consultations || []).find(c => c.id === id)
  if (!record) return { record: null, alreadyEnded: false }
  if (record.status === 'ended') return { record, alreadyEnded: true }
  record.status = 'ended'
  record.endedAt = at
  if (!Array.isArray(record.visits)) record.visits = []
  const open = [...record.visits].reverse().find(v => v && v.endedAt == null)
  if (open) open.endedAt = at
  else record.visits.push({ startedAt: record.startedAt || record.createdAt || at, endedAt: at })
  if (!Array.isArray(record.minutes)) record.minutes = []
  record.minutes.push({ at, text: String(text || '').trim().slice(0, 600) })
  return { record, alreadyEnded: false }
}

export function nowMinutes(state) { const d = nowDate(state); return d.getHours() * 60 + d.getMinutes() }

export function inQuiet(state) {
  const g = state.gateSettings
  const cur = nowMinutes(state)
  const s = g.quietStart * 60
  const e = g.quietEnd * 60
  if (s === e) return false
  if (s < e) return cur >= s && cur < e
  return cur >= s || cur < e
}

/** Roll the daily notification budget at local midnight. */
export function rollDay(state) {
  const today = dayKeyOf(nowDate(state))
  if (state.budgetDay !== today) { state.budgetDay = today; state.nowDelivered = 0; state.deliveredToday = 0 }
}

export function gateState(state) {
  rollDay(state)
  const quiet = inQuiet(state)
  const over = state.nowDelivered >= state.gateSettings.dailyLimit
  return { quiet, overDaily: over, held: quiet || over }
}

export function minutesSinceLastNow(state) {
  if (!state.lastNowAt) return 99999
  return Math.floor((nowDate(state).getTime() - state.lastNowAt) / 60000)
}

export function isExpired(state, approval) {
  if (approval.state !== 'pending') return false
  if (!approval.expiresAt) return false
  const ts = Date.parse(approval.expiresAt)
  if (!Number.isFinite(ts)) return false
  return nowDate(state).getTime() >= ts
}

export function pendingDecisions(state) { return state.decisions.filter(d => d.status === 'open' || d.status === 'parked') }
export function memoryAsks(state) { return state.decisions.filter(d => d.status === 'gate') }
export function pendingApprovals(state) { return state.approvals.filter(a => a.state === 'pending' && !isExpired(state, a)) }
export function expiredApprovals(state) { return state.approvals.filter(a => a.state === 'pending' && isExpired(state, a)) }
export function runningTasks(state) { return state.tasks.filter(t => t.state === 'doing' && t.flag === 'run') }
export function verifyingTasks(state) { return state.tasks.filter(t => t.state === 'doing' && t.flag === 'done') }
export function recOption(d) { return d.options.find(o => o.value === d.recommend) || d.options[0] }

export function fmtTime(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) }

export function addLedger(state, entry) {
  state.gateRecordSeq += 1
  const id = entry.id || ('g' + Date.now() + '_' + state.gateRecordSeq)
  const base = {
    id, time: entry.time || ('今天 ' + fmtTime(nowDate(state))), at: nowDate(state).getTime(), title: entry.title, source: entry.source || '',
    tier: entry.tier || 'inapp', category: entry.category || 'other',
    status: entry.status || 'delivered', statusLabel: entry.statusLabel || '',
    reason: entry.reason || '', evidence: entry.evidence || '', ref: entry.ref || '', defer: entry.defer || '', key: entry.key || '', presentationTier: entry.presentationTier || ''
  }
  state.gate.unshift(base)
  if (entry.tier === 'now' && (entry.status || 'delivered') === 'delivered' && !entry.noCount) {
    rollDay(state)
    if (state.nowDelivered < state.gateSettings.dailyLimit) {
      state.nowDelivered += 1
      state.deliveredToday += 1
      state.lastNowAt = nowDate(state).getTime()
      state.lastNotifiedText = '刚刚「' + entry.title + '」'
    }
  }
  return base
}

export function addLedgerIfAbsent(state, entry) {
  if (entry.key && state.gate.some(g => g.key === entry.key)) return null
  return addLedger(state, entry)
}

export function addActionLedger(state, entry) {
  return addLedgerIfAbsent(state, { ...entry, noCount: true, tier: entry.tier || 'inapp', presentationTier: entry.presentationTier || 'silent' })
}

export function parkDecision(state, id) {
  const d = state.decisions.find(x => x.id === id)
  if (!d || d.status === 'gate') return
  d.status = 'parked'
  if (d.taskId) {
    const t = state.tasks.find(x => x.id === d.taskId)
    if (t) { t.state = 'shelved'; t.flag = 'wait'; t.flagText = '已搁置'; t.sub = '先搁置，等你决定'; t.detail = '这件事先搁置，等你决定后再继续；不影响其他任务。' }
  }
}

export function resolveDecision(state, id, value) {
  const d = state.decisions.find(x => x.id === id)
  if (!d || d.memAnswered) return null
  d.memAnswered = true
  d.status = 'resolved'
  let label = value
  if (d.options) d.options.forEach(o => { if (o.value === value) label = o.label })
  d.answer = label
  if (d.taskId) {
    const t = state.tasks.find(x => x.id === d.taskId)
    if (t) { t.state = 'doing'; t.flag = 'run'; t.flagText = '进行中'; t.sub = '已按你选的继续'; t.detail = t.detail || ('已按你的选择继续：' + label + '。') }
  }
  if (d.options) {
    const cat = d.scope || d.category || '其他'
    addActionLedger(state, { key: 'choice:' + d.id, title: '你在「' + cat + '」上选了「' + label + '」', source: '你的回答', reason: '已按你选的办；长期记忆由 OpenViking 负责，本插件不在本地另存。', evidence: '依据：你的回答“' + label + '”' })
  }
  return { label }
}

/** 同一次交付的关联字段：优先取 task.deliveryId / deliveryKey / acceptGroup / groupId；旧数据没有字段时各自成组。 */
export function deliveryKeyOf(task) {
  if (!task || typeof task !== 'object') return ''
  const raw = task.deliveryId || task.deliveryKey || task.deliveryGroup || task.acceptGroup || task.groupId || task.batchId || ''
  const value = String(raw || '').trim()
  return value || ('task:' + String(task.id || ''))
}

function taskEvents(task) { return Array.isArray(task && task.events) ? task.events : [] }
export function isTaskAccepted(task) {
  if (!task || task.owner === 'human' || task.state !== 'done') return false
  if (Number(task.acceptedAt) > 0) return true
  return taskEvents(task).some(e => e && e.type === 'verified')
}
/** 旧流程验收过的任务没有 acceptedAt，只有 verified 事件：视为已生效，避免升级后把历史完成项都显示成待生效。 */
export function isTaskEffective(task) {
  if (!isTaskAccepted(task)) return false
  if (Number(task.effectiveAt) > 0) return true
  return !(Number(task.acceptedAt) > 0)
}
/** 任务当前卡在哪一步：验收 / 生效 / 已生效；兼容旧数据。 */
export function taskLifecycle(task) {
  if (!task || task.owner === 'human') return { stage: '', label: task && task.flagText || '', stuckAt: '', note: '' }
  if (task.state === 'doing' && task.flag === 'done') return { stage: 'verify', label: '待验收', stuckAt: '验收', note: '当前卡在验收：等你看 Worker 的产出。' }
  if (isTaskAccepted(task)) {
    if (isTaskEffective(task)) return { stage: 'effective', label: '已生效', stuckAt: '', note: '已生效：生产已加载新代码。' }
    const method = task.effectiveMethod || ''
    return { stage: 'awaiting-effect', label: '已验收 · 待生效', stuckAt: '生效', note: '已验收，当前卡在生效：等人生搭子核对生产 8080 是否加载新代码。' + (method ? '（生效方式：' + method + '）' : '') }
  }
  return { stage: '', label: task.flagText || '', stuckAt: '', note: '' }
}
/** 同一次交付的关联任务（只含 AI 任务，避免把派给用户的任务拉进验收）。 */
export function deliveryTasksOf(state, taskOrId) {
  const self = typeof taskOrId === 'string' ? (state.tasks || []).find(t => t.id === taskOrId) : taskOrId
  if (!self) return []
  const key = deliveryKeyOf(self)
  if (String(key).startsWith('task:')) return [self]
  return (state.tasks || []).filter(t => t && t.owner !== 'human' && deliveryKeyOf(t) === key)
}
export function awaitingAcceptance(task) { return !!(task && task.owner !== 'human' && task.state === 'doing' && task.flag === 'done') }
/** Worker 已交回、等待秘书本人看证据判断（通知已发或待发），不算「等你验收」。 */
export function pendingSecretaryReview(task) {
  const s = String(task && task.review && task.review.state || '')
  return !!(task && task.owner !== 'human' && task.state === 'doing' && (s === 'pending' || s === 'notified' || s === 'running'))
}
/** 同交付等待合并复核的 follower：lead 的复核结论就是它的验收依据，可随 lead 一起验收。 */
export function batchedSecretaryReview(task) {
  return !!(task && task.owner !== 'human' && task.state === 'doing' && String(task.review && task.review.state || '') === 'batched')
}
/** 当前可以被验收的任务：待用户验收的、等秘书复核判断的，或随同交付 lead 等合并复核的。 */
export function acceptReady(task) { return awaitingAcceptance(task) || pendingSecretaryReview(task) || batchedSecretaryReview(task) }

export function acceptTask(state, t, options = {}) {
  const by = options.by === 'secretary' ? 'secretary' : 'user'
  const wasDone = t.state === 'done'
  const wasAccepted = isTaskAccepted(t)
  t.state = 'done'; t.flag = 'done'; t.flagText = '已验收'; t.sub = '已验收，待生效核对'
  if (!t.detail || /^已验收/.test(String(t.detail))) t.detail = t.detail || '已验收通过，待核对生产是否生效。'
  if (Array.isArray(t.steps) && t.steps.length) { t.currentStep = t.steps.length; t.stepUpdatedAt = Date.now() }
  if (!wasDone || !t.acceptedAt) t.acceptedAt = Number(options.at) || nowDate(state).getTime()
  t.acceptedBy = by
  addTaskEvent(state, t.id, 'verified', { at: t.acceptedAt, key: 'verified', by, ...(options.basis ? { basis: options.basis } : {}), ...(options.confidence ? { confidence: options.confidence } : {}), ...(options.risk ? { risk: options.risk } : {}), ...(options.why ? { why: options.why } : {}) })
  if (by === 'secretary') {
    t.review = { ...(t.review || {}), state: 'accepted', ...(options.basis ? { id: options.basis } : {}) }
    const note = String(t.review?.verdict?.summary || t.review?.summary || options.comment || options.why || '').replace(/\s+/g, ' ').trim().slice(0, 300)
    if (note) t.acceptNote = note
  }
  addActionLedger(state, { key: 'accept:' + t.id, title: by === 'secretary' ? '秘书复核后收尾了「' + t.title + '」' : '你验收通过了「' + t.title + '」', source: by === 'secretary' ? '秘书复核' : '你的验收', reason: by === 'secretary' ? (String(options.why || '') + '；判定依据：' + String(options.basis || '复核记录')).slice(0, 400) : '你点了验收，任务进入已验收；刷新也不会重复执行。是否已在生产生效，由人生搭子核对后再标记。', evidence: by === 'secretary' ? '依据：复核 ' + String(options.basis || '') + '（置信度 ' + String(options.confidence || '') + '、风险 ' + String(options.risk || '') + '）' : '依据：任务 ' + t.id })
  // 每次验收都尝试沉淀：同交付（deliveryId）已验收的任务合成一条结论+改动文件摘要写进底稿，避免一条交付占多条；历史漏收的重复验收或迁移时补上。
  if (options.deferSediment) return
  try {
    sedimentAcceptedDelivery(state, t, { at: t.acceptedAt, by })
    delete t.briefSedimentError
  } catch (error) {
    t.briefSedimentError = String(error?.message || error).slice(0, 200)
  }
}

/** 保存 Worker 汇报：默认放宽到 12000 字；超长时保留开头和结尾（固定四行在结尾），避免四行结论被截掉。 */
export function keepReportTail(text, limit = 12000) {
  const s = String(text || '')
  if (s.length <= limit) return s
  const head = Math.floor(limit * 0.45)
  const tail = limit - head - 4
  return s.slice(0, head) + '\n…\n' + s.slice(-tail)
}

/** Worker 汇报解析：固定四行（结论/新决定/新问题/改动文件）不变；其后的「原要求核对」「本次要求内改动」「顺手发现并修的问题」单独读出，供复核、验收与沉淀分开使用。 */
export function parseReportLines(text) {
  const out = { conclusion: '', newDecisions: [], newQuestions: [], files: '', requirementChecks: [], inScopeChanges: '', incidentalFixes: '' }
  const labels = { '结论': 'conclusion', '新决定': 'newDecisions', '新问题': 'newQuestions', '改动文件': 'files' }
  let section = ''
  const cleanItem = (v) => String(v || '').replace(/^\s*(?:[-*•]|\d+[.、)]|[（(]\d+[)）])\s*/, '').replace(/\*\*/g, '').trim()
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/\r$/, '')
    const m = line.match(/^\s*(?:[-*]?\s*)?(结论|新决定|新问题|改动文件)\s*[:：]\s*(.*)$/)
    if (m) {
      section = ''
      const value = m[2].trim()
      const key = labels[m[1]]
      if (key === 'newDecisions' || key === 'newQuestions') { if (value && value !== '无' && value !== '无。') out[key] = value.split(/[；;]/).map(x => x.trim()).filter(x => x && x !== '无' && x !== '无。').slice(0, 5) }
      else out[key] = value
      continue
    }
    const h = line.replace(/\*\*/g, '').match(/^\s*(?:#{1,4}\s*)?(?:[-*]\s*)?(原要求核对|本次要求内改动|顺手发现并修的问题)(?:\s*[（(][^）)]*[）)])?\s*[:：]\s*(.*)$/)
    if (h) {
      const rest = cleanItem(h[2])
      section = h[1] === '原要求核对' ? 'checks' : (h[1] === '本次要求内改动' ? 'inScope' : 'incidental')
      if (rest && !/^(无|无。|暂无|暂无。)$/.test(rest)) {
        if (section === 'checks') out.requirementChecks.push(rest.slice(0, 300))
        else if (section === 'inScope') out.inScopeChanges = rest.slice(0, 500)
        else out.incidentalFixes = rest.slice(0, 500)
      }
      continue
    }
    if (!section) continue
    const item = cleanItem(line)
    if (!item) continue
    if (section === 'checks') { if (out.requirementChecks.length < 20 && !out.requirementChecks.includes(item.slice(0, 300))) out.requirementChecks.push(item.slice(0, 300)); continue }
    if (section === 'inScope') out.inScopeChanges = (out.inScopeChanges ? out.inScopeChanges + '；' : '') + item
    else out.incidentalFixes = (out.incidentalFixes ? out.incidentalFixes + '；' : '') + item
  }
  out.inScopeChanges = out.inScopeChanges.slice(0, 500)
  out.incidentalFixes = out.incidentalFixes.slice(0, 500)
  return out
}

/** 从任务汇报/复核结果里取一句结论（与 brief 单条 120 字上限一致）。 */
function sedimentConclusionOf(t) {
  const parsed = parseReportLines(String(t.report || ''))
  const fallback = String(t.acceptNote || t.review?.summary || t.review?.verdict?.summary || t.review?.conclusion || '').replace(/\s+/g, ' ').trim()
  return String(parsed.conclusion || t.review?.conclusion || fallback || '').replace(/\s+/g, ' ').trim().slice(0, 120)
}

/** 任务汇报里的改动文件原始字段：优先完整汇报正文，其次复核摘要。 */
function rawFilesOfTask(t) {
  const parsed = parseReportLines(String(t.report || ''))
  return String(parsed.files && parsed.files !== '无' ? parsed.files : (t.review?.files || '')).trim()
}

/** 改动文件路径在底稿里的紧凑写法：插件内相对路径、证据目录前缀，避免长绝对路径挤占 520 字预算。 */
const BRIEF_PLUGIN_DIR = '/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/'
const BRIEF_EVIDENCE_DIR = '/data/ida/ai/secretary-workspace/evidence/'
export function briefFileLabel(p) {
  const path = String(p || '').replace(/\/+/g, '/')
  if (path.startsWith(BRIEF_PLUGIN_DIR)) return path.slice(BRIEF_PLUGIN_DIR.length)
  if (path.startsWith(BRIEF_EVIDENCE_DIR)) return 'evidence/' + path.slice(BRIEF_EVIDENCE_DIR.length)
  if (path.startsWith('/data/ida/dsh-plugin/dsh-tools/')) return path.slice('/data/ida/dsh-plugin/dsh-tools/'.length)
  if (path.startsWith('/root/.dsh/')) return '~/.dsh/' + path.slice('/root/.dsh/'.length)
  return path
}

/** 拼一条验收沉淀：结论 + 改动文件，总长不超过 limit；放不下时保留结论和尽量多的文件，其余以「…等N个」收尾（完整清单进 links.files）。 */
export function fitAcceptDigest(conclusion, files, limit = BRIEF_LIMITS.autoItem) {
  const concl = String(conclusion || '').replace(/\s+/g, ' ').trim()
  const list = Array.from(new Set((files || []).filter(Boolean)))
  if (!list.length) return concl.slice(0, limit)
  const build = (c, kept) => {
    const left = list.length - kept.length
    const filesTxt = '改动文件：' + kept.join('、') + (left > 0 ? '…等' + list.length + '个' : '')
    return (c ? c + '；' : '') + filesTxt
  }
  let c = concl
  if (build(c, list).length <= limit) return build(c, list)
  if (c.length > 180) c = c.slice(0, 179).replace(/[；;，,、\s]+$/, '') + '…'
  if (build(c, list).length <= limit) return build(c, list)
  for (let cLen = Math.min(c.length, 180); cLen >= 0; cLen -= 8) {
    const cc = cLen >= c.length ? c : (cLen > 0 ? c.slice(0, cLen - 1).replace(/[；;，,、\s]+$/, '') + '…' : '')
    const kept = []
    for (const f of list) {
      kept.push(f)
      if (build(cc, kept).length > limit) { kept.pop(); break }
    }
    if (kept.length) return build(cc, kept)
  }
  return concl.slice(0, limit)
}

/** 一条验收沉淀的稳定 key：单任务用 accept:<id>；同交付（有 deliveryId）用 accept-group:<deliveryId> 归并。 */
export function acceptSedimentKeyOf(t) {
  const key = t && t.deliveryId ? String(t.deliveryId).trim() : ''
  return key ? 'accept-group:' + key : 'accept:' + String(t && t.id || '')
}

/** 项目底稿里是否已经有这次验收的沉淀（按 key / 旧式逐条 accept:<id> 或同交付归并条目判断）。 */
function sedimentCoveredBy(b, t) {
  const decisions = Array.isArray(b.decisions) ? b.decisions : []
  const deliveryKey = String(t.deliveryId || '')
  if (deliveryKey && decisions.some(d => d && d.key === 'accept-group:' + deliveryKey)) return true
  return decisions.some(d => d && (d.key === 'accept:' + t.id || d.id === 'd-accept-' + t.id || (Array.isArray(d.taskIds) && d.taskIds.includes(t.id))))
}

/** 验收通过自动沉淀进所属项目 brief：同交付已验收任务的结论与改动文件合成一条（≤520 字，文件完整清单进 links.files），按 key 去重，更新下一步与 links。 */
export function sedimentAcceptedTask(state, t, options = {}) {
  const st = t && t.streamId ? streamOf(state, t.streamId) : null
  if (!st) return null
  return sedimentDeliveryGroupInternal(state, st, t, options)
}

/** 验收入口用：把该任务所在交付（同 deliveryId）里所有已验收任务归并成一条沉淀；无交付字段时就是单任务。 */
export function sedimentAcceptedDelivery(state, t, options = {}) {
  const st = t && t.streamId ? streamOf(state, t.streamId) : null
  if (!st) return null
  const deliveryKey = t && t.deliveryId ? String(t.deliveryId).trim() : ''
  const peers = deliveryKey ? (state.tasks || []).filter(x => x && x.owner !== 'human' && x.streamId === st.id && String(x.deliveryId || '').trim() === deliveryKey) : [t]
  const tasks = peers.filter(x => x && isTaskAccepted(x))
  if (!tasks.includes(t)) tasks.push(t)
  return writeSedimentForTasks(state, st, tasks, { ...options, at: Number(options.at) || Number(t.acceptedAt) || Date.now() })
}

/** 验收后写进底稿的下一步：已核对生效的就不再让人去核对，只提示继续推进。 */
export function briefNextForAcceptedTask(t) {
  const title = String(t && t.title || '').slice(0, 40)
  const done = isTaskEffective(t)
  return ('「' + title + '」' + (done ? '已验收并已生效，可继续推进下一步' : '已验收，核对是否已生效并推进下一步')).slice(0, BRIEF_LIMITS.next)
}

/** 归并条目文本 + 回写底稿的核心（sedimentAcceptedTask / 回填共用）。 */
function writeSedimentForTasks(state, st, tasksIn, options = {}) {
  const b = ensureBrief(st)
  const tasks = tasksIn.slice().sort((a, b2) => Number(a.acceptedAt || a.createdAt || 0) - Number(b2.acceptedAt || b2.createdAt || 0))
  const first = tasks[0]
  const latest = tasks[tasks.length - 1]
  const head = options.anchorTask || latest
  const deliveryKey = String(head.deliveryId || '').trim()
  const groupKey = deliveryKey ? 'accept-group:' + deliveryKey : 'accept:' + head.id
  const covered = deliveryKey ? sedimentCoveredBy(b, { ...head, deliveryId: deliveryKey }) : sedimentCoveredBy(b, head)
  // 已沉淀过但后来被预算压缩淘汰的，不反复写回来；brief 被回退到更早版本（旧状态恢复）则重新补。
  const allSettled = tasks.every(x => Number(x.briefSedimentedAt) > 0 && Number(b.version) >= Number(x.briefSedimentedVersion || 0))
  // replaceLegacy：回填时把旧版逐条 accept/file 决定换成一条带文件的归并摘要，已有新式归并条的跳过。
  const hasGroupItem = (b.decisions || []).some(d => d && d.key === groupKey)
  if ((covered && !(options.replaceLegacy && deliveryKey && !hasGroupItem)) || allSettled) { syncBriefLinks(state, b, st); return { brief: b, changed: false, version: b.version } }
  const decisionCapReached = (b.decisions || []).length >= BRIEF_LIMITS.decisions
  const conclusions = []
  const files = []
  for (const x of tasks) {
    const c = sedimentConclusionOf(x)
    if (c && !conclusions.includes(c)) conclusions.push(c)
    for (const f of parseChangedFiles(rawFilesOfTask(x))) if (!files.includes(f)) files.push(f)
  }
  const text = acceptGroupDigest(conclusions, files, BRIEF_LIMITS.autoItem)
  if (!text) {
    syncBriefLinks(state, b, st)
    for (const x of tasks) { x.briefSedimentedVersion = b.version; x.briefSedimentedAt = Number(options.at) || Date.now() }
    return { brief: b, changed: false, version: b.version }
  }
  const at = Number(options.at) || Number(head.acceptedAt) || Date.now()
  const by = options.by || head.acceptedBy || 'user'
  const item = { key: groupKey, id: deliveryKey ? 'd-accept-group-' + deliveryKey : 'd-accept-' + head.id, kind: deliveryKey ? 'accept-group' : 'accept', text, why: '', source: '任务验收:' + tasks.map(x => x.id).join(','), at, by, taskId: first.id, taskIds: tasks.map(x => x.id), deliveryKey, files }
  const nextText = briefNextForAcceptedTask(latest)
  const beforeVersion = Number(b.version) || 0
  try {
    applyBriefPatch(state, st, { decisions: [item], next: nextText }, { at, updatedBy: 'accept', source: '任务验收:' + tasks.map(x => x.id).join(','), autoCompact: true })
  } catch (error) {
    for (const x of tasks) x.briefSedimentError = String(error?.message || error).slice(0, 200)
    throw error
  }
  const nb = ensureBrief(st)
  // 归并条目的 key 与单任务条目（历史 accept:t…）可能不同，用 deliveryKey/taskIds 一并识别；锚点任务必须命中，才说明这次交付真的写进去了。
  const present = (nb.decisions || []).some(d => d && (d.key === groupKey || (deliveryKey && d.deliveryKey === deliveryKey) || (Array.isArray(d.taskIds) && d.taskIds.includes(head.id))))
  if (!present) {
    const err = Object.assign(new Error('项目底稿容量不足，验收结论未写入'), { status: 500 })
    for (const x of tasks) x.briefSedimentError = err.message
    throw err
  }
  // 替换旧式逐条记录：新归并条已写入后，移走同任务旧的 accept:/file: 拆分条（旧版本留在 history 审计），不让同一交付占两份位置。
  if (options.replaceLegacy) {
    const ids = new Set(tasks.map(x => x.id))
    const before = (nb.decisions || []).length
    nb.decisions = (nb.decisions || []).filter(d => {
      if (!d || d.key === groupKey || d.pinned === true) return true
      const legacyKey = /^(?:accept|file|files):/.test(String(d.key || ''))
      if (!legacyKey) return true
      const belongs = (d.taskId && ids.has(d.taskId)) || tasks.some(x => String(d.key || '').startsWith('file:' + x.id + ':'))
      return !belongs
    })
    if (nb.decisions.length !== before) { nb.updatedBy = 'accept-migration'; syncBriefLinks(state, nb, st) }
  }
  for (const x of tasks) { x.briefSedimentedVersion = nb.version; x.briefSedimentedAt = at; delete x.briefSedimentError }
  return { brief: nb, changed: Number(nb.version) !== beforeVersion, version: nb.version }
}

function sedimentDeliveryGroupInternal(state, st, t, options = {}) {
  const deliveryKey = t && t.deliveryId ? String(t.deliveryId).trim() : ''
  const tasks = deliveryKey ? (state.tasks || []).filter(x => x && x.owner !== 'human' && x.streamId === st.id && String(x.deliveryId || '').trim() === deliveryKey && isTaskAccepted(x)) : [t]
  if (!tasks.includes(t)) tasks.push(t)
  return writeSedimentForTasks(state, st, tasks, { ...options, anchorTask: t })
}

/** 两栏停用：新问题不再进底稿；保留导出供旧调用方兼容，恒不改动。 */
export function appendOpenQuestions(state, stream, texts, options = {}) {
  return null
}

/** 合并验收：一次通过同一交付里所有待验收的关联任务；返回实际验收的任务。 */
export function acceptTaskGroup(state, taskOrId, options = {}) {
  const self = typeof taskOrId === 'string' ? (state.tasks || []).find(t => t.id === taskOrId) : taskOrId
  if (!self || self.owner === 'human') return { group: [], accepted: [], target: null }
  const group = deliveryTasksOf(state, self)
  const ready = group.filter(acceptReady)
  const targets = ready.length ? ready : []
  const at = Number(options.at) || nowDate(state).getTime()
  for (const t of targets) acceptTask(state, t, { ...options, at, deferSediment: true })
  // 合并验收：同交付的已验收任务合成一条沉淀；多个不同交付的各自成组。失败记录在任务上，不回滚验收。
  for (const t of targets) {
    try { sedimentAcceptedDelivery(state, t, { at, by: options.by === 'secretary' ? 'secretary' : (t.acceptedBy || 'user') }); delete t.briefSedimentError } catch (error) { t.briefSedimentError = String(error?.message || error).slice(0, 200) }
  }
  const accepted = targets.map(t => (state.tasks || []).find(x => x && x.id === t.id) || t)
  return { group, accepted, target: self }
}

/** 把等待同交付合并复核、但 lead 已不再复核中的 batched 任务释放回「待验收」，保留原汇报与完成时间。 */
export function reconcileBatchedFollowers(state) {
  let released = 0
  for (const t of (state.tasks || [])) {
    if (!t || t.owner === 'human') continue
    // 已验收的任务不可能再是「随交付复核中」：修复被后续合并检查误改回 batched 的记录。
    if (isTaskAccepted(t) && String(t.review?.state || '') === 'batched') {
      t.review = { ...(t.review || {}), state: 'accepted' }
      delete t.review.batchLead
      continue
    }
    if (t.state !== 'doing' || String(t.review?.state || '') !== 'batched') continue
    const lead = (state.tasks || []).find(x => x && x.id === t.review?.batchLead)
    if (lead && ['pending', 'notified', 'running'].includes(String(lead.review?.state || ''))) continue
    if (!lead || !isTaskAccepted(lead)) {
      t.review = { ...(t.review || {}), state: 'skipped' }; t.flag = 'done'; t.flagText = '待验收'; t.sub = '同交付的复核已结束，先交回本任务'
      released++
      continue
    }
    const by = lead.acceptedBy === 'secretary' ? 'secretary' : 'user'
    acceptTask(state, t, { by, deferSediment: true, ...(by === 'secretary' ? { why: '随同交付 lead 合并验收', basis: String(lead.review?.id || lead.id || '') } : {}) })
    if (Number(lead.acceptedAt) > 0) t.acceptedAt = Number(lead.acceptedAt)
    t.review = { ...(t.review || {}), state: 'accepted' }
    try { sedimentAcceptedDelivery(state, t, { at: t.acceptedAt || Date.now(), by }); delete t.briefSedimentError } catch (error) { t.briefSedimentError = String(error?.message || error).slice(0, 200) }
    released++
  }
  return released
}

/** 把 Worker 汇报里的「原要求核对」「本次要求内改动」「顺手发现并修的问题」整理成复核/验收通知里的独立小节。 */
export function reportSectionNoticeLines(task) {
  const parsed = parseReportLines(String(task && task.report || ''))
  const out = []
  if (parsed.requirementChecks.length) out.push('原要求核对（Worker 自报，请逐条对照证据；非「已完成」的条目重点看）：\n' + parsed.requirementChecks.map((x, i) => (i + 1) + '. ' + x).join('\n'))
  else out.push('原要求核对：Worker 没有逐条列出（视为未核对，请对照任务单逐条检查）。')
  if (parsed.inScopeChanges) out.push('本次要求内改动：' + parsed.inScopeChanges)
  if (parsed.incidentalFixes) out.push('顺手发现并修的问题（独立于主线，单独看待）：' + parsed.incidentalFixes)
  return out
}

/** 从 Worker 汇报里解析生效方式：只读/文档/实验类写「不用处理」即 no-change。 */
export function effectMethodFromReport(task) { return effectHintOf(task).method }

/** 从 Worker 汇报里识别生效方式：只看「生效方式」句，避免固定汇报格式里的选项套话被当成真实口径。 */
export function effectHintOf(task) {
  const raw = String(task && task.report || '')
  const report = raw.replace(/\s+/g, ' ').trim()
  const unknown = { method: 'unknown', label: '汇报里没写清楚，需要核对', hotReloaded: false }
  if (!report) return unknown
  const hints = [...raw.matchAll(/(?:^|[。；;\n])\s*生效方式(?:是|为|：|:)?\s*([^。；;\n]*)/gm)].map(m => String(m[1] || '').trim()).filter(Boolean)
  const text = hints.length ? hints[hints.length - 1] : report
  if (/(?:^|[。；;\n])\s*(?:生效方式(?:是|为|：|:)?\s*)?已热加载(?:生效)?|汇报(?:里|中)?(?:写|称|说)(?:已)?热加载|改动(?:已|经)热加载/.test(text)) return { method: 'hot-reload', label: '已热加载', hotReloaded: true }
  const runtimeText = text.replace(/无需(?:启用插件|重启生产|重载|加载新代码)(?:或重启生产|或重启|或重载)?|不用(?:启用插件|重启生产|重载)(?:或重启生产)?|不需要(?:启用插件|重启生产|重载)(?:或重启生产)?/g, '')
  if (/待秘书(?:统一)?安排|交回秘书(?:统一)?安排|需要启用插件|启用插件|需要重启|重启生产|重启\s*8080|重启 8080|需重启|重新加载插件/.test(runtimeText)) return { method: 'restart-or-enable', label: '需要启用插件或重启生产', hotReloaded: false }
  if (/无需(?:启用插件|重启生产|重载|加载新代码)|不用处理|无需处理|不需要处理|无需重启|不需要重启|不用重启|已经生效|已生效/.test(text)) return { method: 'no-change', label: '不用处理', hotReloaded: false }
  return unknown
}

/** 给人生搭子常驻会话的内部通知：带任务、汇报摘要、生效方式和是否已热加载。 */
export function buildAcceptanceNotice(state, tasks, at = Date.now()) {
  const list = (Array.isArray(tasks) ? tasks : [tasks]).filter(Boolean)
  if (!list.length) return null
  const items = list.map((t, i) => {
    const summary = String(t.report || '').replace(/\s+/g, ' ').trim().slice(0, 360) || '（Worker 没有留下文字汇报）'
    const hint = effectHintOf(t)
    const sections = reportSectionNoticeLines(t).map(x => '\n   ' + x.replace(/\n/g, '\n   ')).join('')
    return (i + 1) + '. 任务「' + String(t.title || '未命名任务') + '」' +
      '\n   汇报摘要：' + summary +
      sections +
      '\n   生效方式：' + hint.label +
      '\n   是否已热加载：' + (hint.hotReloaded ? '是' : '否/未说明')
  })
  const ids = list.map(t => t.id).filter(Boolean)
  const maxAccepted = Math.max(0, ...list.map(t => Number(t.acceptedAt) || 0))
  const requestId = 'pa-accept-' + ids.join('-') + '-' + maxAccepted
  const summary = '用户验收通过了 ' + list.length + ' 个任务，请核对生产是否生效'
  const text = [
    '【内部通知 · 验收通过】用户刚刚验收通过了下面这次交付，请核对生产 8080 是否已经加载新代码（不要只凭任务做完就认为已生效）：',
    ...items,
    '请按顺序处理：1. 核对生产 8080 确实是新代码/新配置（看热加载日志、插件已启用或重启记录）；2. 确认已生效后，用 task_effective 标记已生效并附上核对依据（任务 id：' + ids.join('、') + '）；3. 还没生效就判断如何生效：能热加载的直接安排，需要启用插件或重启生产、会中断在跑会话时先说明影响由用户决定。',
    '这条是系统内部通知，不是用户的新指令，也不要当成普通用户对话回复。'
  ].join('\n')
  return { requestId, text, summary, taskIds: ids, items: list.map(t => ({ id: t.id, title: t.title, report: String(t.report || ''), effect: effectHintOf(t) })) }
}

/** Worker 完成后发给人生搭子常驻会话的内部复核通知：内容自包含，由秘书本人看证据决定验收、生效或退回。 */
export function buildReviewNotice(state, task, at = Date.now()) {
  const t = task
  if (!t) return null
  const report = String(t.report || '').replace(/\r\n/g, '\n').trim()
  const parsedFiles = String(t.review?.files || '').trim()
  const files = parsedFiles && parsedFiles !== '无' ? parsedFiles : '（Worker 汇报里未写改动文件）'
  const hint = effectHintOf(t)
  const delivery = deliveryKeyOf(t)
  const group = deliveryTasksOf(state, t).filter(x => x.id !== t.id)
  const batch = Array.isArray(t.review?.batch) && t.review.batch.length ? t.review.batch.map(id => (state.tasks || []).find(x => x.id === id)).filter(Boolean) : []
  const requestId = 'pa-review-' + String(t.id) + '-' + String(t.finishedAt || at)
  const lines = [
    (batch.length > 1 ? '【内部通知 · 交付合并复核】这次交付的 ' + batch.length + ' 个任务都已完成并经合并检查，请对照任务单和证据判断整次交付能不能验收。' : '【内部通知 · Worker 完成待复核】任务「' + String(t.title || '未命名任务') + '」的 Worker 已完成这一轮，请对照任务单和证据自己判断能不能验收。'),
    '任务 id：' + String(t.id) + (String(delivery).startsWith('task:') ? '' : '（交付组：' + delivery + '）'),
    '标题：' + String(t.title || ''),
    t.goal ? '目标：' + String(t.goal) : '',
    '验收方式 / 任务说明（含边界）：\n' + (String(t.detail || '').trim() || '（无）'),
    t.plan ? '计划：\n' + String(t.plan) : '',
    t.card ? '任务卡（用户确认过的，请逐条对照验收）：\n' + renderTaskCard(t.card) : '',
    ...conversationDecisionNoticeLines(t),
    (Array.isArray(t.steps) && t.steps.length) ? '阶段：' + t.steps.join(' → ') : '',
    t.briefSlice ? '相关底稿：\n' + String(t.briefSlice) : '',
    'Worker 汇报全文：\n' + (report || '（Worker 没有留下文字汇报）'),
    '改动文件：' + files,
    ...reportSectionNoticeLines(t),
    '生效方式：' + hint.label,
    '是否已热加载：' + (hint.hotReloaded ? '是' : '否/未说明'),
    '当前状态：' + (t.state === 'doing' && t.flag === 'done' ? '待验收（等你的判断）' : String(t.flagText || t.state || '')),
    t.sessionId ? 'Worker 会话：' + String(t.sessionId) : '',
    group.length ? '同一交付的其它任务：' + group.map(x => x.id + '「' + String(x.title || '') + '」').join('；') : '',
    batch.length > 1 ? '这次交付全部 Worker 汇报摘要：\n' + batch.map((x, i) => (i + 1) + '. ' + x.id + '「' + String(x.title || '') + '」：' + (String(x.report || '').replace(/\s+/g, ' ').trim().slice(0, 280) || '（无文字汇报）')).join('\n') : '',
    t.review?.mergeCheck ? '交付合并检查：' + t.review.mergeCheck : '',
    '请你处理：对照任务单和证据复核；先逐条核对 Worker 的「原要求核对」是否属实（每条原要求是否完成、对应文件或测试是否真的覆盖），再看「本次要求内改动」是否守住边界；「顺手发现并修的问题」单独看待，不作为主线完成或未完成的结论；Worker 带回来的新问题（含单测抖动）若阻塞本次目标验证，才退回或建决策卡，否则只留作独立新问题交回，不阻塞主线。确实完整完成且低风险就直接调用 task_accept（任务 id：' + String(t.id) + '，同一次交付的任务会一并验收，可附一句批语）。需要的话核对 8080 是否已加载新代码，再用 task_effective 附上依据标记已生效。偏差分三层处理：执行偏差（Worker 理解对了但没做好、漏了要求）由你带着具体缺口调用 task_feedback 发回原 Worker 补，不找用户；理解偏差（任务卡本身就写偏了）回到用户这里带着「我当初以为是这样」确认，不让 Worker 继续瞎改；还有一层是外部条件变了/范围本身要改，同样回用户确认。确认后的结论沉淀进项目底稿。不要只按文字里有某个关键词判风险或完成度。',
    '这条是系统内部通知，不是用户的新指令，也不要当成普通用户对话回复。'
  ].filter(Boolean)
  if (batch.length) {
    for (const x of batch) {
      if (x.id === t.id) continue
      lines.push('', '—— 同一次交付的任务：' + x.id + '「' + String(x.title || '') + '」', '标题：' + String(x.title || ''), x.detail ? '验收方式 / 任务说明：\n' + String(x.detail) : '', '汇报：\n' + (String(x.report || '').trim() || '（无文字汇报）'), '改动文件：' + (String(x.review?.files || '').trim() || '（未写）'))
    }
  }
  return { requestId, text: lines.join('\n'), summary: (batch.length > 1 ? '这次交付 ' + batch.length + ' 个任务都完成了（合并检查已过），' : 'Worker 完成了「' + String(t.title || '').slice(0, 40) + '」，') + '请复核并决定是否验收', taskIds: batch.length ? batch.map(x => x.id) : [t.id], deliveryKey: delivery }
}

/** 用户采纳建议卡后发给人生搭子常驻会话的内部通知：自带卡片全文与去重提示，由秘书核对是否已落实再决定派 Worker 或问用户。 */
export function buildSuggestionAcceptedNotice(state, task, at = Date.now()) {
  const t = task
  if (!t || t.kind !== 'suggestion') return null
  const s = t.suggestion && typeof t.suggestion === 'object' ? t.suggestion : {}
  const card = t.card && typeof t.card === 'object' ? t.card : {}
  const pick = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()
  const title = pick(card.title) || pick(t.title)
  const action = pick(card.action) || pick(s.cardAction) || pick(t.detail)
  const why = pick(card.why) || pick(s.cardWhy) || pick(t.reason) || pick(s.basis)
  const ev = pick(card.evidence) || pick(s.evidence)
  const requestId = 'pa-suggestion-' + String(t.id)
  const lines = [
    '【内部通知 · 用户采纳建议】用户刚刚点了「采纳」，请先核对这条建议是否已经落实，再决定下一步。',
    '卡片 id：' + String(t.id),
    '标题：' + title,
    '怎么做：' + (action || '（未写）'),
    '为什么：' + (why || '（未写）'),
    '原始证据 / 发现：' + (ev || '（未写）'),
    s.dimension ? '维度：' + String(s.dimension) : '',
    s.type ? '发现类型：' + String(s.type) : '',
    s.target ? '落点 target：' + String(s.target) : '',
    s.suggestion ? '原始建议：' + String(s.suggestion).slice(0, 500) : '',
    s.basis ? '依据 basis：' + String(s.basis).slice(0, 300) : '',
    s.gap ? '差距 gap：' + String(s.gap).slice(0, 300) : '',
    s.benefit ? '收益 benefit：' + String(s.benefit).slice(0, 300) : '',
    s.how ? '做法 how：' + String(s.how).slice(0, 300) : '',
    s.risk ? '风险 risk：' + String(s.risk).slice(0, 300) : '',
    '用户选的是「采纳」（不是不改）。',
    '请你这样处理：1. 先核对这件事是否已经落实（看近期任务 task_list、相关底稿 brief_get、代码/skill 现状，必要时问用户）；很多老建议卡的内容早已由别的任务落实，属于重复卡。2. 已落实：给用户一句简短交代（例如「这条已经落实过了」）并收口，不要重复派活。3. 未落实：按用户此前授权直接调用 task_create 派 Worker 落实（任务单写清目标、验收方式、边界）；若还有歧义，先用一句话和用户确认。4. 之后按正常复核 / 验收流程走。',
    '这条是系统内部通知，不是用户的新指令，也不要当成普通用户对话回复。'
  ].filter(Boolean)
  return { requestId, text: lines.join('\n'), summary: '用户采纳了建议「' + title.slice(0, 40) + '」，请先核对是否已落实再决定派 Worker 或问用户', taskIds: [t.id], form: 'suggestion-accepted' }
}

/** 秘书核对生产已加载新代码后再标记已生效；未验收或没有核对依据时不标。 */
export function markTaskEffective(state, taskOrId, options = {}) {
  const t = typeof taskOrId === 'string' ? (state.tasks || []).find(x => x.id === taskOrId) : taskOrId
  if (!t || !isTaskAccepted(t)) return null
  const evidence = String(options.evidence || options.note || '').trim().slice(0, 400)
  if (!evidence && options.confirmed !== true) return null
  const at = options.at || nowDate(state).getTime()
  const first = !Number(t.effectiveAt)
  if (first) {
    t.effectiveAt = at
    t.effectiveMethod = String(options.method || 'verified').slice(0, 60)
    t.effectiveEvidence = evidence
    t.effectiveNote = String(options.note || '').slice(0, 400)
    t.effectiveBy = String(options.by || 'secretary').slice(0, 40)
  }
  t.flag = 'done'; t.flagText = '已生效'; t.sub = '已生效'
  if (first) addTaskEvent(state, t.id, 'effective', { at, method: t.effectiveMethod, evidence, key: 'effective:' + at })
  addActionLedger(state, { key: 'effective:' + t.id, title: '已确认生产生效：' + t.title, source: '秘书核对生产', reason: '已验收，并核对生产已加载新代码。', evidence: '依据：' + (evidence || '秘书确认') })
  return t
}
export function markDeliveryEffective(state, taskOrId, options = {}) {
  const self = typeof taskOrId === 'string' ? (state.tasks || []).find(x => x.id === taskOrId) : taskOrId
  if (!self) return { updated: [], reason: 'not-found' }
  if (!isTaskAccepted(self)) return { updated: [], reason: 'not-accepted' }
  const evidence = String(options.evidence || options.note || '').trim()
  if (!evidence && options.confirmed !== true) return { updated: [], reason: 'not-confirmed' }
  const group = deliveryTasksOf(state, self).filter(isTaskAccepted)
  const updated = group.map(t => markTaskEffective(state, t, options)).filter(Boolean)
  return { updated, reason: updated.length ? '' : 'not-confirmed' }
}

export function resetAcceptance(task) {
  if (!task || typeof task !== 'object') return task
  delete task.acceptedAt; delete task.doneAt; delete task.finishedAt
  delete task.effectiveAt; delete task.effectiveMethod; delete task.effectiveEvidence; delete task.effectiveNote; delete task.effectiveBy
  delete task.acceptNotifiedAt; delete task.acceptNoticeKey; delete task.acceptNote
  return task
}

export function rerunTask(t) {
  t.state = 'doing'; t.flag = 'run'; t.flagText = '运行中'; t.sub = '重新执行中'; if (!t.detail) t.detail = '已重新交给 Worker 执行。'
  t.error = ''; t.currentActivity = ''; t.progress = []; t.retries = 0
  resetAcceptance(t)
  if (Array.isArray(t.steps) && t.steps.length) { t.currentStep = 0; t.stepNote = ''; t.stepUpdatedAt = 0 }
}

export function approveApproval(state, a) {
  if (isExpired(state, a)) return false
  if (a.state !== 'pending') return false
  a.state = '已批准'
  addActionLedger(state, { key: 'approve:' + a.id, title: '你批准了「' + a.title + '」', source: '你的审批', reason: '你点头后，按存好的那一份原样执行；重复点也不会发两次。', evidence: '依据：审批 ' + a.id + '，属于 ' + (a.boundTitle || '独立动作') })
  return true
}

export function rejectApproval(state, a) {
  if (a.state !== 'pending') return false
  a.state = '已驳回'
  addActionLedger(state, { key: 'reject:' + a.id, title: '你驳回了「' + a.title + '」', source: '你的审批', reason: '你驳回了这个外部动作，已按你的意思不执行。', evidence: '依据：审批 ' + a.id })
  return true
}

/** Deliver ledger entries that were deferred for quiet hours once quiet ends. */
export function processDeferredGate(state) {
  if (inQuiet(state)) return
  for (const g of state.gate) {
    if (g.status !== 'deferred') continue
    g.status = 'delivered'; g.statusLabel = '已补发'
    g.time = '今天 ' + fmtTime(nowDate(state))
    g.reason = (g.reason ? g.reason + ' ' : '') + '安静时段结束后补发了。'
    state.nowDelivered += 1; state.deliveredToday += 1
  }
}

/** Fire due reminders once per scheduled day; real time only moves forward. */
export function processReminders(state) {
  rollDay(state)
  const now = nowDate(state).getTime()
  if (inQuiet(state)) return
  for (const d of pendingDecisions(state)) {
    if (!(d.maxRemind > 0) || !d.remindAt) continue
    let guard = 0
    while (now >= d.remindAt && (d.reminded || 0) < d.maxRemind && guard++ < 30) {
      d.reminded = (d.reminded || 0) + 1
      d.remindAt = d.remindAt + 24 * 3600 * 1000
      advanceReminderLedger(state, d)
    }
  }
}

export function advanceReminderLedger(state, d) {
  addLedgerIfAbsent(state, { key: 'remind:' + d.id + ':' + d.reminded, title: '再提醒一次：' + d.title, source: '未处理提醒', tier: d.reminded >= 2 ? 'digest' : 'now', status: 'delivered', reason: '到点了还没收到回答，按约定再提醒一次；这已经是第 ' + d.reminded + ' 次，仍不擅自动手。', evidence: '依据：这张卡上的提醒约定' })
}


/** 主线：按标题精确匹配，没有就建一条（只有标题、目标、下一步三个文本，没有状态）。 */
export function ensureStream(state, title) {
  const name = String(title || '').trim().slice(0, 40)
  if (!name) return null
  let s = (state.streams || []).find(x => x.title === name)
  if (!s) { let id = 's' + nowDate(state).getTime() + Math.floor(Math.random() * 1000); while ((state.streams || []).some(x => x && x.id === id)) id = 's' + nowDate(state).getTime() + Math.floor(Math.random() * 100000); s = { id, title: name, createdAt: nowDate(state).getTime(), brief: emptyBrief(nowDate(state).getTime()) }; state.streams.push(s) }
  ensureBrief(s, nowDate(state).getTime())
  return s
}

export function streamOf(state, id) { return (state.streams || []).find(x => x.id === id) || null }

/** 今日聚焦按本地日期存，跨天自动视为空（旧日期数据保留不删）。 */
export function focusItems(state) {
  const today = dayKeyOf(nowDate(state))
  if (!state.focus || state.focus.date !== today) return []
  return state.focus.items || []
}

export function addFocusItem(state, text, extra = {}) {
  const value = String(text || '').replace(/^[✓○✔☐\s]+/, '').trim().slice(0, 60)
  if (!value) return null
  const today = dayKeyOf(nowDate(state))
  if (!state.focus || state.focus.date !== today) state.focus = { date: today, items: [] }
  if (state.focus.items.some(x => x.text === value)) return null
  if (state.focus.items.length >= 3) return null
  const item = { text: value, done: false, ...(extra.streamId ? { streamId: String(extra.streamId) } : {}), ...(extra.taskId ? { taskId: String(extra.taskId) } : {}), createdAt: nowDate(state).getTime() }
  state.focus.items.push(item)
  return item
}

export function removeFocusItem(state, text) {
  if (!state.focus || !Array.isArray(state.focus.items)) return false
  const before = state.focus.items.length
  state.focus.items = state.focus.items.filter(x => x.text !== String(text || ''))
  return state.focus.items.length !== before
}

export function completeFocusItem(state, text) {
  const item = focusItems(state).find(x => x.text === String(text || ''))
  if (!item) return null
  item.done = true
  if (item.taskId) {
    const t = state.tasks.find(x => x.id === item.taskId)
    if (t && t.state === 'todo') { t.state = 'done'; t.flag = 'done'; t.flagText = '已完成'; t.sub = '已完成'; t.detail = t.detail || '已完成。'; t.doneAt = nowDate(state).getTime() }
  }
  return item
}

/** 到点的等外部任务：从「等外部」变成「到点复查」，在通知记录留一条 in-app 提醒（不弹窗、不占主动提醒额度）。 */
export function processWaits(state) {
  const now = nowDate(state).getTime()
  for (const t of state.tasks) {
    if (t.state !== 'doing' || !t.waitAt || t.waitAt > now) continue
    if (t.flagText === '到点复查') continue
    t.flag = 'run'; t.flagText = '到点复查'; t.sub = '到点复查：' + (t.waitFor || '外部条件') + '，看要不要继续执行'
    t.error = ''; t.currentActivity = ''
    addLedgerIfAbsent(state, { key: 'check:' + t.id + ':' + t.waitAt, title: '到点复查：' + t.title, source: '等外部到点', tier: 'inapp', status: 'delivered', noCount: true, reason: '你设置的在等外部（' + (t.waitFor || '外部条件') + '）到时间了，回到状态屏等你决定要不要继续执行；不弹窗、不自动续跑。' })
    delete t.waitAt
  }
}

/** 任务系统内核：人类任务（派给你的任务）、事件追加、适配器注册表。所有改动都是纯函数，便于单测。 */

export const TASK_KINDS = ['work', 'decision', 'suggestion']
export const ADAPTER_KINDS = ['source', 'executor', 'sink', 'presentation']

/** 给任务补齐第一阶段新字段，旧 state 读入后自动兼容。 */
/** Stable signature for the kind of task the secretary is allowed to learn from. */
export function reviewCategoryOf(task) {
  return String(task?.title || '').replace(/\s+/g, ' ').trim().slice(0, 40)
}

export function isReviewRejected(state, task) {
  const category = reviewCategoryOf(task)
  if (!category) return false
  return (state?.reviewRejections || []).some(x => x.category === category)
}

export function recordReviewRejection(state, task, reason = '', at = nowDate(state).getTime()) {
  const category = reviewCategoryOf(task)
  if (!category || (state.reviewRejections || []).some(x => x.category === category)) return null
  state.reviewRejections = Array.isArray(state.reviewRejections) ? state.reviewRejections : (state.reviewRejections = [])
  const entry = { id: 'rr' + at + Math.floor(Math.random() * 1000), taskId: task.id, category, title: String(task.title || '').slice(0, 80), reason: String(reason || '').trim().slice(0, 300), at }
  state.reviewRejections.push(entry)
  return entry
}

export function undoReviewRejection(state, id) {
  const before = (state.reviewRejections || []).length
  state.reviewRejections = (state.reviewRejections || []).filter(x => x.id !== id)
  return state.reviewRejections.length < before
}

/** 派活前给用户确认的任务卡（第一版最小结构）：只承载要做什么/要解决什么/怎么算做完/边界/怎么验证/需用户定的/默认假设。旧任务或派给用户的任务没有这个形状时为 null。 */
export function normalizeTaskCard(input) {
  if (!input || typeof input !== 'object') return null
  const pick = (value, max) => (Array.isArray(value) ? value.map(x => String(x ?? '').trim()).filter(Boolean).slice(0, 8).map(x => x.slice(0, 300)).join('\n') : String(value ?? '').trim()).slice(0, max)
  const card = {
    what: pick(input.what, 300),
    problem: pick(input.problem, 600),
    definitionOfDone: pick(input.definitionOfDone, 600),
    boundary: pick(input.boundary, 600),
    verification: pick(input.verification, 600),
    decisions: pick(input.decisions, 800),
    assumptions: pick(input.assumptions, 600),
  }
  return Object.values(card).some(Boolean) ? card : null
}

const TASK_CARD_LABELS = [['what', '要做什么'], ['problem', '要解决什么'], ['definitionOfDone', '怎么算做完'], ['boundary', '不做什么 / 边界'], ['verification', '怎么验证'], ['decisions', '需要你定的'], ['assumptions', '默认假设']]

/** 把任务卡渲染成给 Worker / 秘书看的文字；空卡返回空串。 */
export function renderTaskCard(input) {
  const card = normalizeTaskCard(input)
  if (!card) return ''
  return TASK_CARD_LABELS.filter(([key]) => card[key]).map(([key, label]) => label + '：' + card[key]).join('\n')
}

export function ensureTaskShape(task) {
  if (!task || typeof task !== 'object') return task
  if (!task.owner) task.owner = 'ai'
  if (!task.kind) task.kind = 'work'
  if (!Array.isArray(task.childIds)) task.childIds = []
  if (!Array.isArray(task.events)) task.events = []
  if (!Array.isArray(task.learning)) task.learning = []
  if (!task.waiting || typeof task.waiting !== 'object') task.waiting = { on: null, since: 0, parentTaskId: '' }
  if (!task.source || typeof task.source !== 'object') task.source = { adapter: 'dsh-session', ref: '', at: task.createdAt || 0 }
  if (!task.executor || typeof task.executor !== 'object') task.executor = { adapter: task.owner === 'human' ? 'human' : 'dsh-worker', ref: task.sessionId || '' }
  if (!Array.isArray(task.skills)) task.skills = []
  if (!task.resilience || typeof task.resilience !== 'object') task.resilience = { resumeCount: 0 }
  if (!Array.isArray(task.steps)) task.steps = []
  if (typeof task.currentStep !== 'number' || !Number.isFinite(task.currentStep)) task.currentStep = 0
  if (typeof task.stepNote !== 'string') task.stepNote = ''
  if (typeof task.stepUpdatedAt !== 'number') task.stepUpdatedAt = 0
  if (!Array.isArray(task.conversationDecisions)) task.conversationDecisions = []
  if (task.owner !== 'human' && task.card !== undefined) { const normalized = normalizeTaskCard(task.card); if (normalized) task.card = normalized; else delete task.card }
  return task
}

/** 会话决定：把用户后来改过的口径按任务挂进事实账本，同 key 只记一次。 */
export function normalizeConversationDecision(input) {
  if (!input || typeof input !== 'object') return null
  const pick = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max)
  const text = pick(input.text, 1600)
  const quote = pick(input.quote, 1600)
  if (!text && !quote) return null
  const source = pick(input.source, 80) || '用户明确口径'
  return {
    key: pick(input.key, 200) || 'cd:' + source + ':' + quote + ':' + text,
    at: Number(input.at) > 0 ? Number(input.at) : Date.now(),
    source,
    text: text || quote,
    quote,
    by: pick(input.by, 40) || 'user',
  }
}

export function conversationDecisionsOf(task) {
  return (Array.isArray(task && task.conversationDecisions) ? task.conversationDecisions : []).slice().sort((a, b) => Number(a.at) - Number(b.at))
}

export function latestConversationDecision(task) {
  return conversationDecisionsOf(task).at(-1) || null
}

export function addConversationDecision(state, taskId, input) {
  const t = (state.tasks || []).find(x => x.id === taskId)
  if (!t) return null
  ensureTaskShape(t)
  const decision = normalizeConversationDecision(input)
  if (!decision || t.conversationDecisions.some(x => x.key === decision.key)) return null
  t.conversationDecisions.push(decision)
  t.conversationDecisions = conversationDecisionsOf(t).slice(-40)
  addTaskEvent(state, t.id, 'conversation-decision', { at: decision.at, key: 'conversation-decision:' + decision.key, source: decision.source, text: decision.text.slice(0, 200) })
  return decision
}

function decisionStamp(at) {
  const d = new Date(Number(at) || 0)
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

/** 复核材料里的「原口径 + 变更 + 最终口径 + 用户原话」；没有会话决定的旧任务不加这一段。 */
export function conversationDecisionNoticeLines(task) {
  const list = conversationDecisionsOf(task)
  if (!list.length) return []
  const latest = list[list.length - 1]
  return [
    '最终有效口径与会话决定（按最终口径判断，已作废的原要求不要再拿来判）：',
    '原始任务卡（初始口径）：\n' + (task && task.card ? renderTaskCard(task.card) : '（无原始任务卡）'),
    '口径变更时间线（按时间排序）：\n' + list.map((d, i) => (i + 1) + '. ' + decisionStamp(d.at) + '｜' + d.source + '｜最终有效口径：' + d.text + '｜用户原话：' + (d.quote || '（未记录）')).join('\n'),
    '最终有效口径：' + String(latest.text || ''),
    '用户原话（最后一条）：' + String(latest.quote || '（未记录）'),
  ]
}

/** 追加一条任务事件；返回该事件。重复 key 不会追加两次。 */
export function addTaskEvent(state, taskId, type, data = {}) {
  const t = state.tasks.find(x => x.id === taskId)
  if (!t) return null
  ensureTaskShape(t)
  if (data.key && t.events.some(e => e.key === data.key)) return null
  const event = { type, at: data.at || Date.now(), ...data }
  t.events.push(event)
  if (t.events.length > 200) t.events = t.events.slice(-200)
  return event
}

/** 建议卡的结构化展示字段（标题动作句 / 怎么做 / 为什么 / 现状证据）；旧卡没有这些字段时为 null。 */
export function normalizeHumanCard(input) {
  if (!input || typeof input !== 'object') return null
  const pick = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
  const card = { title: pick(input.title, 40), action: pick(input.action, 120), why: pick(input.why, 300), evidence: pick(input.evidence, 600) }
  return Object.values(card).some(Boolean) ? card : null
}

/** 创建一张「派给你的任务」：与 AI 任务同表，负责人是你。带建议、理由、选项与等待时间。 */
export function createHumanTask(state, input = {}) {
  const id = input.id || ('h' + Date.now() + Math.floor(Math.random() * 1000))
  const kind = TASK_KINDS.includes(input.kind) ? input.kind : 'decision'
  const isSuggestion = kind === 'suggestion'
  const options = Array.isArray(input.options) && input.options.length
    ? input.options.slice(0, 4).map((o, i) => (typeof o === 'string' ? { label: o === 'accept' ? (isSuggestion ? '采纳' : '同意') : o === 'later' ? '先放着' : o === 'reject' ? (isSuggestion ? '不改' : '不用') : o.slice(0, 30), value: o.slice(0, 40) } : { label: String(o.label || ('选项' + (i + 1))).slice(0, 30), value: String(o.value || ('v' + i)).slice(0, 40) }))
    : isSuggestion
      ? [{ label: '采纳', value: 'accept' }, { label: '不改', value: 'reject' }]
      : [{ label: '按建议办', value: 'accept' }, { label: '先放着', value: 'later' }]
  const recommend = options.some(o => o.value === input.recommend) ? input.recommend : options[0].value
  const now = input.at || Date.now()
  const task = {
    id, title: String(input.title || '需要你决定的事').slice(0, 120), owner: 'human', kind: TASK_KINDS.includes(input.kind) ? input.kind : 'decision',
    state: 'doing', flag: 'wait', flagText: '等你', sub: String(input.sub || '等你决定').slice(0, 160), detail: String(input.detail || '').slice(0, 600),
    status: 'open', options, recommend,
    reason: String(input.reason || '').slice(0, 400), deadline: String(input.deadline || '不急').slice(0, 40),
    suggestion: input.suggestion && typeof input.suggestion === 'object' ? input.suggestion : null,
    card: normalizeHumanCard(input.card),
    parentTaskId: input.parentTaskId || '', childIds: [], waiting: { on: null, since: 0, parentTaskId: '' },
    source: { adapter: input.sourceAdapter || 'dsh-session', ref: input.sourceRef || '', at: now },
    presentationTier: String(input.presentationTier || ''),
    decisionPolish: input.decisionPolish && typeof input.decisionPolish === 'object' ? input.decisionPolish : null,
    executor: { adapter: 'human', ref: '' }, skills: [], events: [], learning: [], retro: null,
    createdAt: now
  }
  addTaskEvent(state, id, 'created', { at: now })
  // addTaskEvent 在任务入表前找不到它，这里直接补第一条事件
  if (!task.events.some(e => e.type === 'created')) task.events.unshift({ type: 'created', at: now })
  state.tasks.push(task)
  if (task.parentTaskId) {
    const parent = state.tasks.find(x => x.id === task.parentTaskId)
    if (parent) {
      ensureTaskShape(parent)
      if (!parent.childIds.includes(task.id)) parent.childIds.push(task.id)
      parent.waiting = { on: 'human', since: now, parentTaskId: '' }
      const parentFinished = parent.state === 'done' || parent.state === 'shelved';
      // An optional improvement suggestion must not overwrite a finished deliverable that is waiting for acceptance.
      const parentAwaitingAcceptance = task.kind === 'suggestion' && parent.flag === 'done' && parent.state === 'doing';
      const parentMergeFailed = String(parent.review?.state || '') === 'merge-failed';
      if (!parentFinished && !parentAwaitingAcceptance && !parentMergeFailed) { parent.flag = 'wait'; parent.flagText = '等你'; parent.sub = '等你回复：' + String(task.title).slice(0, 40); parent.waiting = { on: 'human', since: now, parentTaskId: '' } }
      else if (parentFinished) { parent.childIds = parent.childIds.filter(id => id !== task.id); parent.waiting = parent.waiting || { on: null, since: 0, parentTaskId: '' } }
      addTaskEvent(state, parent.id, 'question', { at: now, childTaskId: task.id, key: 'question:' + task.id })
    }
  }
  return task
}

/** 你回答一张派给你的任务：只记一次；原任务自动继续。返回 { task, parent, answer } 或 null（已处理过）。 */
export function answerHumanTask(state, taskId, value, at = Date.now()) {
  const task = state.tasks.find(x => x.id === taskId)
  if (!task || task.owner !== 'human' || task.status !== 'open') return null
  const chosen = (task.options || []).find(o => o.value === value) || (task.options || [])[0] || { value, label: String(value) }
  const answerLabel = task.kind === 'suggestion' && chosen.value === 'reject' ? '不改' : chosen.label
  task.status = 'done'; task.answer = answerLabel; task.answerValue = chosen.value; task.answeredAt = at
  task.state = 'done'; task.flag = 'done'; task.flagText = chosen.value === 'later' ? '先放着' : '已处理'
  task.sub = chosen.value === 'later' ? '先放着了；想起来再说' : ('你回了：' + answerLabel)
  addTaskEvent(state, task.id, 'answered', { at, value: chosen.value, label: answerLabel, key: 'answered' })
  let parent = null
  if (task.parentTaskId) {
    parent = state.tasks.find(x => x.id === task.parentTaskId)
    if (parent) {
      ensureTaskShape(parent)
      const pendingSiblings = parent.childIds.map(id => state.tasks.find(x => x.id === id)).filter(c => c && c.owner === 'human' && c.status === 'open')
      parent.waiting = { on: pendingSiblings.length ? 'human' : 'worker', since: at, parentTaskId: '' }
      addTaskEvent(state, parent.id, 'resumed', { at, answerFrom: task.id, answer: answerLabel, key: 'resumed:' + task.id })
      if (chosen.value !== 'later' && parent.state === 'shelved') {
        parent.state = 'doing'; parent.flag = 'run'; parent.flagText = '继续中'; parent.sub = '你已回复，继续执行'
      }
      if (chosen.value !== 'later' && parent.state !== 'done') {
        parent.state = 'doing'; parent.flag = 'run'; parent.flagText = '运行中'; parent.sub = '你已回复，正在继续'; parent.error = ''
      }
    }
  }
  return { task, parent, answer: { ...chosen, label: answerLabel } }
}

/** 「先放着」：卡片从待处理收起、任务搁置但保留；可恢复成待处理，不触发通知也不记反馈。 */
export function deferHumanTask(state, taskId, at = Date.now()) {
  const task = state.tasks.find(x => x.id === taskId)
  if (!task || task.owner !== 'human' || task.status !== 'open') return null
  task.status = 'deferred'; task.state = 'shelved'; task.flag = 'wait'; task.flagText = '先放着'; task.sub = '先放着了；想起来再说'; task.deferredAt = at
  addTaskEvent(state, task.id, 'deferred', { at, key: 'deferred:' + at })
  return task
}

/** 恢复搁置的卡片：回到待处理（open / doing），不补发之前没发的通知。 */
export function restoreHumanTask(state, taskId, at = Date.now()) {
  const task = state.tasks.find(x => x.id === taskId)
  if (!task || task.owner !== 'human' || task.status !== 'deferred') return null
  task.status = 'open'; task.state = 'doing'; task.flag = 'wait'; task.flagText = '等你'; task.sub = '已恢复，等你决定'; delete task.deferredAt
  addTaskEvent(state, task.id, 'restored', { at, key: 'restored:' + at })
  return task
}

/** 适配器注册表：内核只认 id 与固定接口，不认具体实现。 */
export function createAdapterRegistry() {
  const buckets = new Map(ADAPTER_KINDS.map(k => [k, new Map()]))
  return {
    register(kind, id, impl) {
      if (!buckets.has(kind)) throw new Error('unknown adapter kind: ' + kind)
      if (!id || !impl) throw new Error('adapter needs id and impl')
      buckets.get(kind).set(id, impl)
      return () => { if (buckets.get(kind).get(id) === impl) buckets.get(kind).delete(id) }
    },
    get(kind, id) { const b = buckets.get(kind); return b ? (b.get(id) || null) : null },
    list(kind) { const b = buckets.get(kind); return b ? [...b.entries()].map(([id, impl]) => ({ id, impl })) : [] },
    has(kind, id) { const b = buckets.get(kind); return !!(b && b.get(id)) }
  }
}

/** 任务完成/验收时间：优先验收或处理时间，其次 Worker 完成时间与记录更新时间。 */
export function taskDoneAt(task) {
  if (!task || task.state !== 'done') return 0
  const events = Array.isArray(task.events) ? task.events : []
  const latestAt = (type) => events.filter(e => e && e.type === type && Number(e.at)).map(e => Number(e.at)).sort((a, b) => b - a)[0] || 0
  return Number(task.acceptedAt) || latestAt('verified') || Number(task.answeredAt) || latestAt('answered') || Number(task.doneAt) || Number(task.finishedAt) || Number(task.updatedAt) || Number(task.createdAt) || 0
}

/** 最近完成列表可看的位置：只开放工作区证据目录与插件目录，避免把本机任意文件带进界面。 */
export const DONE_ARTIFACT_ROOTS = ['/data/ida/ai/secretary-workspace/evidence/']

export function doneArtifactPath(path) {
  const raw = String(path || '').trim().replace(/^<|>$/g, '')
  const abs = raw.startsWith('/') ? raw : (raw.startsWith('evidence/') ? '/data/ida/ai/secretary-workspace/' + raw : '')
  if (!abs || !DONE_ARTIFACT_ROOTS.some(root => abs.startsWith(root))) return ''
  return abs.replace(/\/+$/, '')
}

/** 结论里不给人看的过程词：命中整句就丢掉整句，避免留下半截技术细节。 */
const { DONE_TECH_NOISE, donePlainText, doneSentences, doneClauses, doneCleanSentence } = doneReportHelpers

/** 标题用回收段落进任务记录的「给人看的结论」按实际完成内容归纳，多件事分号并列；没有结论的新数据回退原任务名。 */
export function doneDisplayTitle(task) {
  const t = task || {}
  const first = doneSentences(donePlainText(t.review?.conclusion || ''))[0] || ''
  const title = doneCleanSentence(first)
  return (title || donePlainText(t.title) || '未命名任务').slice(0, 120)
}

/** 点开只给一两句话的通俗结论：验收批语并入结论，不再单独展示。 */
export function donePlainConclusion(task, state = null) {
  const t = task || {}
  const raw = donePlainText(t.review?.conclusion || t.acceptNote || t.acceptComment || t.review?.summary || t.review?.verdict?.summary || '')
  const parts = doneSentences(raw).map(doneCleanSentence).filter(Boolean).slice(0, 2)
  return parts.length ? (parts.join('；') + '。').slice(0, 200) : doneInferredConclusion(t, state)
}

/** 从汇报里的报告链接与证据目录抽出一两个可点开看的位置，界面只显示友好名称。 */
export function doneArtifactsOf(task) {
  const t = task || {}
  const text = String(t.report || '') + '\n' + String(t.review?.files || '')
  const out = []
  const dirs = []
  const allowed = (p) => p && !/(?:^|\/)(?:test|node_modules)\//.test(p) && (!/\.[A-Za-z0-9]+$/.test(p) || /\.(md|txt|html|json|yml|yaml)$/i.test(p))
  const push = (label, path) => { const p = doneArtifactPath(path); if (allowed(p) && out.length < 2 && !out.some(x => x.path === p)) out.push({ label, path: p }) }
  for (const m of text.matchAll(/\[([^\]]{1,60})\]\(<\s*([^)>]+?)\s*>\)/g)) push(/\.(md|txt|html|json|yml|yaml)$/i.test(m[2]) ? '看交付说明' : '看报告', m[2])
  for (const m of text.matchAll(/(?:\/data\/ida\/ai\/secretary-workspace\/)?evidence\/[A-Za-z0-9._-]+\/?/g)) { const p = doneArtifactPath(m[0]); if (p) dirs.push(p) }
  for (const dir of dirs) { if (out.length >= 2) break; if (out.some(x => x.path.startsWith(dir))) continue; push('看证据目录', dir) }
  return out
}

/** 只读查因/实验/文档类无需加载新代码：判官标 no-change，或任务本身写明无插件代码改动。 */
export function doneTaskNoChangeNeeded(task) {
  const t = task || {}
  const method = String(t.effectiveMethod || t.review?.effectiveMethod || t.review?.verdict?.effectiveMethod || '').trim()
  if (method === 'no-change') return true
  const text = [t.effectiveEvidence, t.effectiveNote, t.review?.conclusion, ...(effectMethodFromReport(t) === 'no-change' ? [String(t.report || '')] : [])].filter(Boolean).join(' ')
  return /(?:只读查因|只读调研|只读核对|只读验收|只读核实|只读闭环|只读类|实验类|文档类|纯只读|无(?:插件)?(?:运行期)?代码改动|无需(?:加载新代码|重启|重载))/.test(text)
}

/** 最近完成列表准入：人工答复已收口；AI 任务须已验收且（已生效或明确无需生效），未答决策卡留在「等你处理」。 */
export function doneTaskAdmissible(state, task) {
  const t = task || {}
  if (!t || t.state !== 'done') return false
  if (t.owner === 'human') return t.status === 'done'
  if (!(Number(t.acceptedAt) > 0)) return false
  const tasks = state && Array.isArray(state.tasks) ? state.tasks : []
  const cardId = String(t.review?.decisionCardId || '')
  if (tasks.some(x => x && x.owner === 'human' && x.status === 'open' && (x.parentTaskId === t.id || (cardId && x.id === cardId)))) return false
  return Number(t.effectiveAt) > 0 || doneTaskNoChangeNeeded(t)
}

/** 最近完成任务栏的一行：归纳标题、通俗结论与可点开的产物位置。 */
export function doneTaskRow(task, doneAt, state = null) {
  const t = task || {}
  const events = Array.isArray(t.events) ? t.events : []
  const verifiedEv = events.filter(e => e && e.type === 'verified').slice(-1)[0]
  const verified = !!(t.acceptedAt || verifiedEv)
  const effective = t.owner === 'human' ? false : (Number(t.effectiveAt) > 0 || (verified && !(Number(t.acceptedAt) > 0)))
  const acceptedBy = t.owner === 'human' ? '' : (t.acceptedBy === 'secretary' || t.acceptedBy === 'user' ? t.acceptedBy : (verifiedEv && verifiedEv.by === 'secretary' ? 'secretary' : (verified ? 'user' : '')))
  const rawComment = acceptedBy === 'secretary' ? (t.acceptNote || t.acceptComment || t.review?.verdict?.summary || t.review?.summary || verifiedEv?.why || '') : ''
  const comment = String(rawComment).replace(/\s+/g, ' ').trim().slice(0, 300)
  const conclusion = donePlainConclusion(t, state)
  const artifacts = doneArtifactsOf(t)
  const row = { id: t.id, title: doneDisplayTitle(t), doneAt, owner: t.owner || 'ai', flagText: t.flagText || '', accepted: t.owner === 'human' ? t.status === 'done' : verified, effective, acceptedBy, comment, presentationTier: String(t.presentationTier || 'queryable'), conclusion, artifacts }
  row.sourceMark = t.owner === 'human' ? '你已处理' : (acceptedBy === 'secretary' ? '秘书验收通过' : acceptedBy === 'user' ? '你验收通过' : '已验收')
  row.markTone = t.owner === 'human' ? 'is-human' : (acceptedBy === 'secretary' ? 'is-secretary' : 'is-you')
  row.report = doneReportOf(t, state, row)
  return row
}

const DONE_WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 把「更早完成」按本地自然日分组，日期倒序；每组带 date/label/weekday/count/rows。 */
export function doneEarlierDays(earlier) {
  const groups = new Map()
  for (const x of (earlier || [])) {
    const d = new Date(x.doneAt)
    const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    let g = groups.get(key)
    if (!g) { g = { date: key, label: (d.getMonth() + 1) + '月' + d.getDate() + '日', weekday: DONE_WEEKDAYS[d.getDay()], count: 0, rows: [] }; groups.set(key, g) }
    g.rows.push(x)
    g.count = g.rows.length
  }
  return [...groups.values()]
}

export function doneTasksByDay(state, now = Date.now()) {
  const date = now instanceof Date ? now : new Date(now)
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
  const rows = (state && Array.isArray(state.tasks) ? state.tasks : []).filter(t => t && doneTaskAdmissible(state, t)).map(t => ({ task: t, doneAt: taskDoneAt(t) })).filter(x => x.doneAt > 0).sort((a, b) => b.doneAt - a.doneAt)
  const today = rows.filter(x => x.doneAt >= start && x.doneAt < end)
  const earlier = rows.filter(x => x.doneAt < start)
  return { today, earlier, days: doneEarlierDays(earlier) }
}

export function snapshot(state) { return JSON.parse(JSON.stringify(state)) }

/** 判断一条已验收的 AI 任务是否明确属于某个项目（如 life-partner）：只认标题/说明/方案里的产品专有词，不按日期或 session 乱挂。 */
export const PROJECT_ATTRIBUTION_KEYWORDS = ['dsh-personal-agent', 'personal-agent', '人生搭子', 'life-partner', '速记本', '建议卡', '助理任务栏', '项目底稿', '状态屏', 'dsh-tools/skills/dsh-restart', 'dsh-restart skill', '派活 skill', '秘书', 'Worker 汇报', 'Worker 独立模型', '规则真实任务验证', '本地 HTML']
export function taskBelongsToProject(t, stream, keywords = PROJECT_ATTRIBUTION_KEYWORDS) {
  if (!t || !stream || t.owner === 'human' || !isTaskAccepted(t)) return false
  if (t.streamId) return t.streamId === stream.id
  const text = [t.title, t.detail, t.plan].filter(Boolean).join(' ')
  if (!text) return false
  if (stream.title === 'life-partner') return keywords.some(k => text.includes(k))
  return text.includes(String(stream.title || ''))
}

/** 归并条目的内容：同交付多条结论去重拼接 + 汇总紧凑改动文件；超长时由 fitAcceptDigest 截断而不是丢文件。 */
export function acceptGroupDigest(conclusions, files, limit = BRIEF_LIMITS.autoItem) {
  const parts = []
  for (const c of (conclusions || [])) { const v = String(c || '').replace(/\s+/g, ' ').trim(); if (v && !parts.includes(v)) parts.push(v) }
  const list = []
  for (const f of (files || [])) { const v = briefFileLabel(f); if (v && !list.includes(v)) list.push(v) }
  // 多条结论按「；」连接，取所有结论（每条本身 ≤120 字），截断到 limit
  const joined = parts.join('；')
  return fitAcceptDigest(joined, list, limit)
}

/** 存量已验收任务补挂项目 + 把之前没收进底稿的交付按组补写（幂等）；只动已验收任务，不挤掉手写决定与已采纳建议。 */
export function backfillProjectSediment(state, stream, options = {}) {
  if (!state || !stream) return { attached: [], groupsWritten: [], groupsSkipped: [], failed: [], versionBefore: 0, versionAfter: 0 }
  const before = ensureBrief(stream)
  const versionBefore = before.version
  const attached = []
  const groupsWritten = []
  const groupsSkipped = []
  const failed = []
  const now = Number(options.now) || Date.now()
  const tasks = (state.tasks || []).filter(t => t && t.owner !== 'human' && isTaskAccepted(t))
  if (options.attach !== false) {
    for (const t of tasks) {
      if (t.streamId === stream.id) continue
      if (!taskBelongsToProject(t, stream, options.keywords)) continue
      const prev = t.streamId || ''
      t.streamId = stream.id
      t.streamAssignedBy = 'backfill-project-sediment'
      t.streamAssignedAt = now
      addTaskEvent(state, t.id, 'stream-changed', { at: now, from: prev || null, to: stream.id, by: 'backfill-project-sediment', note: '存量已验收任务按标题/说明里的产品专有词补挂项目' })
      attached.push(t.id)
    }
  }
  const inProject = tasks.filter(t => t.streamId === stream.id && !(options.exclude || []).includes(t.id))
  const byKey = new Map()
  for (const t of inProject) {
    const k = acceptSedimentKeyOf(t)
    if (!byKey.has(k)) byKey.set(k, [])
    byKey.get(k).push(t)
  }
  for (const [k, groupTasks] of byKey) {
    const b = ensureBrief(stream)
    if ((b.decisions || []).some(d => d && d.key === k)) { groupsSkipped.push(k); continue }
    // 已结算过的任务（曾被写入、后被容量淘汰）不重复补写；只有从没结算过或底稿被回退到更早版本的才补。
    if (groupTasks.every(t => Number(t.briefSedimentedAt) > 0 && Number(b.version) >= Number(t.briefSedimentedVersion || 0))) { groupsSkipped.push(k); continue }
    try {
      const res = writeSedimentForTasks(state, stream, groupTasks, { at: Math.max(...groupTasks.map(t => Number(t.acceptedAt) || 0)) || now, replaceLegacy: options.replaceLegacy !== false })
      if (res && res.changed) groupsWritten.push(k)
      else groupsSkipped.push(k)
    } catch (error) { failed.push({ key: k, ids: groupTasks.map(t => t.id), error: String(error?.message || error).slice(0, 200) }) }
  }
  syncBriefLinks(state, ensureBrief(stream), stream)
  const after = ensureBrief(stream)
  return { attached, groupsWritten, groupsSkipped, failed, versionBefore, versionAfter: after.version, decisions: after.decisions.length, chars: briefChars(after), budget: BRIEF_LIMITS.totalChars }
}
