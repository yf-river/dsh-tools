import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

const CATALOG = { groups: [{ id: 'codebuddy', name: 'CodeBuddy', models: [{ id: 'hy4std', name: 'Hy4', reasoning: { efforts: [{ id: 'high' }], defaultEffort: 'high' } }] }], failures: [] }
const VERDICT = JSON.stringify({ decision: 'accept', summary: '证据齐全，判定：accept', why: '改动文件：index.js；合并检查：合并检查通过（158 项全过）', evidence: ['改动文件：index.js', '合并检查：合并检查通过（158 项全过）', '原要求核对（强制）'], confidence: 'high', risk: 'low', effectiveMethod: 'no-change' })
const MERGE_OK = { ok: true, stage: 'done', syntax: { changed: [] }, tests: { total: 158, pass: 158, fail: 0, files: 15, ok: true }, durationMs: 5, note: '合并检查通过（158 项全过）', output: '' }
const REPORT = ['结论：已修好判官空正文。','新决定：无','新问题：无','改动文件：index.js','生效方式：不用处理','原要求核对（强制）：','- 修判官空正文 → 已完成（index.js）','本次要求内改动：index.js','顺手发现并修的问题：无'].join('\n')

function fakeCtx(options = {}) {
  let handler = null
  const events = {}
  const calls = []
  const logs = []
  const ctx = {
    logger: () => ({ info(msg) { logs.push(String(msg)) }, warn(msg) { logs.push(String(msg)) }, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register() {} }
      if (name === 'agents') return { get: (id) => id === 'worker-1' ? { session: { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: REPORT }] } } }] } } : undefined, list: () => [] }
      if (name === 'modelController') return { catalog: async () => JSON.parse(JSON.stringify(CATALOG)) }
      if (name === 'llm') return { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null, stream: async function* (request) {
        if (String(request.system || '').includes('后台复核判官')) { calls.push(request); const n = calls.length; const row = (options.calls || []).find(c => c.n === n) || {}; if (row.reasoningTokens) yield { type: 'usage', usage: { reasoningTokens: row.reasoningTokens, outputTokens: request.maxTokens } }; if (row.text) yield { type: 'text-delta', text: row.text }; return }
        yield { type: 'text-delta', text: '{"reply":"收到","tasks":[],"focus":[],"decisions":[],"approvals":[],"handled":[]}' }
      } }
      if (name === 'agentPresets') return { list: async () => [{ id: 'ptc', name: 'ptc' }] }
      if (name === 'sessionController') return { events: async () => ({ records: [], hasMore: false }), create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async () => ({ accepted: true }), resolveAgent: async () => ({ agent: { followup() {} } }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return { ctx, calls, logs, events,
    attach: async (id) => { for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id }, ctx: { tools: ctx.get('tools') } } }) },
    emitSession: async (session, event) => { for (const cb of events['session/event'] || []) await cb(session, event) },
    request: (body) => new Promise(resolve => { const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }; const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }; handler(req, res, { principal: { kind: 'owner' } }) }) }
}

function setupState(dir, state = {}) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const file = join(dir, 'personal-agent', 'state.json')
  writeFileSync(file, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [], ...state }))
  return file
}

function withPlugin(fn) { return async () => { const dir = mkdtempSync(join(tmpdir(), 'pa-judge-token-')); const prev = process.env.DSH_HOME; process.env.DSH_HOME = dir; try { await fn(dir) } finally { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) } } }
const wait = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms))
function judgeTask(extra = {}) { return { id: 't1', title: '判官思考自适应', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'worker-1', goal: '验证判官能拿到正文', detail: '修判官空正文', plan: '改 index.js', steps: ['核对现状', '修改实现', '验证结果'], events: [], createdAt: 1, ...extra } }
function staleTask(id, extra = {}) { return { id, title: '存量待判', owner: 'ai', state: 'done', flag: 'done', createdAt: 1, events: [], review: { state: 'pending', judgePending: true, judgeAttempts: 4, judgeLastError: '判官返回里截不出 JSON 对象', mergeCheck: '合并检查通过（158 项全过）', check: { ok: true } }, ...extra } }

test('catalog fallback to thinking effort raises the judge token budget above the fixed 8000', withPlugin(async (dir) => {
  const file = setupState(dir, { tasks: [judgeTask()], workerModelSettings: { provider: 'codebuddy', model: 'hy4std', reasoningEffort: 'high', preset: 'ptc' } })
  const fake = fakeCtx({ calls: [{ n: 1, text: VERDICT }] })
  apply(fake.ctx, { stateFile: file, mergeCheckRunner: async () => MERGE_OK })
  await wait(20); await fake.attach('sec-1')
  await fake.emitSession({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } })
  await wait(200)
  assert.equal(fake.calls.length, 1)
  assert.equal(fake.calls[0].reasoningEffort, 'high')
  assert.ok(fake.calls[0].maxTokens > 8000, 'thinking effort needs more than the fixed budget')
  assert.ok(fake.logs.some(l => l.includes('adaptive maxTokens: 8000 -> ') && l.includes('catalog-fallback')))
  const t = JSON.parse(readFileSync(file, 'utf8')).tasks.find(x => x.id === 't1')
  assert.equal(t.review.state, 'accepted')
  assert.equal(t.review.judgePending, false)
  assert.equal(t.review.judgeModel.effort, 'high')
}))

test('thinking consumes all tokens: retry grows the budget and records a growing floor instead of repeating the same failure', withPlugin(async (dir) => {
  const file = setupState(dir, { tasks: [judgeTask()], workerModelSettings: { provider: 'codebuddy', model: 'hy4std', reasoningEffort: 'high', preset: 'ptc' } })
  const fake = fakeCtx({ calls: [{ n: 1, reasoningTokens: 8000 }, { n: 2, reasoningTokens: 12000 }] })
  apply(fake.ctx, { stateFile: file, mergeCheckRunner: async () => MERGE_OK })
  await wait(20); await fake.attach('sec-1')
  await fake.emitSession({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } })
  await wait(200)
  assert.equal(fake.calls.length, 2)
  assert.ok(fake.calls[1].maxTokens > fake.calls[0].maxTokens, 'retry must not reuse the exhausted budget')
  const t = JSON.parse(readFileSync(file, 'utf8')).tasks.find(x => x.id === 't1')
  assert.equal(t.review.judgePending, true)
  assert.ok(t.review.judgeTokenFloor >= fake.calls[1].maxTokens)
  assert.match(t.review.judgeLastError, /截不出 JSON/)
  assert.ok(JSON.parse(readFileSync(file, 'utf8')).gate.some(g => String(g.key).startsWith('review-judge-failed:')))
  assert.ok(fake.logs.some(l => l.includes('effort unsupported: off -> high')))
}))

test('stale judgePending closure is idempotent, rate-limited and never clears historical data', withPlugin(async (dir) => {
  const tasks = Array.from({ length: 7 }, (_, i) => staleTask('s' + i))
  tasks.push(staleTask('keep-running', { state: 'doing', flag: 'run', review: { state: 'pending', judgePending: true, judgeAttempts: 1, judgeLastError: '判官返回里截不出 JSON 对象' } }))
  const file = setupState(dir, { tasks, gate: [{ id: 'old', key: 'done:old', title: '旧记录' }] })
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile: file, mergeCheckRunner: async () => MERGE_OK })
  await wait(30)
  const startup = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(startup.gate.filter(g => String(g.key).startsWith('review-judge-settled:')).length, 5, 'startup settles at most 5 per pass')
  const first = await fake.request({ action: 'settleStaleJudgePending', limit: 3 })
  assert.equal(first.ok, true)
  assert.equal(first.cleared.length, 2)
  assert.equal(first.candidates, 2)
  const second = await fake.request({ action: 'settleStaleJudgePending', limit: 3 })
  assert.equal(second.cleared.length, 0)
  assert.equal(second.candidates, 0)
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(saved.tasks.filter(t => t.review?.judgePending === true).length, 1)
  assert.equal(saved.tasks.find(t => t.id === 'keep-running').review.judgePending, true)
  assert.equal(saved.tasks.length, tasks.length)
  assert.ok(saved.gate.some(g => g.key === 'done:old'), 'history ledger is untouched')
  assert.equal(saved.gate.filter(g => String(g.key).startsWith('review-judge-settled:')).length, 7)
  assert.ok(saved.tasks.filter(t => t.review?.judgeSettledAt).every(t => /证据齐不返工/.test(t.review.judgeSettledReason)))
}))
