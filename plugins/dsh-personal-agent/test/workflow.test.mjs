import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed, ensureState, setNow, ensureStream, streamOf, processWaits } from '../lib/core.mjs'
import { localSecretaryReply } from '../index.js'
const at = (h, m = 0) => new Date(2026, 11, 18, h, m, 0)
test('ensureState backfills streams on old v2 state', () => {
  const old = { version: 2, gateSettings: { quietStart: 22, quietEnd: 8, cooldownMin: 5, dailyLimit: 12 }, tasks: [{ id: 't1', title: 'x', state: 'todo', flag: 'wait', flagText: '待办' }], decisions: [], approvals: [], gate: [], chat: [], handled: [] }
  const s = ensureState(old)
  assert.deepEqual(s.streams, [])
  assert.equal(s.tasks[0].title, 'x')
  assert.equal(createSeed().streams.length, 0)
})
test('ensureStream matches trimmed title exactly and creates once', () => {
  const s = createSeed()
  const a = ensureStream(s, '  DSH token 优化 '); assert.equal(a.title, 'DSH token 优化'); assert.equal(streamOf(s, a.id), a)
  const b = ensureStream(s, 'DSH token 优化'); assert.equal(b.id, a.id); assert.equal(s.streams.length, 1)
  const c = ensureStream(s, 'DSH token 优化二期'); assert.notEqual(c.id, a.id); assert.equal(s.streams.length, 2)
  assert.equal(ensureStream(s, '   '), null)
})
test('processWaits turns due wait tasks into 到点复查 with one in-app ledger entry', () => {
  const s = createSeed(); setNow(s, at(10))
  s.tasks.push({ id: 't1', title: '等环境', state: 'doing', flag: 'wait', flagText: '等外部', sub: '在等：环境恢复', waitFor: '环境恢复', waitAt: at(9).getTime() })
  s.tasks.push({ id: 't2', title: '还没到点', state: 'doing', flag: 'wait', flagText: '等外部', sub: '在等：评审', waitFor: '评审', waitAt: at(12).getTime() })
  processWaits(s)
  assert.equal(s.tasks[0].flagText, '到点复查'); assert.equal(s.tasks[0].flag, 'run'); assert.equal(s.tasks[0].waitAt, undefined)
  assert.equal(s.tasks[1].flagText, '等外部'); assert.equal(s.gate.length, 1); assert.equal(s.gate[0].tier, 'inapp')
  assert.equal(s.nowDelivered, 0)
  processWaits(s); assert.equal(s.gate.length, 1)
})
test('local quick reply answers 今天先做什么 and 有哪些主线 without a model', () => {
  const s = createSeed(); setNow(s, at(10))
  const st = ensureStream(s, 'CWE'); s.tasks.push({ id: 't1', title: '挂到 CWE 的任务', owner: 'ai', state: 'doing', streamId: st.id, createdAt: at(10), events: [] })
  const r0 = localSecretaryReply(s, '今天先做什么？'); assert.ok(r0 && !r0.reply.includes('整理提示词差异') && !r0.reply.includes('项目下一步'))
  const r1 = localSecretaryReply(s, '今天先做什么'); assert.ok(r1 && !r1.reply.includes('整理提示词差异'))
  const r2 = localSecretaryReply(s, '有哪些主线'); assert.ok(r2.reply.includes('CWE'))
})