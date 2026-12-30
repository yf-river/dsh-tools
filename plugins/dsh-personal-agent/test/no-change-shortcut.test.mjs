import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { effectMethodFromReport, doneTaskNoChangeNeeded } from '../lib/core.mjs'
import { REVIEW_JUDGE_SYSTEM } from '../lib/review-judge.mjs'

const INDEX = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const MERGE_OK = { ok: true, stage: 'done', syntax: { changed: [] }, tests: { total: 354, pass: 354, fail: 0, files: 55, ok: true }, durationMs: 5, note: '合并检查通过（354 项全过）', output: '' }

const readonlyReport = (phrase = '不用处理') => [
  '结论：只读查因完成，结论已写进证据目录，未改任何源码与生产路径。',
  '新决定：无',
  '新问题：无',
  '改动文件：无',
  '生效方式：' + phrase + '。',
  '原要求核对（强制）：',
  '- 只读核对 → 已完成（本次汇报）',
  '本次要求内改动：无',
  '顺手发现并修的问题：无',
].join('\n')
const docReport = readonlyReport('不用处理（纯只读验收，无代码变更、无重启）').replace('只读查因', '文档类核对')
const runtimeReport = [
  '结论：运行期改动已改好并在 8081 验过，交回秘书统一安排重载。',
  '新决定：无',
  '新问题：无',
  '改动文件：index.js',
  '生效方式：待秘书统一重载（需要启用插件或重启生产）。',
  '原要求核对（强制）：',
  '- 改运行期代码 → 已完成（index.js）',
  '本次要求内改动：index.js',
  '顺手发现并修的问题：无',
].join('\n')
const verdictOf = (decision, extra = {}) => JSON.stringify({ decision, summary: '材料齐，按最终口径判定：' + decision, why: '依据改动文件与合并检查通过', evidence: ['改动文件：index.js', '合并检查通过（354 项全过）'], confidence: 'high', risk: 'low', effectiveMethod: 'restart', reworkItems: [], question: '', recommend: '', options: [], newProblems: [], ...extra })

function fakeCtx(options = {}) {
  const tools = new Map(); const events = {}; const calls = []; const prompts = []; const followups = []
  let handler = null
  const llm = { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null,
    async *stream(request) {
      if (String(request.system || '').includes('文案助手')) { calls.push({ kind: 'polish', request }); yield { type: 'text-delta', text: String(options.polishText || '') }; return }
      calls.push({ kind: 'judge', request })
      yield { type: 'text-delta', text: String(options.judgeText || verdictOf('accept')) }
    } }
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'llm') return llm
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: id => id === 'worker-1' ? { status: 'running', session: { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: options.report || readonlyReport() }] } } }] } } : undefined, list: () => [] }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async req => { prompts.push(req); return { accepted: true } }, resolveAgent: async () => ({ agent: { followup: msg => followups.push(msg) } }), events: async () => ({ records: [] }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return { ctx, calls, prompts, followups, events, tools,
    attach: async () => { for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id: 'sec-1' }, ctx: { tools: ctx.get('tools') } } }) },
    emit: async () => { for (const cb of events['session/event'] || []) await cb({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } }) },
    request: (body) => new Promise(resolve => { const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }; const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }; handler(req, res, { principal: { kind: 'owner' } }) }),
  }
}

function task(extra = {}) {
  return { id: 't1', title: '只读查因核对', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'worker-1',
    goal: '只读核对交付类型', detail: '只读核对，不改代码、不重启服务', plan: '核对现状并汇报', steps: ['核对现状', '汇报产出'], events: [], createdAt: 1, ...extra }
}

async function flow(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-no-change-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    const stateFile = join(dir, 'personal-agent', 'state.json')
    writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: [task(options.task)], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [], nowDelivered: 0, deliveredToday: 0 }))
    const fake = fakeCtx({ ...options, report: options.task?.report || options.report || readonlyReport() })
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => MERGE_OK, mergeCheckMaxFixes: 0 })
    await new Promise(resolve => setTimeout(resolve, 20)); await fake.attach(); await fake.emit()
    await new Promise(resolve => setTimeout(resolve, options.wait || 260))
    if (options.again) { await fake.emit(); await new Promise(resolve => setTimeout(resolve, 200)) }
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    return { fake, saved, t: saved.tasks.find(x => x.id === 't1'), stateFile }
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
}

test('汇报解析：只读/文档类写不用处理即 no-change，运行期改动仍按 restart-or-enable', () => {
  assert.equal(effectMethodFromReport({ report: readonlyReport() }), 'no-change')
  assert.equal(effectMethodFromReport({ report: docReport }), 'no-change')
  assert.equal(effectMethodFromReport({ report: readonlyReport('不用处理，未改配置、账本、源码或生产路径，无需启用插件或重启生产') }), 'no-change')
  assert.equal(effectMethodFromReport({ report: runtimeReport }), 'restart-or-enable')
  assert.equal(doneTaskNoChangeNeeded({ report: readonlyReport(), review: { conclusion: '只读查因完成' } }), true)
})

test('三类分流：只读与文档交付判定前短路，不调判官、不出卡、静默落账', async () => {
  for (const [label, report] of [['只读', readonlyReport()], ['文档', docReport]]) {
    const { fake, saved, t } = await flow({ report, judgeText: verdictOf('decision') })
    assert.equal(fake.calls.length, 0, label + ' delivery never calls the judge')
    assert.equal(t.review.state, 'accepted')
    assert.equal(t.review.judgeSource, 'no-change-shortcut')
    assert.equal(t.review.effectiveMethod, 'no-change')
    assert.equal(t.effectiveMethod, 'no-change')
    assert.ok(Number(t.acceptedAt) > 0); assert.ok(Number(t.effectiveAt) > 0)
    assert.equal(saved.tasks.filter(x => x.owner === 'human' && x.kind === 'decision' && x.status === 'open').length, 0, 'no decision card')
    assert.ok(saved.gate.some(g => String(g.key).startsWith('review-no-change:') && g.presentationTier === 'silent' && g.tier === 'inapp'))
    assert.ok(saved.gate.some(g => String(g.key).startsWith('effective:t1')))
    assert.equal(fake.followups.length, 0); assert.ok(!fake.prompts.some(p => p.sessionId === 'sec-1'))
    assert.equal(saved.nowDelivered, 0, '不占主动提醒额度')
    assert.equal(saved.gate.every(g => g.tier === 'inapp'), true)
    assert.ok(!saved.gate.some(g => String(g.key).startsWith('review-judge:')))
  }
})

test('运行期代码改动仍走原判定三选一，需重载由秘书直接决定不出卡', async () => {
  const { fake, saved, t } = await flow({ report: runtimeReport, judgeText: verdictOf('reject') })
  assert.equal(fake.calls.filter(c => c.kind === 'judge').length >= 1, true)
  assert.equal(t.review.state, 'accepted')
  assert.equal(t.review.reloadDecidedBy, 'secretary')
  assert.ok(saved.gate.some(g => String(g.key).startsWith('secretary-reload:')))
  assert.equal(saved.tasks.filter(x => x.owner === 'human' && x.kind === 'decision' && x.status === 'open').length, 0)
  assert.equal(fake.followups.length, 0); assert.ok(!fake.prompts.some(p => p.sessionId === 'sec-1'))
})

test('no-change 短路幂等可重入：重复交回不重复落账、不重开判定、不出卡', async () => {
  const { fake, saved, t } = await flow({ report: readonlyReport(), again: true })
  assert.equal(fake.calls.length, 0)
  assert.equal(saved.gate.filter(g => String(g.key).startsWith('review-no-change:')).length, 1)
  assert.equal(saved.gate.filter(g => String(g.key) === 'effective:t1').length, 1)
  assert.equal(saved.tasks.filter(x => x.owner === 'human').length, 0)
  assert.equal(t.review.state, 'accepted'); assert.equal(t.effectiveMethod, 'no-change')
})

test('汇报文案与判官条款：只读类生效方式写不用处理，待秘书重载条款限定运行期代码改动', () => {
  assert.match(INDEX, /只读\/文档\/实验类任务的生效方式统一写「不用处理」/)
  assert.match(INDEX, /只读\/文档\/实验类任务统一写「不用处理」/)
  assert.match(REVIEW_JUDGE_SYSTEM, /仅在本次确有插件运行期代码改动/)
  assert.match(REVIEW_JUDGE_SYSTEM, /只读查因\/只读调研\/文档类\/实验类且生效方式写「不用处理」的按 no-change 处理/)
  assert.match(REVIEW_JUDGE_SYSTEM, /模板措辞不算需秘书动作/)
  assert.match(INDEX, /noticeRuntimeCodeChange/)
  assert.match(INDEX, /judgeSource: 'no-change-shortcut'/)
})
