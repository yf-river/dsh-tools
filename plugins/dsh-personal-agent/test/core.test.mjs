import test from 'node:test'
import assert from 'node:assert/strict'
import { pickApprovalByText, localSecretaryReply } from '../index.js'
import { createSeed, ensureState, resolveDecision, parkDecision, acceptTask, rerunTask, approveApproval, rejectApproval, addLedger, addLedgerIfAbsent, pendingDecisions, pendingApprovals, expiredApprovals, inQuiet, gateState, isExpired, recOption, setNow } from '../lib/core.mjs'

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