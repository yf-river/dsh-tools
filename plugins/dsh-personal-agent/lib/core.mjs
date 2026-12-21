/** Pure state logic for dsh-personal-agent. Real wall-clock time; no simulated time, no demo data. */
import { createSeed } from './seed.mjs'

export { createSeed }

const pad2 = (n) => (n < 10 ? '0' : '') + n

function nowDate(state) { return state && state._now instanceof Date ? state._now : new Date() }
export function setNow(state, date) { Object.defineProperty(state, '_now', { value: date, configurable: true, enumerable: false }) }

function dayKeyOf(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) }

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
  if (!state.focus || typeof state.focus !== 'object') state.focus = { date: '', items: [] }
  if (!Array.isArray(state.focus.items)) state.focus.items = []
  if (typeof state.focus.date !== 'string') state.focus.date = ''
  if (state.activeTab === undefined) state.activeTab = 'chat'
  for (const t of state.tasks) ensureTaskShape(t)
  if (!Array.isArray(state.learningLog)) state.learningLog = []
  if (!Array.isArray(state.suggestions)) state.suggestions = []
  if (!Array.isArray(state.consultations)) state.consultations = []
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
    reason: entry.reason || '', evidence: entry.evidence || '', ref: entry.ref || '', defer: entry.defer || '', key: entry.key || ''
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
  return addLedgerIfAbsent(state, { ...entry, noCount: true, tier: entry.tier || 'inapp' })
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

export function acceptTask(state, t) {
  t.state = 'done'; t.flag = 'done'; t.flagText = '已完成'; t.sub = '已验收'; t.detail = '已验收通过。'
  addActionLedger(state, { key: 'accept:' + t.id, title: '你验收通过了「' + t.title + '」', source: '你的验收', reason: '你点了验收，任务移入已完成；刷新也不会重复执行。', evidence: '依据：任务 ' + t.id })
}

export function rerunTask(t) {
  t.state = 'doing'; t.flag = 'run'; t.flagText = '运行中'; t.sub = '重新执行中'; if (!t.detail) t.detail = '已重新交给 Worker 执行。'
  t.error = ''; t.currentActivity = ''; t.progress = []; t.retries = 0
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
  if (!s) { s = { id: 's' + Date.now() + Math.floor(Math.random() * 1000), title: name, goal: '', next: '', createdAt: nowDate(state).getTime() }; state.streams.push(s) }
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
    if (t && t.state === 'todo') { t.state = 'done'; t.flag = 'done'; t.flagText = '已完成'; t.sub = '已完成'; t.detail = t.detail || '已完成。' }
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
  return task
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

/** 创建一张「派给你的任务」：与 AI 任务同表，负责人是你。带建议、理由、选项与等待时间。 */
export function createHumanTask(state, input = {}) {
  const id = input.id || ('h' + Date.now() + Math.floor(Math.random() * 1000))
  const options = Array.isArray(input.options) && input.options.length
    ? input.options.slice(0, 4).map((o, i) => (typeof o === 'string' ? { label: o === 'accept' ? '同意' : o === 'later' ? '先放着' : o === 'reject' ? '不用' : o.slice(0, 30), value: o.slice(0, 40) } : { label: String(o.label || ('选项' + (i + 1))).slice(0, 30), value: String(o.value || ('v' + i)).slice(0, 40) }))
    : [{ label: '按建议办', value: 'accept' }, { label: '先放着', value: 'later' }]
  const recommend = options.some(o => o.value === input.recommend) ? input.recommend : options[0].value
  const now = input.at || Date.now()
  const task = {
    id, title: String(input.title || '需要你决定的事').slice(0, 120), owner: 'human', kind: TASK_KINDS.includes(input.kind) ? input.kind : 'decision',
    state: 'doing', flag: 'wait', flagText: '等你', sub: String(input.sub || '等你决定').slice(0, 160), detail: String(input.detail || '').slice(0, 600),
    status: 'open', options, recommend,
    reason: String(input.reason || '').slice(0, 400), deadline: String(input.deadline || '不急').slice(0, 40),
    suggestion: input.suggestion && typeof input.suggestion === 'object' ? input.suggestion : null,
    parentTaskId: input.parentTaskId || '', childIds: [], waiting: { on: null, since: 0, parentTaskId: '' },
    source: { adapter: input.sourceAdapter || 'dsh-session', ref: input.sourceRef || '', at: now },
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
      if (!parentFinished) { parent.flag = 'wait'; parent.flagText = '等你'; parent.sub = '等你回复：' + String(task.title).slice(0, 40); parent.waiting = { on: 'human', since: now, parentTaskId: '' } }
      else { parent.childIds = parent.childIds.filter(id => id !== task.id); parent.waiting = parent.waiting || { on: null, since: 0, parentTaskId: '' } }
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
  task.status = 'done'; task.answer = chosen.label; task.answeredAt = at
  task.state = 'done'; task.flag = 'done'; task.flagText = chosen.value === 'later' ? '先放着' : '已处理'
  task.sub = chosen.value === 'later' ? '先放着了；想起来再说' : ('你回了：' + chosen.label)
  addTaskEvent(state, task.id, 'answered', { at, value: chosen.value, label: chosen.label, key: 'answered' })
  let parent = null
  if (task.parentTaskId) {
    parent = state.tasks.find(x => x.id === task.parentTaskId)
    if (parent) {
      ensureTaskShape(parent)
      const pendingSiblings = parent.childIds.map(id => state.tasks.find(x => x.id === id)).filter(c => c && c.owner === 'human' && c.status === 'open')
      parent.waiting = { on: pendingSiblings.length ? 'human' : 'worker', since: at, parentTaskId: '' }
      addTaskEvent(state, parent.id, 'resumed', { at, answerFrom: task.id, answer: chosen.label, key: 'resumed:' + task.id })
      if (chosen.value !== 'later' && parent.state === 'shelved') {
        parent.state = 'doing'; parent.flag = 'run'; parent.flagText = '继续中'; parent.sub = '你已回复，继续执行'
      }
      if (chosen.value !== 'later' && parent.state !== 'done') {
        parent.state = 'doing'; parent.flag = 'run'; parent.flagText = '运行中'; parent.sub = '你已回复，正在继续'; parent.error = ''
      }
    }
  }
  return { task, parent, answer: chosen }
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

export function snapshot(state) { return JSON.parse(JSON.stringify(state)) }