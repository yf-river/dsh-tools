import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed, ensureState, CONSULT_SPECIALTIES, consultSpecialty, activeConsultations, findConsultationBySession, createConsultationRecord, reopenConsultationRecord, endConsultationRecord } from '../lib/core.mjs'
import { stateDigest } from '../index.js'

test('seed and old state get consultations array', () => {
  const s = createSeed()
  assert.deepEqual(s.consultations, [])
  const old = { gateSettings: { quietStart: 22, quietEnd: 8, cooldownMin: 5, dailyLimit: 12 }, tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], focus: { date: '', items: [] } }
  ensureState(old)
  assert.deepEqual(old.consultations, [])
})

test('specialty table only exposes psychology with its skill', () => {
  assert.equal(CONSULT_SPECIALTIES.length, 1)
  assert.deepEqual(CONSULT_SPECIALTIES[0], { id: 'psychology', label: '心理咨询', skill: 'deep-psychology-hsp' })
  assert.equal(consultSpecialty('psychology').id, 'psychology')
  assert.equal(consultSpecialty('心理咨询').id, 'psychology')
  assert.equal(consultSpecialty('law'), null)
})

test('create / end / reopen consultation records with idempotent end', () => {
  const s = createSeed()
  const at = 1000
  const rec = createConsultationRecord(s, { specialty: 'psychology', topic: '最近睡不好', sessionId: 'sess-1', at })
  assert.equal(rec.status, 'active')
  assert.equal(rec.specialty, 'psychology')
  assert.equal(rec.topic, '最近睡不好')
  assert.equal(rec.sessionId, 'sess-1')
  assert.equal(rec.visits.length, 1)
  assert.equal(rec.visits[0].endedAt, null)
  assert.equal(activeConsultations(s).length, 1)
  assert.equal(findConsultationBySession(s, 'sess-1').id, rec.id)
  assert.equal(findConsultationBySession(s, 'nope'), null)
  assert.equal(activeConsultations(s).length, 1)

  const first = endConsultationRecord(s, rec.id, { at: 2000, text: '聊了核心，约定这周早睡' })
  assert.equal(first.alreadyEnded, false)
  assert.equal(first.record.status, 'ended')
  assert.equal(first.record.endedAt, 2000)
  assert.equal(first.record.visits[0].endedAt, 2000)
  assert.equal(first.record.minutes.length, 1)
  assert.equal(first.record.minutes[0].text, '聊了核心，约定这周早睡')
  assert.equal(activeConsultations(s).length, 0)

  const second = endConsultationRecord(s, rec.id, { at: 3000, text: '重复结束' })
  assert.equal(second.alreadyEnded, true)
  assert.equal(second.record.minutes.length, 1)

  assert.equal(endConsultationRecord(s, 'missing').record, null)

  reopenConsultationRecord(rec, 4000)
  assert.equal(rec.status, 'active')
  assert.equal(rec.endedAt, null)
  assert.equal(rec.visits.length, 2)
  assert.equal(rec.visits[1].startedAt, 4000)
  assert.equal(rec.minutes.length, 1)
  assert.equal(activeConsultations(s).length, 1)
})

test('stateDigest lists active consultations and recent minutes', () => {
  const s = ensureState(createSeed())
  const rec = createConsultationRecord(s, { specialty: 'psychology', topic: '睡不好', sessionId: 'sess-2', at: Date.now() })
  let d = stateDigest(s)
  assert.match(d, /进行中的咨询：心理咨询·睡不好/)
  endConsultationRecord(s, rec.id, { at: Date.now(), text: '核心：压力大；约定：睡前放下手机' })
  d = stateDigest(s)
  assert.match(d, /最近的咨询回执：心理咨询「睡不好」核心：压力大/)
})
