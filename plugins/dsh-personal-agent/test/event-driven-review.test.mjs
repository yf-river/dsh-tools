import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { parseReviewVerdict, reviewEvidenceSupported, judgeDigestOf, judgeSummaries, REVIEW_JUDGE_SYSTEM, buildReviewJudgeInput } from '../lib/review-judge.mjs'
import { effectsDigest, buildQaReviewInput } from '../lib/qa.mjs'
import { isReviewClosed } from '../index.js'

function fakeCtx(options = {}) {
  let handler = null
  const tools = new Map()
  const prompts = []
  const followups = []
  const events = {}
  const agents = new Map()
  const calls = []
  if (options.workerAgent) agents.set('worker-1', options.workerAgent)
  const llm = {
    listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null,
    stream: async function* (request) {
      if (String(request.system || '').includes('后台复核判官')) calls.push(request)
      if (String(request.system || '').includes('文案助手')) { if (options.polishText) yield { type: 'text-delta', text: String(options.polishText) }; return }
      if (options.thinkingOnly) { yield { type: 'usage', usage: { reasoningTokens: 1400 } }; return }
      const out = typeof options.judgeText === 'function' ? options.judgeText(request, calls.length) : options.judgeText
      if (!out) throw new Error('judge unavailable')
      yield { type: 'text-delta', text: String(out) }
    }
  }
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'llm') return llm
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: (id) => agents.get(id), list: () => [] }
      if (name === 'sessionController') return {
        create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {},
        prompt: async (req) => { prompts.push(req); return { accepted: true } },
        resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }),
      }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return {
    ctx, tools, prompts, followups, events, calls,
    emitSession: async (session, event) => { for (const cb of events['session/event'] || []) await cb(session, event) },
    attach: async (id, registry) => { for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id }, ctx: { tools: registry || ctx.get('tools') } } }) },
    tool: (name, args, exec) => tools.get(name).execute(args, exec || {}),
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

const wait = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms))
const workerAgentWith = (report) => ({ session: { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: report }] } } }] } })
const REPORT = [
  '结论：已把展示顺序调整好，8081 两种宽度都验证过，全程没有不重启 8080、也没有动生产 8080。',
  '新决定：无',
  '新问题：无',
  '改动文件：/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/client.js；/data/ida/ai/secretary-workspace/evidence/demo/report.json',
  '生效方式：已热加载。',
  '原要求核对（强制）：', '- 只调顺序 → 已完成（client.js）',
  '本次要求内改动：client.js',
  '顺手发现并修的问题：无',
].join('\n')
const MERGE_OK = { ok: true, stage: 'done', syntax: { changed: [] }, tests: { total: 158, pass: 158, fail: 0, files: 15, ok: true }, durationMs: 5, note: '合并检查通过（158 项全过）', output: '' }
const evidenceOf = () => ['改动文件：/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/client.js', '合并检查：合并检查通过（158 项全过）（语法检查 0 个改动文件，全量单测 158 项全过）', '原要求核对（强制）']
const verdictOf = (decision, extra = {}) => JSON.stringify({ decision, summary: '证据齐全，判定：' + decision, why: '改动文件：/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/client.js；合并检查：合并检查通过（158 项全过）（语法检查 0 个改动文件，全量单测 158 项全过）', evidence: evidenceOf(), confidence: 'high', risk: 'low', effectiveMethod: 'hot-reload', reworkItems: [], question: '', recommend: '', options: [], newProblems: [], ...extra })

function judgeTask(extra = {}) {
  return {
    id: 't1', title: '调整展示顺序', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'worker-1',
    goal: '让状态屏顺序符合要求', detail: '只调顺序，怎么验证：8081 两宽度实测；边界：不重启 8080，不动生产 8080',
    plan: '改 client.js 顺序并在 8081 验证', steps: ['核对现状', '修改实现', '验证结果'], briefSlice: '主线：状态屏', events: [], createdAt: 1, ...extra,
  }
}

async function runJudgeFlow(decision, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-judge-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [judgeTask(options.task)] })
    const fake = fakeCtx({ workerAgent: workerAgentWith(REPORT), judgeText: typeof decision === 'function' ? decision : verdictOf(decision), ...(options.fake || {}) })
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => MERGE_OK })
    await wait(20)
    await fake.attach('sec-1')
    await fake.emitSession({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } })
    await wait(options.wait || 140)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    return { fake, saved, t: saved.tasks.find(x => x.id === 't1'), stateFile }
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
}

test('judge prompt and parser: strict-JSON verdict with evidence, digest and QA summaries are pure', () => {
  assert.match(REVIEW_JUDGE_SYSTEM, /accept（自动验收）/); assert.match(REVIEW_JUDGE_SYSTEM, /reject（退回原 Worker）/); assert.match(REVIEW_JUDGE_SYSTEM, /decision（出「等你处理」决策卡）/)
  assert.match(buildReviewJudgeInput({ text: '材料' }), /材料/)
  const parsed = parseReviewVerdict('说明文字\n```json\n' + verdictOf('accept') + '\n```')
  assert.equal(parsed.decision, 'accept'); assert.equal(parsed.confidence, 'high'); assert.equal(parsed.effectiveMethod, 'hot-reload')
  assert.equal(parseReviewVerdict('{"decision":"accept"}').verdict, null, 'missing reason/evidence cannot auto-accept')
  assert.equal(reviewEvidenceSupported(parsed, '改动文件：/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/client.js'), true, '引用依据可核即可，不要求全部逐字命中')
  assert.equal(reviewEvidenceSupported({ evidence: ['凭空编造的证据xyz'] }, '改动文件：/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/client.js'), false, '纯编造证据仍被拦下')
  const task = { id: 't1', title: '顺序', review: { judgedAt: 1000, verdict: { ...parsed, key: 'k' } } }
  assert.match(judgeDigestOf(task), /后台判定：自动验收/)
  assert.equal(judgeSummaries({ tasks: [task] }, 0, 2000).length, 1)
  const effects = effectsDigest({ tasks: [task], gate: [], notes: [], streams: [] }, 0, 2000)
  assert.ok(effects.lines.some(l => l.includes('后台判定摘要')))
  assert.match(buildQaReviewInput({ key: 'window' }, [], { signals: [] }, { ...effects, judgeSummaries: judgeSummaries({ tasks: [task] }, 0, 2000) }), /后台判定摘要（事件驱动复核/)
})

test('event-driven judge auto-accepts: state, ledger and effect evidence land with no chat wake-up', async () => {
  const { fake, saved, t } = await runJudgeFlow('accept')
  assert.equal(fake.followups.length, 0, 'no agent.followup to the secretary session')
  assert.equal(fake.prompts.length, 0, 'no sc.prompt to the secretary session')
  assert.equal(fake.calls.length, 1, 'one stateless judge call')
  assert.match(fake.calls[0].system, /后台复核判官/)
  assert.equal(t.review.state, 'accepted'); assert.equal(t.review.verdict.decision, 'accept'); assert.equal(t.state, 'done'); assert.equal(t.acceptedBy, 'secretary')
  assert.equal(t.effectiveEvidence, undefined, 'hot-reload still needs a real 8080 effect check')
  assert.ok(saved.gate.some(g => String(g.key).startsWith('review-judge:') && g.tier === 'inapp'))
  assert.ok((t.events || []).some(e => e.type === 'review-judged'))
})

test('judge prompt is a secretary-view delivery judgment; judge call pins off effort with an adaptive token floor', async () => {
  assert.match(REVIEW_JUDGE_SYSTEM, /秘书视角的交付判断 Agent/)
  assert.match(REVIEW_JUDGE_SYSTEM, /不要求逐字命中/)
  assert.match(REVIEW_JUDGE_SYSTEM, /最终有效口径/)
  assert.match(REVIEW_JUDGE_SYSTEM, /表述不完美.*不是缺口/)
  assert.match(REVIEW_JUDGE_SYSTEM, /连续退回说明前提可能错了，该转人工/)
  assert.match(REVIEW_JUDGE_SYSTEM, /由秘书直接决定/)
  const { fake, t } = await runJudgeFlow('accept')
  assert.equal(fake.calls.length, 1)
  assert.equal(fake.calls[0].reasoningEffort, 'off')
  assert.equal(fake.calls[0].maxTokens, 8000)
  assert.equal(t.review.judgeModel.effort, 'off')
  assert.match(readFileSync(new URL('../index.js', import.meta.url), 'utf8'), /judgeTokenBudget/)
})

test('thinking-only judge reply leaves a readable failure reason and retryable trace', async () => {
  const { fake, t } = await runJudgeFlow(() => '', { fake: { thinkingOnly: true } })
  assert.equal(fake.calls.length, 2)
  assert.equal(fake.calls[0].reasoningEffort, 'off')
  assert.equal(t.review.judgePending, true)
  assert.match(t.review.judgeLastError, /判官返回里截不出 JSON 对象/)
})

test('event-driven judge rejects: returns the original Worker with concrete gaps, no chat wake-up', async () => {
  const { fake, t } = await runJudgeFlow('reject')
  assert.equal(fake.followups.length, 0); assert.equal(t.review.state, 'rework'); assert.equal(t.review.verdict.decision, 'reject')
  assert.ok(fake.prompts.some(p => p.sessionId === 'worker-1' && p.content[0].text.includes('具体缺口')))
})

test('event-driven judge decision: only one 等你处理 card, no popup and no chat prompt', async () => {
  const { fake, saved, t } = await runJudgeFlow('decision')
  assert.equal(fake.followups.length, 0); assert.equal(fake.prompts.length, 0)
  assert.equal(t.review.state, 'advise'); assert.equal(t.flagText, '等你处理')
  const cards = saved.tasks.filter(x => x.owner === 'human' && x.status === 'open' && x.flagText === '等你')
  assert.equal(cards.length, 1); assert.equal(cards[0].id, t.review.decisionCardId)
})

test('judge failure leaves a retryable in-app trace without waking the chat; later retry judges once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-judge-retry-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [judgeTask()] })
    const fake = fakeCtx({ workerAgent: workerAgentWith(REPORT), judgeText: (req, n) => n === 1 ? '' : (n === 2 ? '' : verdictOf('accept')) })
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => MERGE_OK })
    await wait(20); await fake.attach('sec-1')
    await fake.emitSession({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } })
    await wait(160)
    let saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    let t = saved.tasks.find(x => x.id === 't1')
    assert.equal(t.review.judgePending, true); assert.ok(t.review.judgeLastError)
    assert.equal(fake.followups.length, 0); assert.equal(fake.prompts.length, 0)
    assert.ok(saved.gate.some(g => String(g.key).startsWith('review-judge-failed:') && g.tier === 'inapp'))
    const retry = await fake.request({ action: 'qaRun' }).catch(() => null)
    assert.ok(retry === null || retry.ok !== false)
    saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.tasks.find(x => x.id === 't1').review.judgePending, true, 'no duplicate judge call from unrelated action')
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('idempotency and guardrail: same turn twice judges once; unsupported evidence cannot accept', async () => {
  const bad = await runJudgeFlow(() => '{"decision":"accept","summary":"看起来没问题","why":"我猜的","evidence":["不存在的证据xyz"]}')
  assert.equal(bad.fake.calls.length, 2, 'two parse/guardrail attempts only')
  assert.equal(bad.t.review.judgePending, true); assert.equal(bad.t.review.state, 'pending'); assert.notEqual(bad.t.review.state, 'accepted')
  assert.equal(bad.fake.followups.length, 0); assert.equal(bad.fake.prompts.length, 0)
  const dir = mkdtempSync(join(tmpdir(), 'pa-judge-idem-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [judgeTask()] })
    const fake = fakeCtx({ workerAgent: workerAgentWith(REPORT), judgeText: verdictOf('accept') })
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => MERGE_OK })
    await wait(20); await fake.attach('sec-1')
    const end = { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } }
    await fake.emitSession({ id: 'worker-1' }, end)
    await wait(140)
    assert.equal(fake.calls.length, 1, 'a fresh delivery judges once')
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const task = saved.tasks.find(x => x.id === 't1')
    assert.equal(task.review.verdict.key, 'pa-review-t1-' + task.finishedAt)
    await fake.emitSession({ id: 'worker-1' }, end)
    await wait(220)
    assert.equal(fake.calls.length, 1, 'same turn/end delivered twice must not judge twice')
    assert.equal(fake.followups.length, 0); assert.equal(fake.prompts.length, 0)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('isReviewClosed covers accepted, effective and card-two closed states', () => {
  assert.equal(isReviewClosed(judgeTask({ state: 'done', acceptedAt: 12 })), true)
  assert.equal(isReviewClosed(judgeTask({ state: 'done', effectiveAt: 13 })), true)
  assert.equal(isReviewClosed(judgeTask({ state: 'done', events: [{ type: 'verified' }] })), true)
  assert.equal(isReviewClosed(judgeTask({ state: 'doing', review: { state: 'accepted' } })), true)
  assert.equal(isReviewClosed(judgeTask({ state: 'doing', review: { state: 'rework' } })), false)
  assert.equal(isReviewClosed({ owner: 'human', state: 'done', acceptedAt: 12 }), false)
})

test('closed tasks are skipped by the event-driven judge, pending poll, restart reconcile and late Worker turn', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-judge-closed-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [judgeTask({
      state: 'done', flag: 'done', flagText: '已验收', acceptedAt: 12, effectiveAt: 13,
      review: { state: 'accepted', judgePending: true, judgedAt: 11, judgeSource: 'event-driven' },
      report: REPORT, finishedAt: 10,
    })] })
    const fake = fakeCtx({ workerAgent: workerAgentWith(REPORT), judgeText: verdictOf('reject') })
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => MERGE_OK })
    await wait(40); await fake.attach('sec-1')
    await fake.emitSession({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } })
    await wait(160)
    assert.equal(fake.calls.length, 0, 'an accepted/effective task must not be judged again')
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const t = saved.tasks.find(x => x.id === 't1')
    assert.equal(t.state, 'done'); assert.equal(t.review.state, 'accepted'); assert.equal(t.effectiveAt, 13)
    assert.equal(saved.tasks.filter(x => x.owner === 'human').length, 0)
    assert.equal(fake.followups.length, 0); assert.equal(fake.prompts.length, 0)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('closeReviewedTask closes a stale loop state without judging and stays idempotent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-close-loop-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [judgeTask({
      state: 'doing', flag: 'wait', flagText: '已退回 Worker',
      review: { state: 'rework', verdict: { decision: 'reject', key: 'old' }, judgedAt: 10, judgeSource: 'event-driven' },
      report: REPORT, finishedAt: 10,
    })] })
    const fake = fakeCtx({ workerAgent: workerAgentWith(REPORT), judgeText: verdictOf('reject') })
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => MERGE_OK })
    await wait(20); await fake.attach('sec-1')
    const closed = await fake.request({ action: 'closeReviewedTask', id: 't1', evidence: '证据齐：全量单测与 8081 实测通过' })
    assert.equal(closed.ok, true)
    let saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    let t = saved.tasks.find(x => x.id === 't1')
    assert.equal(t.state, 'done'); assert.equal(t.review.state, 'accepted'); assert.ok(t.acceptedAt > 0); assert.ok(t.effectiveAt > 0)
    assert.ok(saved.gate.some(g => String(g.key) === 'accept:t1'))
    assert.ok(saved.gate.some(g => String(g.key) === 'effective:t1'))
    assert.equal(fake.calls.length, 0)
    await fake.emitSession({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } })
    await wait(160)
    assert.equal(fake.calls.length, 0, 'closed task is not reopened by a late Worker turn')
    saved = JSON.parse(readFileSync(stateFile, 'utf8')); t = saved.tasks.find(x => x.id === 't1')
    assert.equal(t.state, 'done'); assert.equal(t.review.state, 'accepted'); assert.notEqual(t.review.judgePending, true)
    const again = await fake.request({ action: 'closeReviewedTask', id: 't1', evidence: '幂等复调' })
    assert.equal(again.ok, true); assert.equal(again.reason, 'already-effective')
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('a fresh delivery still receives accept/reject/decision verdicts', async () => {
  for (const [decision, expected] of [['accept', 'accepted'], ['reject', 'rework'], ['decision', 'advise']]) {
    const { fake, t } = await runJudgeFlow(decision)
    assert.equal(fake.calls.length, 1)
    assert.equal(t.review.state, expected)
    assert.equal(t.review.verdict.decision, decision)
  }
})

test('all internal notice paths stay in-app: acceptance, suggestion, consultation and merge failure escalation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-inapp-notices-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [
      { id: 'a1', title: '人工验收任务', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', detail: '验证：单测', report: REPORT, events: [] },
      { id: 's1', title: '建议卡', owner: 'human', kind: 'suggestion', status: 'open', state: 'doing', flag: 'wait', card: { title: '建议卡' }, suggestion: { suggestion: '做个改进' }, options: [{ label: '采纳', value: 'accept' }], recommend: 'accept', events: [] },
    ], consultations: [] })
    const fake = fakeCtx()
    apply(fake.ctx, { stateFile })
    await wait(20); await fake.attach('sec-1')
    const accepted = await fake.request({ action: 'acceptTask', id: 'a1' })
    assert.equal(accepted.ok, true); assert.equal(accepted.notified, true)
    const answered = await fake.request({ action: 'humanAnswer', id: 's1', value: 'accept' })
    assert.equal(answered.ok, true)
    assert.equal(fake.followups.length, 0, 'no wake-up from acceptance or suggestion notice')
    assert.equal(fake.prompts.filter(p => p.sessionId === 'sec-1').length, 0, 'no sc.prompt to the front chat session')
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.ok(saved.gate.every(g => g.tier === 'inapp'))
    assert.ok(saved.gate.some(g => String(g.key).startsWith('accept-notice:')))
    assert.ok(saved.gate.some(g => String(g.key).startsWith('suggestion-notice:')))
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})
test('exhausted judge retries are not resurrected by the periodic pending poll', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-judge-poll-cap-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [judgeTask({
      state: 'doing', flag: 'run', flagText: '秘书待复核', finishedAt: 10, report: REPORT,
      review: { state: 'pending', judgePending: true, judgeAttempts: 4, judgeLastError: '判官返回里截不出 JSON 对象' },
    })] })
    const fake = fakeCtx({ judgeText: verdictOf('accept') })
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => MERGE_OK })
    await wait(20)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(fake.calls.length, 0, 'the poll must not call the judge after the retry cap')
    assert.equal(saved.tasks[0].review.judgePending, true)
    assert.equal(saved.tasks[0].review.judgeAttempts, 4)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})
