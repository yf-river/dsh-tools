import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { DECISION_CARD_POLISH_SYSTEM, buildDecisionCardPolishInput, parseDecisionCardPolish, fallbackDecisionCardPolish, decisionCardPolishJsonCandidates } from '../lib/decision-card-polish.mjs'
import { qaIdleSignalLines } from '../lib/qa.mjs'
import { createHumanTask, createSeed } from '../lib/core.mjs'

const INDEX = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const CLIENT = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const QA = readFileSync(new URL('../lib/qa.mjs', import.meta.url), 'utf8')
const README = readFileSync(new URL('../README.md', import.meta.url), 'utf8')

test('面向用户/账本/日志/QA 的文案不再出现「后台判官」', () => {
  for (const [name, text] of [['index.js', INDEX], ['lib/qa.mjs', QA], ['README.md', README], ['client.js', CLIENT]]) assert.doesNotMatch(text, /后台判官|后台复核判官/, name)
  assert.match(qaIdleSignalLines({ gate: [], tasks: [] }, 0, 100)[0], /秘书复核空转信号/)
})

test('润色提示词与解析：三段人话、不回答会怎样、原始材料只作输入', () => {
  assert.match(DECISION_CARD_POLISH_SYSTEM, /问题是什么、秘书建议怎么做及理由、不回答会怎样/)
  assert.doesNotMatch(DECISION_CARD_POLISH_SYSTEM, /什么时候要定|截止时间|最晚|deadline|"when"/)
  const material = { text: '判定依据：合并检查通过\n原要求核对 12\nWorker 汇报全文：改了 index.js' }
  const input = buildDecisionCardPolishInput(material)
  assert.match(input, /判定依据/); assert.match(input, /Worker 汇报全文/)
  assert.equal(decisionCardPolishJsonCandidates('说明```json' + JSON.stringify({ title: '先决定要不要上线' }) + '```').length, 1)
  assert.equal(parseDecisionCardPolish('不是 JSON'), null)
  const polished = parseDecisionCardPolish(JSON.stringify({ title: '先决定要不要上线', problem: '新代码还没上生产', advice: '建议秘书直接安排重载，因为改动只差生效', otherwise: '先放着，不回答就不继续' }))
  assert.equal(polished.source, 'model')
  assert.equal(polished.title, '先决定要不要上线')
  assert.ok(!('deadline' in polished) && !('when' in polished))
  assert.equal(Object.values(polished).some(v => typeof v === 'string' && /判定依据|原要求核对|合并检查/.test(v)), false)
  const fallback = fallbackDecisionCardPolish({ question: '要不要安排重载 8080', summary: '判定依据：合并检查通过' }, [{ label: '按建议办' }])
  assert.equal(fallback.source, 'fallback')
  assert.ok(fallback.title.length <= 30)
  assert.doesNotMatch(fallback.problem, /判定依据/)
  assert.ok(!('deadline' in fallback) && !('when' in fallback))
  for (const text of [INDEX, CLIENT, QA]) assert.doesNotMatch(text, /deadline|decisionPolish/, 'deadline/decisionPolish must be gone from source')
})

test('润色字段直接落成卡面字段与一键处理选项', () => {
  const state = createSeed()
  const card = createHumanTask(state, { presentationTier: 'exception', title: '先决定要不要上线', reason: '新代码还没上生产；建议秘书直接安排重载', detail: '不回答会怎样：先放着', options: ['按建议办', '先放着'] })
  assert.equal(card.options.length, 2)
  assert.ok(!('deadline' in card) && !('decisionPolish' in card))
  assert.doesNotMatch(card.detail, /什么时候要定|截止时间|最晚/)
  assert.match(card.detail, /不回答会怎样/)
})

const REPORT = [
  '结论：运行期改动已改好并在 8081 验过，交回秘书统一安排重载。',
  '新决定：无',
  '新问题：无',
  '改动文件：index.js',
  '生效方式：待秘书统一重载（需要启用插件或重启生产）。',
  '原要求核对：',
  '- 改运行期代码 → 已完成（index.js）',
  '范围外动作：无',
].join('\n')
const MERGE_OK = { ok: true, stage: 'done', syntax: { changed: [] }, tests: { total: 321, pass: 321, fail: 0, files: 44, ok: true }, durationMs: 5, note: '合并检查通过（321 项全过）', output: '' }
const verdictOf = (decision, extra = {}) => JSON.stringify({ decision, summary: '材料齐，按最终有效口径判定：' + decision, why: '依据改动文件与合并检查通过', evidence: ['改动文件：index.js', '合并检查通过（321 项全过）'], confidence: 'high', risk: 'low', effectiveMethod: 'restart', reworkItems: decision === 'reject' ? ['补一项具体产出'] : [], question: '要不要安排 8080 重载', recommend: '交回秘书统一安排', options: [], newProblems: [], ...extra })
const POLISH = JSON.stringify({ title: '先决定要不要上线', problem: '新代码还没上生产', advice: '建议秘书直接安排重载，因为改动只差生效', when: '今天内', otherwise: '先放着，不回答就不继续' })

function fakeCtx(options = {}) {
  const tools = new Map(); const events = {}; const calls = []; const prompts = []; const followups = []
  const llm = { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null,
    async *stream(request) {
      if (String(request.system || '').includes('文案助手')) { calls.push({ kind: 'polish', request }); if (options.polishText !== undefined) yield { type: 'text-delta', text: String(options.polishText) }; return }
      calls.push({ kind: 'judge', request }); yield { type: 'text-delta', text: String(options.judgeText || '') }
    } }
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
  return { id: 't1', title: '运行期改动待生效', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'worker-1',
    goal: '让运行期改动生效', detail: '目标：改运行期代码；怎么验证：8081 验证；边界：不自行重启 8080',
    plan: '改 index.js 并验证', steps: ['核对现状', '修改实现', '验证结果', '汇报产出'], briefSlice: '主线：交付生效', events: [], createdAt: 1,
    report: REPORT, ...extra }
}

async function flow(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-secretary-consistency-'))
  const prev = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    const stateFile = join(dir, 'personal-agent', 'state.json')
    writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: [task(options.task)], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [] }))
    const fake = fakeCtx({ ...options, report: options.task?.report || REPORT })
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => MERGE_OK })
    await new Promise(r => setTimeout(r, 20)); await fake.attach(); await fake.emit()
    await new Promise(r => setTimeout(r, options.wait || 200))
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    return { fake, saved, t: saved.tasks.find(x => x.id === 't1') }
  } finally { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
}

test('需重载生效属秘书可决定：不出决策卡，静默落应用内记录并验收', async () => {
  for (const decision of ['reject', 'decision']) {
    const { fake, saved, t } = await flow({ judgeText: verdictOf(decision) })
    assert.equal(t.review.state, 'accepted')
    assert.equal(t.review.verdict.decision, 'accept')
    assert.equal(t.review.reloadDecidedBy, 'secretary')
    assert.equal(saved.tasks.filter(x => x.owner === 'human' && x.status === 'open').length, 0)
    assert.ok(saved.gate.some(g => String(g.key).startsWith('secretary-reload:') && g.tier === 'inapp' && g.presentationTier === 'silent'))
    assert.match(saved.gate.find(g => String(g.key).startsWith('secretary-reload:')).title, /秘书决定安排重载并核对线上生效/)
    assert.equal(fake.prompts.length, 0, '不唤醒前台聊天')
    assert.equal(fake.followups.length, 0)
  }
})

test('例外决策卡走润色：短文本、一键处理、原始材料只留账本', async () => {
  const { fake, saved, t } = await flow({ judgeText: verdictOf('decision'), polishText: POLISH, task: { report: REPORT.replace('交回秘书统一安排重载。', '代码与单测齐全。').replace('待秘书统一重载（需要启用插件或重启生产）', '不用处理') } })
  const polishCall = fake.calls.find(c => c.kind === 'polish')
  assert.ok(polishCall)
  assert.match(polishCall.request.system, /文案助手/)
  assert.equal(polishCall.request.maxTokens, 4000)
  assert.ok(['low','high'].includes(String(polishCall.request.reasoningEffort || '')), '沿用 callModel 的既有 effort 兜底')
  assert.match(polishCall.request.messages[0].content[0].text, /Worker 汇报全文/)
  assert.equal(t.review.state, 'advise')
  const card = saved.tasks.find(x => x.owner === 'human' && x.status === 'open')
  assert.ok(card)
  assert.equal(card.title, '先决定要不要上线')
  assert.ok(card.title.length <= 30)
  assert.match(card.reason, /新代码还没上生产/)
  assert.match(card.reason, /建议秘书直接安排重载/)
  assert.match(card.detail, /不回答会怎样：先放着/)
  assert.equal(card.options.length, 2)
  assert.ok(!('deadline' in card) && !('decisionPolish' in card))
  assert.doesNotMatch(card.title + card.reason + card.detail, /判定依据|原要求核对|合并检查|Worker 汇报|范围外动作/)
  const ledger = saved.gate.find(g => String(g.key).startsWith('review-judge-material:'))
  assert.ok(ledger)
  assert.match(ledger.evidence, /判定依据/)
  assert.match(ledger.evidence, /原要求核对/)
  assert.equal(fake.prompts.length, 0)
  assert.equal(fake.followups.length, 0)
})

test('润色失败或超时退回精简原文，不阻塞出卡', async () => {
  const { saved, t } = await flow({ judgeText: verdictOf('decision'), polishText: '不是 JSON', task: { report: REPORT.replace('交回秘书统一安排重载。', '代码与单测齐全。').replace('待秘书统一重载（需要启用插件或重启生产）', '不用处理') } })
  const card = saved.tasks.find(x => x.owner === 'human' && x.status === 'open')
  assert.equal(t.review.state, 'advise')
  assert.ok(card)
  assert.ok(card.title.length <= 30)
  assert.ok(!('decisionPolish' in card) && !('deadline' in card))
  assert.match(card.detail, /不回答会怎样/)
  assert.doesNotMatch(card.title + card.reason + card.detail, /判定依据|原要求核对|合并检查/)
})