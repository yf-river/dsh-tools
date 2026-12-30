import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { createSeed, ensureState, reviewCategoryOf, isReviewRejected, recordReviewRejection, undoReviewRejection } from '../lib/core.mjs'

function fakeCtx({ promptFails = 0 } = {}) {
  let handler = null
  let promptCalls = 0
  const prompts = []
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} }, effect: () => {} }
      if (name === 'tools') return { register() { return () => {} } }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'sessionController') return {
        create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {},
        prompt: async (req) => { promptCalls++; prompts.push(req); if (promptCalls <= promptFails) throw new Error('secretary unavailable'); return { accepted: true } },
        events: async () => ({ records: [] })
      }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on() { return () => {} },
    inject(deps, cb) { if (Array.isArray(deps) && deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else cb(ctx) },
    effect(fn) { return fn() }
  }
  return {
    ctx, prompts, get promptCalls() { return promptCalls },
    request: (body) => new Promise(resolve => {
      const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    })
  }
}
function setupState(dir, state = {}) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const file = join(dir, 'personal-agent', 'state.json')
  writeFileSync(file, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, streams: [], tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], learningLog: [], suggestions: [], consultations: [], ...state }))
  return file
}

test('ensureState backfills review rejection list', () => {
  const s = ensureState({ version: 2, tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], focus: { date: '', items: [] }, gateSettings: { quietStart: 22, quietEnd: 8, cooldownMin: 5, dailyLimit: 12 }, consultations: [] })
  assert.deepEqual(s.reviewRejections, [])
})

test('review rejection category is stable, idempotent and undoable', () => {
  const s = createSeed()
  const task = { id: 't1', title: '补齐 8081 测试证据', owner: 'ai', state: 'done', events: [] }
  assert.equal(reviewCategoryOf(task), '补齐 8081 测试证据')
  assert.equal(isReviewRejected(s, task), false)
  const entry = recordReviewRejection(s, task, '先问我', 1000)
  assert.equal(isReviewRejected(s, { title: '补齐 8081 测试证据' }), true)
  assert.equal(recordReviewRejection(s, task, 'again', 2000), null)
  assert.equal(s.reviewRejections.length, 1)
  assert.equal(undoReviewRejection(s, entry.id), true)
  assert.equal(isReviewRejected(s, task), false)
})

test('consult end records the receipt in-app once without waking the chat session', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-consult-notice-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { consultations: [{ id: 'c1', specialty: 'psychology', topic: '睡不好', status: 'active', sessionId: 'consult-1', createdAt: 1000, startedAt: 1000, endedAt: null, visits: [], minutes: [], notifiedAt: null }] })
    const fake = fakeCtx({ promptFails: 1 }); apply(fake.ctx, { stateFile })
    const ended = await fake.request({ action: 'consultEnd', id: 'c1' })
    assert.equal(ended.ok, true)
    assert.equal(ended.notified, true)
    assert.equal(ended.pendingNotice, false)
    assert.equal(typeof ended.consultation.notifiedAt, 'number')
    const listed = await fake.request({ action: 'consultList' })
    assert.equal(listed.items[0].pendingNotice, false)
    assert.equal(fake.promptCalls, 0)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.ok(saved.gate.some(g => String(g.key) === 'consult-notice:c1' && g.tier === 'inapp'))
    const again = await fake.request({ action: 'consultNoticeRetry' })
    assert.deepEqual(again.delivered, [])
    assert.equal(saved.gate.filter(g => String(g.key) === 'consult-notice:c1').length, 1)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('manual reject undoes secretary acceptance and blocks same category later', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-review-reject-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const task = { id: 't1', title: '补齐 8081 测试证据', owner: 'ai', state: 'done', flag: 'done', flagText: '已验收', acceptedBy: 'secretary', acceptedAt: 1000, review: { id: 't1:1', state: 'accepted', confidence: 'high', risk: 'low' }, events: [] }
    const stateFile = setupState(dir, { tasks: [task] })
    const fake = fakeCtx(); apply(fake.ctx, { stateFile })
    const rejected = await fake.request({ action: 'reviewReject', id: 't1', reason: '以后这类先问我' })
    assert.equal(rejected.ok, true)
    const t1 = rejected.state.tasks.find(x => x.id === 't1')
    assert.equal(t1.state, 'doing')
    assert.equal(t1.review.state, 'advise')
    assert.equal(t1.acceptedBy, undefined)
    assert.equal(rejected.rejected.category, '补齐 8081 测试证据')
    assert.equal(isReviewRejected(rejected.state, task), true)
    const undone = await fake.request({ action: 'reviewRejectUndo', id: rejected.rejected.id })
    assert.equal(undone.undone, true)
    assert.equal(isReviewRejected(undone.state, task), false)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})
