import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, classifyPresentationEvent, findPresentationDecisionCard, PRESENTATION_TIERS, isReviewClosed, localSecretaryReply, stateDigest } from '../index.js'
const INDEX = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
import { doneTaskAdmissible, doneTaskRow } from '../lib/core.mjs'

const REPORT = ['结论：这一步安静做完了，代码与单测齐全。','新决定：无','新问题：无','改动文件：无','生效方式：不用处理','原要求核对：','- 固化分级 → 已完成（index.js）','范围外动作：无'].join('\n')
const MERGE_OK = { ok: true, stage: 'done', syntax: { changed: [] }, tests: { total: 321, pass: 321, fail: 0, files: 44, ok: true }, durationMs: 5, note: '合并检查通过（321 项全过）', output: '' }
const verdictOf = (decision, extra = {}) => JSON.stringify({ decision, summary: '材料齐，按最终有效口径判定：' + decision, why: '依据改动文件与合并检查通过', evidence: ['改动文件：无', '合并检查通过（321 项全过）'], confidence: 'high', risk: 'low', effectiveMethod: 'no-change', reworkItems: decision === 'reject' ? ['补一项具体产出'] : [], question: decision === 'decision' ? '这次交付需要你定：口径变化' : '', recommend: '', options: [], newProblems: [], ...extra })

function fakeCtx(options = {}) {
  let handler = null
  const tools = new Map()
  const prompts = []
  const followups = []
  const events = {}
  const calls = []
  const agents = new Map([['worker-1', { status: 'running', session: { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: options.report || REPORT }] } } }] } }]])
  const llm = { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null,
    stream: async function* (request) {
      if (String(request.system || '').includes('后台复核判官')) { calls.push(request); yield { type: 'text-delta', text: String(options.judgeText || verdictOf('accept')) } }
      else yield { type: 'text-delta', text: '' }
    } }
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'llm') return llm
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: id => agents.get(id), list: () => [] }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async req => { prompts.push(req); return { accepted: true } }, resolveAgent: async () => ({ agent: { followup: msg => followups.push({ sessionId: 'sec-1', content: [{ type: 'text', text: String(msg) }] }) } }), events: async () => ({ records: [] }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return { ctx, tools, prompts, followups, events, calls,
    emitTurnEnd: async () => { for (const cb of events['session/event'] || []) await cb({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } }) },
    attach: async () => { for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id: 'sec-1' }, ctx: { tools: ctx.get('tools') } } }) },
    request: body => new Promise(resolve => { const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }; const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }; handler(req, res, { principal: { kind: 'owner' } }) })
  }
}

function task(extra = {}) {
  return { id: 't1', title: '呈现三级固化', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'worker-1', goal: '安静推进', detail: '只落账不弹窗', plan: '固化分级', steps: ['核对现状', '修改实现'], events: [], createdAt: 1, report: REPORT, ...extra }
}

async function flow(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-tiers-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    const stateFile = join(dir, 'personal-agent', 'state.json')
    writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: [task(options.task)], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [], nowDelivered: 0, deliveredToday: 0 }))
    const fake = fakeCtx(options)
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => options.check || MERGE_OK, mergeCheckMaxFixes: options.mergeCheckMaxFixes ?? 0 })
    await new Promise(r => setTimeout(r, 20)); await fake.attach(); await fake.emitTurnEnd()
    await new Promise(r => setTimeout(r, options.wait || 200))
    if (options.again) { await fake.emitTurnEnd(); await new Promise(r => setTimeout(r, 160)) }
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    return { fake, saved, t: saved.tasks.find(x => x.id === 't1') }
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
}

test('静默：五类常规事件都只写 inapp 账本 / 通知记录 / 最近完成，不出卡、不占主动提醒额度、不唤醒前台', () => {
  const cases = [
    { kind: 'event', key: 'done:t1', taskId: 't1' },
    { kind: 'event', key: 'accept-notice:k1', taskId: 't1' },
    { kind: 'event', key: 'effect-check:t1', taskId: 't1' },
    { kind: 'event', key: 'review-judge:t1', decision: 'reject', taskId: 't1' },
    { kind: 'event', key: 'merge-check-fix:t1', taskId: 't1' },
    { kind: 'event', key: 'consult-notice:c1', taskId: 't1' },
  ]
  for (const c of cases) {
    const r = classifyPresentationEvent(c)
    assert.equal(r.tier, PRESENTATION_TIERS.silent, 'case ' + c.key)
    assert.deepEqual(r.channels, ['state', 'actionLedger', 'notice-record', 'recent-done'])
    assert.equal(r.tierLabel, 'inapp'); assert.equal(r.card, false); assert.equal(r.prompt, false); assert.equal(r.followup, false); assert.equal(r.quota, false)
  }
  assert.match(INDEX, /PRESENTATION_TIERS|classifyPresentationEvent/)
  const src = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
  const block = src.slice(src.indexOf('const SECRETARY_PROMPT = ['), src.indexOf('].join', src.indexOf('const SECRETARY_PROMPT = [')))
  assert.ok(!INDEX.includes('SECRETARY_PRESENTATION_RULES'), 'legacy presentation constant remains')
})

test('可查：点最近完成或在聊天里问那件事，直接读状态快照与通俗结论，不另做推送', () => {
  const done = { id: 't2', title: '原始任务名', owner: 'ai', state: 'done', flag: 'done', acceptedAt: Date.now(), effectiveMethod: 'no-change', effectiveEvidence: '纯只读调研无代码改动', review: { conclusion: '分级口径已经固化，全程安静落账。' }, events: [] }
  const state = { version: 2, tasks: [done], gate: [], streams: [], gateSettings: {}, actionLedger: [] }
  assert.equal(doneTaskAdmissible(state, done), true)
  const row = doneTaskRow(done, done.acceptedAt)
  for (const kind of ['query:recent-done', 'query:chat']) {
    const r = classifyPresentationEvent({ kind, state, taskId: 't2' })
    assert.equal(r.tier, PRESENTATION_TIERS.queryable, kind)
    assert.deepEqual(r.channels, ['state-snapshot', 'recent-done'])
    assert.equal(r.answer, row.conclusion); assert.equal(r.card, null); assert.equal(r.prompt, false); assert.equal(r.followup, false); assert.equal(r.quota, false)
  }
  assert.equal(classifyPresentationEvent({ kind: 'query:chat', state, taskId: 'missing' }).answer.includes('还没收口'), true)
  assert.equal(localSecretaryReply({ ...state, tasks: [done], approvals: [], decisions: [] }, '那件事怎么样了').reply, row.conclusion)
  const src = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
  assert.match(src, /那件事\|这件事\|刚才|那件|啥结果|什么结果|结论/)
  assert.match(stateDigest({ ...state, tasks: [done], gate: [], streams: [], approvals: [], decisions: [], chat: [], gateSettings: { quietStart: 22, quietEnd: 8, cooldownMin: 5, dailyLimit: 12 } }), /最近完成（可查/)
})

test('例外：需拍板 / 口径范围变化 / merge-failed 多轮 / judge 连续转人工都只走一张 decision 卡', () => {
  const cases = [
    { kind: 'exception', key: 'k1', taskId: 't1' },
    { kind: 'event', decision: 'decision', key: 'k2', taskId: 't1', needsUserDecision: true },
    { kind: 'event', scopeChange: '口径范围变化', key: 'k3', taskId: 't1' },
    { kind: 'event', reviewState: 'merge-failed', key: 'k4', taskId: 't1' },
    { kind: 'event', consecutiveRejects: 2, key: 'k5', taskId: 't1' },
    { kind: 'event', forcedDecisionReason: '连续退回超过 2 次，转人工', key: 'k6', taskId: 't1' },
  ]
  for (const c of cases) {
    const r = classifyPresentationEvent(c)
    assert.equal(r.tier, PRESENTATION_TIERS.exception, 'case ' + c.key)
    assert.deepEqual(r.channels, ['state', 'actionLedger', 'notice-record', 'human-task'])
    assert.equal(r.tierLabel, 'inapp')
    assert.equal(r.kind, 'decision'); assert.equal(r.card, true); assert.equal(r.prompt, false); assert.equal(r.followup, false); assert.equal(r.quota, false); assert.equal(r.dedupeKey, c.key)
  }
  const cards = [{ id: 'h1', owner: 'human', kind: 'decision', status: 'open', parentTaskId: 't1', source: { ref: 'k4' } }]
  assert.equal(findPresentationDecisionCard({ tasks: cards }, { dedupeKey: 'k4', taskId: 't1' }), cards[0])
  assert.equal(findPresentationDecisionCard({ tasks: cards }, { dedupeKey: 'other', taskId: 't1' }), cards[0], '同一任务已有卡也不再出第二张')
  assert.equal(findPresentationDecisionCard({ tasks: [] }, { dedupeKey: 'k4', taskId: 't1' }), null)
})

test('静默落库：完成→合并检查→回收段判定→静默落账，全程无 followup/prompt 到 secretarySessionId', async () => {
  const { fake, saved, t } = await flow({ judgeText: verdictOf('accept') })
  assert.equal(t.review.state, 'accepted'); assert.equal(t.review.verdict.decision, 'accept')
  assert.equal(fake.followups.length, 0, 'no agent.followup to secretarySessionId')
  assert.ok(!fake.prompts.some(p => p.sessionId === 'sec-1'), 'no sc.prompt to secretarySessionId')
  assert.equal(saved.gate.every(g => g.tier === 'inapp'), true)
  assert.ok(saved.gate.some(g => String(g.key).startsWith('review-judge:')))
  assert.equal(saved.nowDelivered, 0, '不占主动提醒额度')
  assert.equal(saved.tasks.filter(x => x.owner === 'human' && x.kind === 'decision').length, 0, '静默类事件不出卡')
  assert.equal(classifyPresentationEvent({ kind: 'event', decision: 'accept', key: 'review-judge:k', taskId: 't1' }).tier, PRESENTATION_TIERS.silent)
})

test('例外只出一张卡：决策分支、重复判定与终态跳过都不产生第二张卡或聊天唤醒', async () => {
  const { fake, saved, t } = await flow({ judgeText: verdictOf('decision'), again: true })
  assert.equal(t.review.state, 'advise'); assert.equal(t.flagText, '等你处理')
  const cards = saved.tasks.filter(x => x.owner === 'human' && x.kind === 'decision' && x.status === 'open')
  assert.equal(cards.length, 1, '一张事一张卡，按既有 key 去重')
  assert.equal(cards[0].id, t.review.decisionCardId)
  assert.equal(fake.followups.length, 0); assert.ok(!fake.prompts.some(p => p.sessionId === 'sec-1'))
  assert.equal(saved.nowDelivered, 0) // exception card uses no active-reminder quota
  const closed = await flow({ judgeText: verdictOf('decision'), task: { acceptedAt: Date.now(), state: 'done' } })
  assert.equal(closed.fake.calls.length, 0, 'isReviewClosed 终态跳过判定')
  assert.equal(closed.saved.tasks.filter(x => x.owner === 'human').length, 0)
  assert.equal(isReviewClosed({ owner: 'ai', state: 'done', acceptedAt: 1, effectiveAt: 0, effectiveMethod: 'no-change' }), true)
})

test('真卡住的例外：merge-failed 多轮只出一张决策卡，且合并检查失败状态不丢', async () => {
  const fail = { ok: false, stage: 'tests', syntax: { changed: [] }, tests: { total: 3, pass: 2, fail: 1 }, note: '单测失败', output: 'not ok 1 - sample', durationMs: 5 }
  const { fake, saved, t } = await flow({ check: fail, mergeCheckMaxFixes: 0, judgeText: verdictOf('accept'), wait: 320 })
  assert.equal(t.review.state, 'merge-failed'); assert.equal(t.flagText, '合并检查失败')
  const cards = saved.tasks.filter(x => x.owner === 'human' && x.kind === 'decision' && x.status === 'open')
  assert.equal(cards.length, 1)
  assert.ok(String(cards[0].source?.ref || '').startsWith('merge-failed:'))
  assert.ok(saved.gate.some(g => String(g.key).startsWith('merge-failed:') && g.tier === 'inapp'))
  assert.equal(fake.followups.length, 0); assert.ok(!fake.prompts.some(p => p.sessionId === 'sec-1'))
  assert.equal(saved.nowDelivered, 0)
})