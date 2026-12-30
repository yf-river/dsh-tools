import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { REVIEW_JUDGE_SYSTEM, reviewEvidenceSupported, parseReviewVerdict } from '../lib/review-judge.mjs'

const REPORT = [
  '结论：范围已变更，代码与单测齐全，交回秘书统一安排重载。',
  '新决定：无',
  '新问题：无',
  '改动文件：index.js、lib/review-judge.mjs、test/review-judge.test.mjs',
  '生效方式：待秘书统一重载（需要启用插件或重启生产）。',
  '原要求核对（强制，每行一条；照任务单/任务卡/说明把用户的原要求逐条列出，不合并、不漏项）：',
  '- 按最终有效口径判断 → 已完成（lib/review-judge.mjs）',
  '- 放宽逐字证据 → 已完成（test/review-judge.test.mjs）',
  '本次要求内改动：index.js、lib/review-judge.mjs、test/review-judge.test.mjs',
  '顺手发现并修的问题：无',
].join('\n')
const MERGE_OK = { ok: true, stage: 'done', syntax: { changed: [] }, tests: { total: 283, pass: 283, fail: 0, files: 38, ok: true }, durationMs: 5, note: '合并检查通过（283 项全过）', output: '' }
const verdictOf = (decision, extra = {}) => JSON.stringify({ decision, summary: '材料齐，按最终有效口径判定：' + decision, why: '依据改动文件与全量单测通过，按最终有效口径判断', evidence: ['改动文件：index.js、lib/review-judge.mjs、test/review-judge.test.mjs', '合并检查通过（283 项全过）'], confidence: 'high', risk: 'low', effectiveMethod: 'restart', reworkItems: decision === 'reject' ? ['补一项具体产出'] : [], question: '', recommend: '', options: [], newProblems: [], ...extra })

function fakeCtx(options = {}) {
  const tools = new Map(); const events = {}; const calls = []; const prompts = []; const followups = []
  const llm = { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null,
    async *stream(request) { if (String(request.system || '').includes('文案助手')) { if (options.polishText) yield { type: 'text-delta', text: String(options.polishText) }; return } calls.push(request); yield { type: 'text-delta', text: String(options.judgeText || '') } } }
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'llm') return llm
      if (name === 'webServer') return { register: () => () => {} }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: (id) => id === 'worker-1' ? { session: { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: options.report || REPORT }] } } }] } } : undefined, list: () => [] }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async (req) => { prompts.push(req); return { accepted: true } }, resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return { ctx, calls, prompts, followups, events, attach: async () => { for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id: 'sec-1' }, ctx: { tools: ctx.get('tools') } } }) }, emit: async () => { for (const cb of events['session/event'] || []) await cb({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } }) } }
}

function task(extra = {}) {
  return { id: 't1', title: '回收段 Agent 化', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'worker-1',
    goal: '按最终有效口径判断', detail: '目标：按最终有效口径；怎么验证：放宽证据、连续退回转人工、待秘书动作判 decision；边界：不改 effort=off / maxTokens=8000',
    plan: '重写判官提示词并补兜底', steps: ['核对现状', '修改实现', '验证结果', '汇报产出'], briefSlice: '主线：交付判断', events: [], createdAt: 1,
    report: REPORT, conversationDecisions: [{ at: 1, source: '用户明确口径', text: '按最终有效口径判断，范围已变更', quote: '全部自动帮我完成', key: 'cd:1' }], ...extra }
}

async function flow(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-review-judge-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    const stateFile = join(dir, 'personal-agent', 'state.json')
    writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: [task(options.task)], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [] }))
    const fake = fakeCtx({ ...options, report: options.task?.report || REPORT })
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => MERGE_OK })
    await new Promise(r => setTimeout(r, 20)); await fake.attach(); await fake.emit()
    await new Promise(r => setTimeout(r, options.wait || 170))
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    return { fake, saved, t: saved.tasks.find(x => x.id === 't1') }
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
}

test('放宽证据：引用依据可核，表述差异不再是缺口，纯编造仍被拦', () => {
  const notice = '改动文件：index.js、lib/review-judge.mjs、test/review-judge.test.mjs\n合并检查通过（283 项全过）\n最终有效口径：按最终口径判断'
  assert.equal(reviewEvidenceSupported({ evidence: ['改动文件：index.js、lib/review-judge.mjs、test/review-judge.test.mjs'] }, notice), true)
  assert.equal(reviewEvidenceSupported({ evidence: ['依据：改动文件 index.js 与合并检查 283 项全过'] }, notice), true, '概括引用也能在材料里核到依据')
  assert.equal(reviewEvidenceSupported({ evidence: ['凭空编造的证据xyz'] }, notice), false)
  assert.equal(reviewEvidenceSupported({ evidence: [] }, notice), false)
  assert.match(REVIEW_JUDGE_SYSTEM, /不要求逐字命中/); assert.match(REVIEW_JUDGE_SYSTEM, /表述不完美.*不是缺口/)
  const parsed = parseReviewVerdict(verdictOf('accept'))
  assert.equal(reviewEvidenceSupported(parsed, notice), true)
})

test('连续退回超过 2 次：强制出决策卡，不再 followupWorker', async () => {
  const events = [1, 2].map(i => ({ type: 'review-judged', at: i, decision: 'reject', key: 'pa-review-t1-' + i, reason: '第 ' + i + ' 次退回理由' }))
  const { fake, saved, t } = await flow({ judgeText: verdictOf('reject'), task: { events } })
  assert.equal(fake.calls.length, 1)
  assert.equal(t.review.state, 'advise'); assert.equal(t.flagText, '等你处理')
  assert.equal(t.review.forcedDecisionReason, '同任务连续退回超过 2 次，转人工')
  assert.ok(!fake.prompts.some(p => p.sessionId === 'worker-1'), '不再退回原 Worker' )
  assert.equal(saved.tasks.filter(x => x.owner === 'human' && x.status === 'open' && x.flagText === '等你').length, 1)
  assert.match(saved.tasks.find(x => x.owner === 'human').title, /连续退回/)
  assert.equal(fake.followups.length, 0)
})

test('上下文入料：历次退回理由与次数、会话决定时间线并入 notice', async () => {
  const events = [{ type: 'review-judged', at: 1, decision: 'reject', key: 'pa-review-t1-1', reason: '补一项具体产出' }]
  const { fake } = await flow({ judgeText: verdictOf('accept'), task: { events } })
  const input = fake.calls[0].messages.at(-1).content[0].text
  assert.match(input, /历次退回理由与次数/); assert.match(input, /本轮连续退回次数：1；累计退回次数：1/)
  assert.match(input, /会话决定时间线/); assert.match(input, /按最终有效口径判断，范围已变更/)
  assert.equal(fake.calls[0].reasoningEffort, 'off'); assert.equal(fake.calls[0].maxTokens, 8000)
})

test('待秘书动作：生效口径写待秘书统一重载时由秘书直接决定，不再出卡', async () => {
  const { fake, saved, t } = await flow({ judgeText: verdictOf('reject') })
  assert.equal(t.review.state, 'accepted')
  assert.equal(t.review.reloadDecidedBy, 'secretary')
  assert.ok(saved.gate.some(g => String(g.key).startsWith('secretary-reload:')))
  assert.ok(!fake.prompts.some(p => p.sessionId === 'worker-1'))
  assert.equal(saved.tasks.filter(x => x.owner === 'human' && x.status === 'open').length, 0)
  assert.equal(fake.followups.length, 0); assert.ok(!fake.prompts.some(p => p.sessionId === 'sec-1'), '不唤醒前台会话')
})

test('新任务仍能正常三选一，且不唤醒前台会话', async () => {
  for (const [decision, expected] of [['accept', 'accepted'], ['reject', 'rework'], ['decision', 'advise']]) {
    const { fake, t } = await flow({ judgeText: verdictOf(decision), task: { report: REPORT.replace('交回秘书统一安排重载。', '代码与单测齐全。').replace('待秘书统一重载（需要启用插件或重启生产）', '不用处理') } })
    assert.equal(fake.calls.length >= 1, true); assert.equal(t.review.state, expected); assert.equal(t.review.verdict.decision, decision)
    assert.equal(fake.followups.length, 0); assert.ok(!fake.prompts.some(p => p.sessionId === 'sec-1'))
  }
})
