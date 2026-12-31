import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSeed, createHumanTask, answerHumanTask } from '../lib/core.mjs'

const core = readFileSync(new URL('../lib/core.mjs', import.meta.url), 'utf8')
const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const polish = readFileSync(new URL('../lib/decision-card-polish.mjs', import.meta.url), 'utf8')

const JUNK_FIELDS = ['deadline', 'decisionPolish', 'executor', 'waiting', 'childIds', 'skills', 'learning', 'retro', 'steps', 'currentStep', 'stepNote', 'stepUpdatedAt', 'conversationDecisions', 'state', 'flag', 'flagText', 'sub', 'answer', 'answeredAt']

test('createHumanTask 只存卡面、关联、状态、答复值和事件', () => {
  const state = createSeed()
  const card = createHumanTask(state, { title: '要不要上线', reason: '差生效', detail: '不回答会怎样：先放着', options: ['按建议办', '先放着'], parentTaskId: '' })
  const junk = JUNK_FIELDS.filter(key => key in card)
  assert.deepEqual(junk, [], 'human card must not persist derived or AI-shape fields')
  assert.equal(card.status, 'open')
  assert.equal(card.events.filter(e => e.type === 'created').length, 1)
})

test('answerHumanTask 只加一条 answered 事件，答复口径是 status + answerValue + events', () => {
  const state = createSeed()
  const card = createHumanTask(state, { title: '要不要上线', options: [{ label: '按建议办', value: 'accept' }, { label: '先放着', value: 'later' }] })
  const before = card.events.length
  const out = answerHumanTask(state, card.id, 'accept', 1234)
  assert.ok(out)
  assert.equal(card.status, 'done')
  assert.equal(card.answerValue, 'accept')
  const answered = card.events.filter(e => e.type === 'answered')
  assert.equal(answered.length, 1)
  assert.equal(answered[0].value, 'accept')
  assert.equal(answered[0].at, 1234)
  assert.equal(card.events.length, before + 1)
  assert.deepEqual(JUNK_FIELDS.filter(key => key in card), [])
  assert.equal(answerHumanTask(state, card.id, 'later', 2000), null)
  assert.equal(card.events.filter(e => e.type === 'answered').length, 1)
})

test('源码不再出现 deadline / decisionPolish 字样', () => {
  for (const [name, text] of [['lib/core.mjs', core], ['index.js', index], ['client.js', client], ['lib/decision-card-polish.mjs', polish]]) {
    assert.doesNotMatch(text, /deadline|decisionPolish/, name)
  }
})
