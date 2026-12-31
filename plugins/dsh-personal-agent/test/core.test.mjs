import test from 'node:test'
import assert from 'node:assert/strict'
import { pickApprovalByText, localSecretaryReply } from '../index.js'
import { createSeed, ensureState, resolveDecision, parkDecision, acceptTask, acceptTaskGroup, rerunTask, approveApproval, rejectApproval, addLedger, addLedgerIfAbsent, pendingDecisions, pendingApprovals, expiredApprovals, inQuiet, gateState, isExpired, recOption, setNow, taskDoneAt, doneTasksByDay, doneEarlierDays, doneTaskRow, deliveryKeyOf, deliveryTasksOf, isTaskAccepted, isTaskEffective, taskLifecycle, effectHintOf, buildAcceptanceNotice, markTaskEffective, markDeliveryEffective, resetAcceptance, acceptReady, reconcileBatchedFollowers } from '../lib/core.mjs'

const at = (h, m = 0) => new Date(2026, 11, 18, h, m, 0)

test('fresh state is empty and real: no demo tasks, decisions or gate rows', () => {
  const s = createSeed()
  assert.equal(s.tasks.length, 0)
  assert.equal(s.decisions.length, 0)
  assert.equal(s.gate.length, 0)
  assert.equal(s.chat.length, 0)
  assert.equal(s.version, 2)
  for (const k of ['nowHour', 'nowMin', 'baseDate', 'simDayOffset', 'routines', 'memories', 'preferences']) assert.equal(k in s, false)
})

test('quiet hours wrap midnight using wall clock', () => {
  const s = createSeed()
  setNow(s, at(23)); assert.equal(inQuiet(s), true)
  setNow(s, at(7)); assert.equal(inQuiet(s), true)
  setNow(s, at(8)); assert.equal(inQuiet(s), false)
  setNow(s, at(12)); assert.equal(inQuiet(s), false)
})

test('daily limit holds notifications and rolls over at midnight', () => {
  const s = createSeed()
  s.gateSettings.dailyLimit = 3
  setNow(s, at(10))
  for (let i = 0; i < 3; i++) addLedger(s, { title: 't' + i, tier: 'now', status: 'delivered' })
  assert.equal(gateState(s).overDaily, true)
  addLedger(s, { title: 'overflow', tier: 'now', status: 'delivered' })
  assert.equal(s.nowDelivered, 3) // not counted past the cap
  setNow(s, new Date(2026, 11, 19, 9))
  assert.equal(gateState(s).overDaily, false)
  assert.equal(s.nowDelivered, 0)
})

test('resolveDecision resumes a real task and only writes one ledger entry', () => {
  const s = createSeed()
  s.tasks.push({ id: 't1', title: '真实任务', state: 'doing', flag: 'wait', flagText: '等你', sub: '', detail: '' })
  s.decisions.push({ id: 'd1', title: '选哪个？', options: [{ label: '留给自己', value: 'no' }, { label: '约见', value: 'yes' }], recommend: 'no', scope: '行程', category: '行程', status: 'open', taskId: 't1' })
  const d = s.decisions[0]
  resolveDecision(s, d.id, recOption(d).value)
  assert.equal(d.status, 'resolved')
  assert.equal(s.tasks[0].state, 'doing'); assert.equal(s.tasks[0].flag, 'run')
  resolveDecision(s, d.id, recOption(d).value)
  assert.equal(s.gate.filter(g => g.key === 'choice:d1').length, 1)
})

test('decisions never write local memories or preferences', () => {
  const s = createSeed()
  s.decisions.push({ id: 'd1', title: 'x', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], recommend: 'a', scope: 'x', category: 'x', status: 'open', taskId: null })
  resolveDecision(s, 'd1', 'a')
  assert.equal('memories' in s, false)
  assert.equal('preferences' in s, false)
})

test('parking a decision shelves its task', () => {
  const s = createSeed()
  s.tasks.push({ id: 't1', title: '真实任务', state: 'doing', flag: 'wait', flagText: '等你', sub: '', detail: '' })
  s.decisions.push({ id: 'd1', title: 'x', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], recommend: 'a', status: 'open', taskId: 't1' })
  parkDecision(s, 'd1')
  assert.equal(s.decisions[0].status, 'parked')
  assert.equal(s.tasks[0].state, 'shelved')
})

test('approval expiry follows real wall clock; approve is idempotent', () => {
  const s = createSeed()
  const a = { id: 'a1', title: '发邮件', state: 'pending', expiresAt: new Date(2026, 11, 18, 18).toISOString() }
  s.approvals.push(a)
  setNow(s, at(17)); assert.equal(isExpired(s, a), false); assert.equal(pendingApprovals(s).length, 1)
  setNow(s, at(18)); assert.equal(isExpired(s, a), true); assert.equal(pendingApprovals(s).length, 0); assert.equal(expiredApprovals(s).length, 1)
  assert.equal(approveApproval(s, a), false)
  setNow(s, at(17)); assert.equal(approveApproval(s, a), true); assert.equal(a.state, '已批准')
  assert.equal(s.gate.filter(g => g.key === 'approve:a1').length, 1)
  approveApproval(s, a); assert.equal(s.gate.filter(g => g.key === 'approve:a1').length, 1)
  rejectApproval(s, a); assert.equal(a.state, '已批准') // rejecting an approved action does nothing
})

test('accept task moves to done with one ledger entry', () => {
  const s = createSeed()
  const t = { id: 't2', title: '拼好的报告', state: 'doing', flag: 'done', flagText: '待验收', sub: '', detail: '' }
  s.tasks.push(t)
  acceptTask(s, t); assert.equal(t.state, 'done')
  acceptTask(s, t)
  assert.equal(s.gate.filter(g => g.key === 'accept:t2').length, 1)
})

test('state roundtrip via ensureState', () => {
  const s = ensureState(JSON.parse(JSON.stringify(createSeed())))
  assert.equal(s.decisions.length, 0)
  assert.equal(ensureState(null).tasks.length, 0)
  const legacy = { baseDate: '2026-12-18', simDayOffset: 2, tasks: [{ id: 't1' }], decisions: [], gate: [] }
  const e = ensureState(legacy)
  assert.equal(e.tasks.length, 1) // old fields kept out of the new shape; state version migration drops it at load time
})

test('user actions do not consume the daily now budget', () => {
  const s = createSeed()
  setNow(s, at(10))
  const before = s.nowDelivered
  resolveDecision(s, 'missing', 'x')
  assert.equal(s.nowDelivered, before)
  const row = addLedgerIfAbsent(s, { title: '你点了验收', tier: 'inapp', noCount: true, key: 'k1' })
  assert.equal(row !== null, true)
  assert.equal(s.nowDelivered, before)
  assert.equal(addLedgerIfAbsent(s, { title: '你点了验收', tier: 'inapp', noCount: true, key: 'k1' }), null)
})

test('approval created in chat gets a real ISO expiry', () => {
  const s = createSeed()
  s.approvals.push({ id: 'a1', title: '发送周报邮件给 3 位协作同事', state: 'pending', expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(), payload: [] })
  assert.equal(pickApprovalByText(s, '批准吧'), s.approvals[0]) // only one, ambiguous wording still resolves it
  const reply = localSecretaryReply(s, '批准发送周报邮件')
  assert.equal(s.approvals[0].state, '已批准')
  assert.equal(reply.reply.includes('批准了'), true)
})

test('chat reject works and names the approval', () => {
  const s = createSeed()
  s.approvals.push({ id: 'a1', title: '发送周报邮件给 3 位协作同事', state: 'pending', expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(), payload: [] })
  s.approvals.push({ id: 'a2', title: '提交青年人才住房补贴预申请', state: 'pending', expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(), payload: [] })
  assert.equal(pickApprovalByText(s, '批准吧'), undefined)
  localSecretaryReply(s, '驳回发送周报邮件')
  assert.equal(s.approvals[0].state, '已驳回')
  assert.equal(s.approvals[1].state, 'pending')
})

test('按建议办 picks a pending decision and resumes its task', () => {
  const s = createSeed()
  s.tasks.push({ id: 't1', title: '真实任务', state: 'doing', flag: 'wait', flagText: '等你', sub: '', detail: '' })
  s.decisions.push({ id: 'd1', title: '选哪个？', options: [{ label: '留给自己', value: 'no' }, { label: '约见', value: 'yes' }], recommend: 'no', reason: '没约过', status: 'open', taskId: 't1' })
  const reply = localSecretaryReply(s, '按建议办')
  assert.equal(s.decisions[0].status, 'resolved')
  assert.equal(reply.reply.includes('留给自己'), true)
})

test('bare 验收通过 with several pending tasks asks which one instead of accepting the oldest', () => {
  const s = createSeed()
  s.tasks.push({ id: 't-old', title: '旧验证任务', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', events: [] })
  s.tasks.push({ id: 't-new', title: '文案修改', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', events: [] })
  const reply = localSecretaryReply(s, '验收通过')
  assert.equal(reply.acceptedIds, undefined)
  assert.match(reply.reply, /哪一件/)
  assert.equal(s.tasks[0].state, 'doing')
  assert.equal(s.tasks[1].state, 'doing')
  const named = localSecretaryReply(s, '验收通过：文案修改')
  assert.deepEqual(named.acceptedIds, ['t-new'])
  assert.equal(s.tasks[0].flagText, '待验收')
})

test('rerun clears prior error, progress and retry budget', () => {
  const task = { id: 't1', title: 'x', state: 'doing', flag: 'wait', flagText: '出错了', error: 'boom', progress: [{ at: 1, text: 'x' }], retries: 1, currentActivity: 'x', detail: '原任务' }
  rerunTask(task)
  assert.equal(task.flag, 'run')
  assert.equal(task.flagText, '运行中')
  assert.equal(task.error, '')
  assert.equal(task.retries, 0)
  assert.equal(task.progress.length, 0)
  assert.equal(task.currentActivity, '')
  assert.equal(task.detail, '原任务')
})

test('recent completed tasks: only today by local natural day, earlier folded separately, newest first', () => {
  const s = createSeed()
  const now = new Date(2026, 11, 22, 11, 30, 0).getTime()
  s.tasks.push({ id: 'today-early', title: '今天早上完成', state: 'done', flag: 'done', owner: 'ai', createdAt: new Date(2026, 11, 22, 0, 5).getTime(), acceptedAt: new Date(2026, 11, 22, 0, 10).getTime(), effectiveAt: new Date(2026, 11, 22, 0, 10).getTime(), events: [{ type: 'verified', at: new Date(2026, 11, 22, 0, 10).getTime() }] })
  s.tasks.push({ id: 'today-late', title: '刚刚完成', state: 'done', flag: 'done', owner: 'ai', createdAt: new Date(2026, 11, 21, 23, 0).getTime(), acceptedAt: new Date(2026, 11, 22, 11, 20).getTime(), effectiveAt: new Date(2026, 11, 22, 11, 25).getTime() })
  s.tasks.push({ id: 'yesterday', title: '昨天完成', state: 'done', flag: 'done', owner: 'ai', createdAt: new Date(2026, 11, 20, 10, 0).getTime(), acceptedAt: new Date(2026, 11, 21, 23, 59).getTime(), effectiveAt: new Date(2026, 11, 21, 23, 59).getTime(), finishedAt: new Date(2026, 11, 21, 23, 59).getTime(), updatedAt: new Date(2026, 11, 22, 9, 0).getTime() })
  s.tasks.push({ id: 'doing', title: '还在做', state: 'doing', flag: 'done', owner: 'ai', createdAt: now, finishedAt: now })
  const g = doneTasksByDay(s, now)
  assert.deepEqual(g.today.map(x => x.task.id), ['today-late', 'today-early'])
  assert.deepEqual(g.earlier.map(x => x.task.id), ['yesterday'])
  assert.equal(taskDoneAt(s.tasks.find(t => t.id === 'today-early')), new Date(2026, 11, 22, 0, 10).getTime())
  assert.equal(taskDoneAt(s.tasks.find(t => t.id === 'yesterday')), new Date(2026, 11, 21, 23, 59).getTime())
})

test('recent completed tasks: earlier tasks group by local natural day, newest day first, count per day', () => {
  const s = createSeed()
  const now = new Date(2026, 11, 28, 15, 0, 0).getTime()
  const mk = (id, ts) => ({ id, title: id, state: 'done', flag: 'done', owner: 'ai', acceptedAt: ts, effectiveAt: ts })
  s.tasks.push(mk('today-a', new Date(2026, 11, 28, 0, 1).getTime()))
  s.tasks.push(mk('today-b', new Date(2026, 11, 28, 13, 0).getTime()))
  s.tasks.push(mk('y-early', new Date(2026, 11, 27, 0, 5).getTime()))
  s.tasks.push(mk('y-late', new Date(2026, 11, 27, 23, 55).getTime()))
  s.tasks.push(mk('dby', new Date(2026, 11, 26, 18, 0).getTime()))
  const g = doneTasksByDay(s, now)
  assert.equal(g.today.length, 2)
  assert.equal(g.earlier.length, 3)
  assert.deepEqual(g.days.map(d => [d.date, d.label, d.weekday, d.count]), [
    ['2026-12-27', '12月27日', '周日', 2],
    ['2026-12-26', '12月26日', '周六', 1],
  ])
  assert.deepEqual(g.days[0].rows.map(x => x.task.id), ['y-late', 'y-early'])
  assert.deepEqual(g.days[1].rows.map(x => x.task.id), ['dby'])
  assert.deepEqual(doneEarlierDays([]), [])
  const noToday = createSeed()
  noToday.tasks.push(mk('old', new Date(2026, 11, 20, 9, 0).getTime()))
  const g2 = doneTasksByDay(noToday, now)
  assert.equal(g2.today.length, 0)
  assert.deepEqual(g2.days.map(d => d.date), ['2026-12-20'])
})

test('acceptTask records acceptedAt once and rerun clears it', () => {
  const s = createSeed()
  setNow(s, new Date(2026, 11, 22, 10, 0, 0))
  const t = { id: 't1', title: '验收测试', state: 'doing', flag: 'done', owner: 'ai', events: [] }
  s.tasks.push(t)
  acceptTask(s, t)
  assert.equal(t.acceptedAt, new Date(2026, 11, 22, 10, 0, 0).getTime())
  const first = t.acceptedAt
  setNow(s, new Date(2026, 11, 22, 10, 5, 0))
  acceptTask(s, t)
  assert.equal(t.acceptedAt, first)
  rerunTask(t)
  assert.equal(t.acceptedAt, undefined)
  assert.equal(t.state, 'doing')
})

test('doneTaskRow separates manual vs secretary acceptance and carries secretary comment', () => {
  const s = createSeed(); setNow(s, new Date(2026, 11, 22, 10, 0, 0))
  const sec = { id: 't-sec', title: '秘书验收', state: 'doing', flag: 'done', owner: 'ai', events: [] }
  s.tasks.push(sec)
  acceptTask(s, sec, { by: 'secretary', basis: 'r1', confidence: 'high', risk: 'low', why: '实测通过，可以收尾' })
  assert.equal(sec.acceptNote, '实测通过，可以收尾')
  const secRow = doneTaskRow(sec, sec.acceptedAt)
  assert.equal(secRow.acceptedBy, 'secretary')
  assert.equal(secRow.accepted, true)
  assert.equal(secRow.effective, false)
  assert.equal(secRow.comment, '实测通过，可以收尾')
  const man = { id: 't-man', title: '人工验收', state: 'doing', flag: 'done', owner: 'ai', events: [] }
  s.tasks.push(man)
  acceptTask(s, man, { by: 'user' })
  assert.equal(man.acceptNote, undefined)
  const manRow = doneTaskRow(man, man.acceptedAt)
  assert.equal(manRow.acceptedBy, 'user')
  assert.equal(manRow.comment, '')
  assert.equal(doneTaskRow({ id: 'h', title: '人选了方案', owner: 'human', state: 'done', status: 'done' }, 1).acceptedBy, '')
})

test('legacy secretary-verified task without acceptNote falls back to review summary/why', () => {
  const legacy = { id: 't-old', title: '旧验收', state: 'done', owner: 'ai', acceptedAt: 100, acceptedBy: 'secretary', review: { state: 'accepted', summary: '', verdict: { summary: '核对通过可收尾', why: '同类先例' } }, events: [{ type: 'verified', by: 'secretary', why: '事件里的原因' }] }
  const row = doneTaskRow(legacy, 100)
  assert.equal(row.acceptedBy, 'secretary')
  assert.equal(row.comment, '核对通过可收尾')
  const longNote = { id: 't-long', title: '长批语', state: 'done', owner: 'ai', acceptedAt: 100, acceptedBy: 'secretary', acceptNote: '很长的批语'.repeat(100), events: [] }
  assert.equal(doneTaskRow(longNote, 100).comment.length, 300)
})

test('human answered tasks count as completed today too', () => {
  const s = createSeed()
  s.tasks.push({ id: 'h1', title: '选了方案', owner: 'human', status: 'done', answerValue: 'accept', events: [{ type: 'answered', at: new Date(2026, 11, 22, 9, 0).getTime(), value: 'accept' }] })
  const g = doneTasksByDay(s, new Date(2026, 11, 22, 12, 0))
  assert.equal(g.today.length, 1)
  assert.equal(g.today[0].doneAt, new Date(2026, 11, 22, 9, 0).getTime())
})

test('recent completed tasks: accepted-but-not-effective tasks stay out until marked effective', () => {
  const s = createSeed(); setNow(s, new Date(2026, 11, 28, 10, 0, 0))
  const todayAccepted = { id: 'acc-today', title: '今天验收待生效', state: 'doing', flag: 'done', owner: 'ai', events: [] }
  const oldAccepted = { id: 'acc-old', title: '昨天验收待生效', state: 'done', flag: 'done', owner: 'ai', acceptedAt: new Date(2026, 11, 27, 12, 0).getTime(), acceptedBy: 'secretary', events: [{ type: 'verified', at: new Date(2026, 11, 27, 12, 0).getTime() }] }
  const legacyVerified = { id: 'legacy-verified', title: '旧流程仅 verified', state: 'done', flag: 'done', owner: 'ai', events: [{ type: 'verified', at: new Date(2026, 11, 28, 9, 0).getTime() }] }
  const plainDone = { id: 'plain-done', title: '未验收直接完成', state: 'done', flag: 'done', owner: 'ai', finishedAt: new Date(2026, 11, 28, 8, 0).getTime(), events: [] }
  const humanTask = { id: 'human-done', title: '人选了方案', owner: 'human', status: 'done', answerValue: 'accept', events: [{ type: 'answered', at: new Date(2026, 11, 28, 7, 0).getTime(), value: 'accept' }] }
  s.tasks.push(todayAccepted, oldAccepted, legacyVerified, plainDone, humanTask)
  acceptTask(s, todayAccepted, { by: 'secretary', why: '核对通过' })
  const now = new Date(2026, 11, 28, 16, 0, 0).getTime()
  const g = doneTasksByDay(s, now)
  assert.equal(isTaskAccepted(todayAccepted), true)
  assert.equal(isTaskEffective(todayAccepted), false)
  assert.ok(!g.today.some(x => x.task.id === 'acc-today'))
  assert.ok(!g.earlier.some(x => x.task.id === 'acc-old'))
  assert.ok(!g.days.some(d => d.rows.some(x => x.task.id === 'acc-old')))
  assert.deepEqual(g.today.map(x => x.task.id), ['human-done'])
  assert.ok(!g.today.some(x => x.task.id === 'legacy-verified'))
  assert.ok(!g.today.some(x => x.task.id === 'plain-done'))
  assert.ok(!g.earlier.some(x => x.task.id === 'acc-today'))
  markTaskEffective(s, todayAccepted, { evidence: '生产 8080 已加载新代码', method: 'restart' })
  const after = doneTasksByDay(s, now)
  assert.equal(after.today[0].task.id, 'acc-today')
  assert.equal(doneTaskRow(todayAccepted, after.today[0].doneAt).effective, true)
  assert.equal(doneTaskRow(oldAccepted, oldAccepted.acceptedAt).effective, false)
})

test('doneStatusOf labels secretary-accepted rows as awaiting effect until effective', async () => {
  const fs = await import('node:fs')
  const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(src, /秘书验收通过 · 待生效/)
  assert.match(src, /秘书验收通过 · 已生效/)
})

test('accepting marks accepted but not effective until the secretary confirms production', () => {
  const s = createSeed(); setNow(s, new Date(2026, 11, 22, 10, 0, 0))
  const t = { id: 't1', title: '拆验收和生效', state: 'doing', flag: 'done', owner: 'ai', report: '已热加载，8081 验证通过', events: [] }
  s.tasks.push(t)
  assert.equal(taskLifecycle(t).stuckAt, '验收')
  acceptTask(s, t)
  assert.equal(isTaskAccepted(t), true)
  assert.equal(isTaskEffective(t), false)
  assert.equal(taskLifecycle(t).stuckAt, '生效')
  assert.equal(taskLifecycle(t).label, '已验收 · 待生效')
  assert.equal(t.flagText, '已验收')
  assert.equal(markTaskEffective(s, t, {}), null)
  markTaskEffective(s, t, { evidence: '8080 进程已重启并加载新代码', method: 'restart' })
  assert.equal(isTaskEffective(t), true)
  assert.equal(taskLifecycle(t).stage, 'effective')
  assert.equal(t.flagText, '已生效')
  assert.ok(t.events.some(e => e.type === 'effective'))
})

test('effective mark is idempotent and cannot apply to an unaccepted task', () => {
  const s = createSeed(); setNow(s, new Date(2026, 11, 22, 10, 0, 0))
  const t = { id: 't1', title: '校验', state: 'doing', flag: 'done', owner: 'ai', events: [] }
  s.tasks.push(t)
  assert.equal(markDeliveryEffective(s, t, { evidence: 'x' }).reason, 'not-accepted')
  acceptTask(s, t)
  markTaskEffective(s, t, { evidence: '生产已加载', method: 'hot-reload' })
  const first = t.effectiveAt
  setNow(s, new Date(2026, 11, 22, 11, 0, 0))
  assert.equal(markTaskEffective(s, t, { evidence: '再次核对', method: 'restart' }).effectiveAt, first)
  assert.equal(s.gate.filter(g => g.key === 'effective:t1').length, 1)
  rerunTask(t)
  assert.equal(t.acceptedAt, undefined); assert.equal(t.effectiveAt, undefined); assert.equal(isTaskAccepted(t), false)
})

test('merged acceptance groups same-delivery tasks and keeps legacy tasks separate', () => {
  const s = createSeed(); setNow(s, new Date(2026, 11, 22, 10, 0, 0))
  const a = { id: 'a', title: '交付A-1', deliveryId: 'd1', state: 'doing', flag: 'done', owner: 'ai', events: [] }
  const b = { id: 'b', title: '交付A-2', deliveryId: 'd1', state: 'doing', flag: 'done', owner: 'ai', events: [] }
  const c = { id: 'c', title: '交付B', deliveryId: 'd2', state: 'doing', flag: 'done', owner: 'ai', events: [] }
  const old = { id: 'o', title: '旧任务', state: 'doing', flag: 'done', owner: 'ai', events: [] }
  s.tasks.push(a, b, c, old)
  assert.equal(deliveryKeyOf(a), 'd1'); assert.equal(deliveryKeyOf(old), 'task:o')
  assert.deepEqual(deliveryTasksOf(s, a).map(t => t.id), ['a', 'b'])
  const res = acceptTaskGroup(s, a)
  assert.deepEqual(res.accepted.map(t => t.id), ['a', 'b'])
  assert.equal(isTaskAccepted(a), true); assert.equal(isTaskAccepted(b), true)
  assert.equal(c.state, 'doing'); assert.equal(isTaskAccepted(c), false)
  const resC = acceptTaskGroup(s, c)
  assert.deepEqual(resC.accepted.map(t => t.id), ['c'])
  const resOld = acceptTaskGroup(s, old)
  assert.deepEqual(resOld.accepted.map(t => t.id), ['o'])
})

test('acceptance notice carries task titles, report summary, effect hint, and is idempotent by key', () => {
  const s = createSeed(); setNow(s, new Date(2026, 11, 22, 10, 0, 0))
  const a = { id: 'a', title: '热加载改动', deliveryId: 'd1', state: 'doing', flag: 'done', owner: 'ai', report: '已热加载，现有会话不需要重启', events: [] }
  const b = { id: 'b', title: '重启改动', deliveryId: 'd1', state: 'doing', flag: 'done', owner: 'ai', report: '需要启用插件并重启生产后生效', events: [] }
  s.tasks.push(a, b)
  acceptTaskGroup(s, a)
  const notice = buildAcceptanceNotice(s, [a, b])
  assert.match(notice.text, /热加载改动/); assert.match(notice.text, /已热加载/); assert.match(notice.text, /需要启用插件或重启生产/)
  assert.match(notice.text, /汇报摘要：已热加载/); assert.match(notice.text, /是否已热加载：是/); assert.match(notice.text, /是否已热加载：否/)
  assert.deepEqual(notice.taskIds, ['a', 'b'])
  assert.equal(notice.requestId, 'pa-accept-a-b-' + a.acceptedAt)
  assert.equal(effectHintOf({ report: '不用处理' }).method, 'no-change')
  assert.equal(effectHintOf({ report: '目前看不清' }).method, 'unknown')
  assert.equal(effectHintOf({ report: '不得自行对 8080 热应用或声称已热加载生效；本轮未对 8080 热应用/重启，待秘书统一安排重载/生效' }).hotReloaded, false)
  assert.equal(effectHintOf({ report: '交回秘书统一安排 8080 重载' }).method, 'restart-or-enable')
})

test('legacy verified tasks without acceptedAt are treated as effective for compatibility', () => {
  const t = { id: 'old', owner: 'ai', state: 'done', flag: 'done', events: [{ type: 'verified', at: 1 }] }
  assert.equal(isTaskAccepted(t), true)
  assert.equal(isTaskEffective(t), true)
  const human = { id: 'h', owner: 'human', state: 'done', flag: 'done', events: [{ type: 'verified' }] }
  assert.equal(isTaskAccepted(human), false)
  assert.equal(taskLifecycle(human).stage, '')
})
test('acceptReady includes batched followers and accepting the lead accepts them with the same review result', () => {
  const s = createSeed(); setNow(s, new Date(2026, 11, 28, 19, 0, 0))
  const lead = { id: 'lead', title: '计时需求补充', deliveryId: 'd1', owner: 'ai', state: 'doing', flag: 'run', flagText: '秘书复核中', finishedAt: 30, report: 'lead 汇报', review: { id: 'lead:30', state: 'notified', batch: ['follower', 'lead'] }, events: [] }
  const follower = { id: 'follower', title: '计时修复', deliveryId: 'd1', owner: 'ai', state: 'doing', flag: 'run', flagText: '随交付复核中', finishedAt: 20, report: 'follower 汇报', review: { id: 'follower:20', state: 'batched', batchLead: 'lead' }, events: [] }
  s.tasks.push(lead, follower)
  assert.equal(acceptReady(follower), true)
  assert.equal(acceptReady(lead), true)
  const res = acceptTaskGroup(s, lead, { by: 'secretary', why: '证据齐全' })
  assert.deepEqual(res.accepted.map(t => t.id).sort(), ['follower', 'lead'])
  for (const t of [lead, follower]) {
    assert.equal(t.state, 'done'); assert.equal(t.flag, 'done'); assert.equal(t.flagText, '已验收')
    assert.equal(t.acceptedBy, 'secretary'); assert.equal(t.review.state, 'accepted')
    assert.ok(t.acceptedAt > 0)
  }
  assert.equal(follower.finishedAt, 20); assert.equal(follower.report, 'follower 汇报')
  assert.equal(follower.acceptedAt, lead.acceptedAt)
  const again = acceptTaskGroup(s, lead, { by: 'secretary' })
  assert.deepEqual(again.accepted, [])
})

test('reconcileBatchedFollowers releases or accepts stranded followers and leaves active review untouched', () => {
  const mk = (review, state = 'doing') => ({ id: 'lead', title: 'lead', deliveryId: 'd1', owner: 'ai', state, flag: 'done', flagText: '待验收', finishedAt: 1, acceptedAt: state === 'done' ? 123 : 0, acceptedBy: state === 'done' ? 'secretary' : '', review, events: [] })
  const make = (lead) => {
    const s = createSeed()
    const follower = { id: 'f', title: 'f', deliveryId: 'd1', owner: 'ai', state: 'doing', flag: 'run', flagText: '随交付复核中', finishedAt: 222, report: '原始汇报', review: { id: 'f:222', state: 'batched', batchLead: 'lead' }, events: [] }
    s.tasks.push(lead, follower)
    return { s, follower, lead }
  }
  let x = make(mk({ state: 'pending' }))
  assert.equal(reconcileBatchedFollowers(x.s), 0); assert.equal(x.follower.review.state, 'batched'); assert.equal(x.follower.flagText, '随交付复核中')
  x = make(mk({ state: 'notified' }))
  assert.equal(reconcileBatchedFollowers(x.s), 0); assert.equal(x.follower.review.state, 'batched')
  x = make(mk({ state: 'accepted' }, 'done')); x.lead.acceptedAt = 456
  assert.equal(reconcileBatchedFollowers(x.s), 1)
  assert.equal(x.follower.state, 'done'); assert.equal(x.follower.flagText, '已验收'); assert.equal(x.follower.acceptedBy, 'secretary'); assert.equal(x.follower.review.state, 'accepted'); assert.equal(x.follower.acceptedAt, 456)
  assert.equal(x.follower.finishedAt, 222); assert.equal(x.follower.report, '原始汇报')
  assert.equal(reconcileBatchedFollowers(x.s), 0)
  x = make(mk({ state: 'skipped' }, 'doing'))
  assert.equal(reconcileBatchedFollowers(x.s), 1)
  assert.equal(x.follower.review.state, 'skipped'); assert.equal(x.follower.flag, 'done'); assert.equal(x.follower.flagText, '待验收'); assert.equal(x.follower.acceptedAt, undefined)
  assert.equal(x.follower.finishedAt, 222); assert.equal(x.follower.report, '原始汇报')
  assert.equal(reconcileBatchedFollowers(x.s), 0)
})
