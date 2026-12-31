import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed, ensureTaskShape, addConversationDecision, conversationDecisionsOf, latestConversationDecision, conversationDecisionNoticeLines, buildReviewNotice, normalizeConversationDecision } from '../lib/core.mjs'
import { stateDigest } from '../index.js'
import { readFileSync } from 'node:fs'
const INDEX = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

const card = { what: '补事实账本', problem: '判官拿作废口径审', definitionOfDone: '复核材料含最终口径', boundary: '不改判官提示词', verification: '单测与 8081 核对', decisions: '没有', assumptions: '事实账本仍是插件 state' }

function task(extra = {}) {
  return { id: 't1', title: '补事实账本', owner: 'ai', state: 'doing', flag: 'done', detail: '只补账本', card, events: [], createdAt: 1, ...extra }
}

test('conversation decision ledger is structured, sorted, key-idempotent and records a task event', () => {
  const s = createSeed()
  s.tasks.push(task())
  const first = addConversationDecision(s, 't1', { at: 2000, source: '任务卡确认', text: '初始口径：要做什么：补事实账本', quote: '可以，就这么办', by: 'user' })
  assert.ok(first)
  assert.equal(normalizeConversationDecision({ text: '', quote: '' }), null)
  assert.equal(addConversationDecision(s, 't1', { at: 9000, source: '任务卡确认', text: '初始口径：要做什么：补事实账本', quote: '可以，就这么办' }), null)
  const second = addConversationDecision(s, 't1', { at: 1000, source: '用户明确口径', text: '按证据齐不返工', quote: '按证据齐不返工，保留 4000', by: 'user' })
  const third = addConversationDecision(s, 't1', { at: 3000, source: '决策卡答复', text: '最终按原样重放改同构新任务', quote: '原样重放改同构新任务', by: 'user' })
  assert.equal(s.tasks[0].conversationDecisions.length, 3)
  assert.deepEqual(conversationDecisionsOf(s.tasks[0]).map(x => x.at), [1000, 2000, 3000])
  assert.equal(latestConversationDecision(s.tasks[0]).text, '最终按原样重放改同构新任务')
  assert.deepEqual([first.at, second.at, third.at], [2000, 1000, 3000])
  assert.equal(s.tasks[0].events.filter(e => e.type === 'conversation-decision').length, 3)
  assert.equal(ensureTaskShape(task()).conversationDecisions.length, 0)
})

test('conversation decision reaches the review material with original card, timeline, final wording and quote', () => {
  const s = createSeed()
  const t = task({ report: '结论：完成。\n新决定：无\n新问题：无\n改动文件：lib/core.mjs' })
  s.tasks.push(t)
  addConversationDecision(s, 't1', { at: 1000, source: '任务卡确认', text: '初始口径：不改判官提示词', quote: '可以，按卡做', by: 'user' })
  addConversationDecision(s, 't1', { at: 2000, source: '用户明确口径', text: '最终有效口径：按证据齐不返工', quote: '按证据齐不返工，保留 4000', by: 'user' })
  const notice = buildReviewNotice(s, t)
  const text = notice.text
  assert.match(text, /最终有效口径与会话决定（按最终口径判断，已作废的原要求不要再拿来判）/)
  assert.match(text, /原始任务卡（初始口径）：[\s\S]*要做什么：补事实账本/)
  assert.match(text, /口径变更时间线（按时间排序）：[\s\S]*1\. [\d-]+ [\d:]+｜任务卡确认｜最终有效口径：初始口径：不改判官提示词｜用户原话：可以，按卡做[\s\S]*2\. [\d-]+ [\d:]+｜用户明确口径｜最终有效口径：最终有效口径：按证据齐不返工｜用户原话：按证据齐不返工，保留 4000/)
  assert.match(text, /最终有效口径：最终有效口径：按证据齐不返工/)
  assert.match(text, /用户原话（最后一条）：按证据齐不返工，保留 4000/)
  assert.equal(latestConversationDecision(t).source, '用户明确口径')
  const lines = conversationDecisionNoticeLines(t)
  assert.equal(lines.length, 5)
  const old = buildReviewNotice(s, { ...t, id: 't2', conversationDecisions: [] }).text
  assert.doesNotMatch(old, /最终有效口径与会话决定/)
})

test('state digest reads the same task decision fact and the secretary prompt names the write path', () => {
  const s = createSeed()
  const t = task()
  s.tasks.push(t)
  ensureTaskShape(t)
  addConversationDecision(s, 't1', { at: 3000, source: '用户明确口径', text: '按证据齐不返工', quote: '按证据齐不返工，保留 4000', by: 'user' })
  const digest = stateDigest(s)
  assert.match(digest, /会话决定（按任务，最近一条）：「补事实账本」按证据齐不返工，保留 4000/)
  assert.match(INDEX, /name: "task_decision", description: "把会话里改变任务口径的决定按任务挂进事实账本/)
})
