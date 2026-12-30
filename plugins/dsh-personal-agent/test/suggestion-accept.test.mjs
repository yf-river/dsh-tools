import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

function fakeCtx({ resolveAgent } = {}) {
  let handler = null
  const tools = new Map()
  const prompts = []
  const followups = []
  const events = {}
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'sessionController') return {
        create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {},
        prompt: async (req) => { prompts.push(req); return { accepted: true } },
        ...(resolveAgent ? { resolveAgent } : {}),
      }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { events[name] = cb; return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return {
    ctx, tools, prompts, followups, events,
    request: (body) => new Promise((resolve) => {
      const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    }),
  }
}

function setupState(dir, state) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: state.tasks || [], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [] }))
  return stateFile
}

function suggestionCard(overrides = {}) {
  return {
    id: 's-card-1', title: '重启判断照 dsh-restart 清单走', owner: 'human', kind: 'suggestion', status: 'open', state: 'doing', flag: 'wait', flagText: '等你',
    card: { title: '重启判断照清单走', action: '在 dsh-restart skill 加一份收尾清单', why: '现在缺清单，Worker 只能手工探测', evidence: '轨迹：手工探测 5 次' },
    suggestion: { dimension: '路径', type: '走了弯路', target: 'skill', suggestion: '先看清单再重启', basis: '因为省时间', gap: '缺固定清单', benefit: '少花 6 分钟', how: '写进 skill', risk: '低', evidence: '多翻了三页' },
    options: [{ label: '按这个改（我派 Worker 落实）', value: 'accept' }, { label: '先放着', value: 'later' }, { label: '不用', value: 'reject' }, { label: '以后同类不再提', value: 'never' }],
    recommend: 'accept', events: [], createdAt: 1, ...overrides,
  }
}

test('integration: accepting a suggestion card closes the card and records one in-app notice with full card content', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-suggest-accept-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [suggestionCard()] })
    const { ctx, request, followups, prompts } = fakeCtx({ resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) })
    apply(ctx, { stateFile })
    const first = await request({ action: 'humanAnswer', id: 's-card-1', value: 'accept' })
    assert.equal(first.ok, true); assert.equal(first.answered, true); assert.equal(first.notified, true)
    assert.equal(followups.length, 0); assert.equal(prompts.length, 0)
    const notice = first.state.gate.find(g => String(g.key).startsWith('suggestion-notice:'))
    assert.ok(notice); assert.equal(notice.tier, 'inapp')
    const text = notice.reason
    for (const needle of ['s-card-1', '重启判断照清单走', '在 dsh-restart skill 加一份收尾清单', '现在缺清单', '轨迹：手工探测 5 次', '路径', '走了弯路', 'skill', '先看清单再重启', '因为省时间', '缺固定清单', '少花 6 分钟', '写进 skill', '「采纳」', '已落实', 'task_create', 'task_list', 'brief_get', '验收']) assert.match(text, new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    const card = first.state.tasks.find(t => t.id === 's-card-1')
    assert.equal(card.status, 'done'); assert.equal(card.state, 'done'); assert.equal(card.answer, '按这个改（我派 Worker 落实）'); assert.equal(card.answerValue, 'accept')
    assert.ok(card.suggestionNotifiedAt > 0); assert.equal(card.suggestionNoticePending, false)
    assert.equal(first.state.suggestionFeedback.length, 1); assert.equal(first.state.suggestionFeedback[0].feedback, 'accept')
    assert.equal(first.state.rejectedSuggestionTypes, undefined)
    assert.equal(first.state.tasks.filter(t => t.owner !== 'human').length, 0, 'accepting a card must not silently dispatch a worker')
    const again = await request({ action: 'humanAnswer', id: 's-card-1', value: 'accept' })
    assert.equal(again.answered, false); assert.equal(followups.length, 0); assert.equal(again.state.gate.filter(g => String(g.key).startsWith('suggestion-notice:')).length, 1)
    const viaTool = await request({ action: 'state' })
    assert.equal(viaTool.ok, true)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('integration: accept with already-notified key does not resend to the secretary', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-suggest-idem-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [suggestionCard({ suggestionNoticeKey: 'pa-suggestion-s-card-1', suggestionNotifiedAt: 10 })] })
    const { ctx, request, followups } = fakeCtx({ resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) })
    apply(ctx, { stateFile })
    const res = await request({ action: 'humanAnswer', id: 's-card-1', value: 'accept' })
    assert.equal(res.answered, true); assert.equal(res.notified, false); assert.equal(res.noticeReason, 'already-notified'); assert.equal(followups.length, 0)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('integration: an existing pending suggestion notice is retried in-app once and stays idempotent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-suggest-retry-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [suggestionCard({ status: 'done', state: 'doing', answerValue: 'accept', answeredAt: 10, suggestionNoticePending: true, suggestionNoticeLastError: 'earlier failure', suggestionNoticeAttempts: 1 })] })
    const { ctx, request, followups, prompts } = fakeCtx()
    apply(ctx, { stateFile })
    await new Promise(resolve => setTimeout(resolve, 20))
    const retried = await request({ action: 'suggestionNoticeRetry' })
    assert.equal(retried.ok, true); assert.deepEqual(retried.delivered, ['s-card-1'])
    assert.equal(followups.length, 0); assert.equal(prompts.length, 0)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const card = saved.tasks.find(t => t.id === 's-card-1')
    assert.equal(card.suggestionNoticePending, false); assert.ok(card.suggestionNotifiedAt > 0)
    assert.ok(saved.gate.some(g => String(g.key).startsWith('suggestion-notice:')))
    const retryAgain = await request({ action: 'suggestionNoticeRetry' })
    assert.deepEqual(retryAgain.delivered, [])
    assert.equal(saved.gate.filter(g => String(g.key).startsWith('suggestion-notice:')).length, 1)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('integration: later/defer keeps the card shelved and restorable without feedback or secretary notice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-suggest-later-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [suggestionCard()] })
    const { ctx, request, followups } = fakeCtx({ resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) })
    apply(ctx, { stateFile })
    const res = await request({ action: 'humanAnswer', id: 's-card-1', value: 'later' })
    assert.equal(res.ok, true); assert.equal(res.deferred, true); assert.equal(res.answered, false); assert.equal(followups.length, 0)
    const card = res.state.tasks.find(t => t.id === 's-card-1')
    assert.equal(card.status, 'deferred'); assert.equal(card.state, 'shelved'); assert.equal(card.flagText, '先放着')
    assert.equal((res.state.suggestionFeedback || []).length, 0)
    assert.equal(res.state.rejectedSuggestionTypes, undefined)
    assert.equal((res.state.tasks || []).filter(t => t.owner !== 'human').length, 0)
    const restored = await request({ action: 'humanTaskRestore', id: 's-card-1' })
    assert.equal(restored.restored, true)
    const back = restored.state.tasks.find(t => t.id === 's-card-1')
    assert.equal(back.status, 'open'); assert.equal(back.state, 'doing'); assert.equal(back.flagText, '等你'); assert.equal(followups.length, 0)
    const viaDefer = await request({ action: 'humanTaskDefer', id: 's-card-1' })
    assert.equal(viaDefer.deferred, true); assert.equal(viaDefer.state.tasks.find(t => t.id === 's-card-1').status, 'deferred'); assert.equal(followups.length, 0)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('integration: reject closes the card as dismissed without notifying the secretary or blocking the dimension', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-suggest-reject-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [suggestionCard()] })
    const { ctx, request, followups } = fakeCtx({ resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) })
    apply(ctx, { stateFile })
    const res = await request({ action: 'humanAnswer', id: 's-card-1', value: 'reject' })
    assert.equal(res.ok, true); assert.equal(res.answered, true); assert.equal(followups.length, 0)
    const card = res.state.tasks.find(t => t.id === 's-card-1')
    assert.equal(card.status, 'done'); assert.equal(card.state, 'done')
    assert.equal(res.state.rejectedSuggestionTypes, undefined)
    assert.equal(res.state.suggestionFeedback[0].feedback, 'reject')
    assert.equal(res.state.tasks.filter(t => t.owner !== 'human').length, 0)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('integration: explicit never is the only suggestion reply that suppresses the whole dimension and it never notifies the secretary', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-suggest-never-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [suggestionCard()] })
    const { ctx, request, followups } = fakeCtx({ resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) })
    apply(ctx, { stateFile })
    const res = await request({ action: 'humanAnswer', id: 's-card-1', value: 'never' })
    assert.equal(res.ok, true); assert.equal(res.answered, true); assert.equal(followups.length, 0)
    const card = res.state.tasks.find(t => t.id === 's-card-1')
    assert.equal(card.status, 'done'); assert.equal(card.state, 'done')
    assert.deepEqual(res.state.rejectedSuggestionTypes, ['路径'])
    assert.equal(res.state.suggestionFeedback[0].feedback, 'never')
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('integration: humanTaskDismiss closes a suggestion card silently without feedback, notice or rejecting the dimension', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-suggest-dismiss-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [suggestionCard()] })
    const { ctx, request, followups } = fakeCtx({ resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) })
    apply(ctx, { stateFile })
    const res = await request({ action: 'humanTaskDismiss', id: 's-card-1' })
    assert.equal(res.ok, true); assert.equal(res.dismissed, true); assert.equal(followups.length, 0)
    const card = res.state.tasks.find(t => t.id === 's-card-1')
    assert.equal(card.status, 'done'); assert.equal(card.state, 'done'); assert.equal(card.flagText, '已收起')
    assert.equal((res.state.suggestionFeedback || []).length, 0)
    assert.equal(res.state.rejectedSuggestionTypes, undefined)
    const again = await request({ action: 'humanTaskDismiss', id: 's-card-1' })
    assert.equal(again.dismissed, false); assert.equal(followups.length, 0)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('integration: a legacy suggestion card without structured fields still produces a self-contained notice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-suggest-legacy-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const legacy = { id: 's-old-1', title: '先读文档再动手', detail: '改之前先翻README', reason: '少走弯路', owner: 'human', kind: 'suggestion', status: 'open', state: 'doing', flag: 'wait', flagText: '等你', options: [{ label: '采纳', value: 'accept' }, { label: '先放着', value: 'later' }, { label: '不用', value: 'reject' }], recommend: 'accept', events: [], createdAt: 1 }
    const stateFile = setupState(dir, { tasks: [legacy] })
    const { ctx, request, followups } = fakeCtx({ resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) })
    apply(ctx, { stateFile })
    const res = await request({ action: 'humanAnswer', id: 's-old-1', value: 'accept' })
    assert.equal(res.notified, true); assert.equal(followups.length, 0)
    const notice = res.state.gate.find(g => String(g.key).startsWith('suggestion-notice:'))
    assert.ok(notice)
    const text = notice.reason
    assert.match(text, /s-old-1/); assert.match(text, /先读文档再动手/); assert.match(text, /改之前先翻README/); assert.match(text, /少走弯路/); assert.match(text, /已落实/)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})
