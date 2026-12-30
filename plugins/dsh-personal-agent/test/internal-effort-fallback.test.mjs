import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply } from '../index.js'

const CATALOG = {
  groups: [{ id: 'codebuddy', name: 'CodeBuddy', models: [
    { id: 'hy4std', name: 'Hy4', reasoning: { efforts: [{ id: 'high', name: 'high' }], defaultEffort: 'high' } },
    { id: 'm-off', name: 'Off', reasoning: { efforts: [{ id: 'off', name: 'off' }, { id: 'high', name: 'high' }], defaultEffort: 'off' } },
  ] }], failures: [] }

const VERDICT = JSON.stringify({ decision: 'accept', summary: '证据齐全，判定：accept', why: '改动文件：client.js；合并检查：合并检查通过（158 项全过）', evidence: ['改动文件：client.js', '合并检查：合并检查通过（158 项全过）', '原要求核对（强制）'], confidence: 'high', risk: 'low', effectiveMethod: 'hot-reload', reworkItems: [], question: '', recommend: '', options: [], newProblems: [] })
const MERGE_OK = { ok: true, stage: 'done', syntax: { changed: [] }, tests: { total: 158, pass: 158, fail: 0, files: 15, ok: true }, durationMs: 5, note: '合并检查通过（158 项全过）', output: '' }
const REPORT = ['结论：已调整展示顺序，8081 两种宽度都验证过。', '新决定：无', '新问题：无', '改动文件：/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/client.js', '生效方式：已热加载。', '原要求核对（强制）：', '- 只调顺序 → 已完成（client.js）', '本次要求内改动：client.js', '顺手发现并修的问题：无'].join('\n')

function fakeCtx() {
  let handler = null
  const events = {}
  const streams = []
  const calls = []
  const logs = []
  const ctx = {
    logger: () => ({ info(msg) { logs.push(String(msg)) }, warn(msg) { logs.push(String(msg)) }, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register() {} }
      if (name === 'agents') return { get: (id) => id === 'worker-1' ? { session: { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: REPORT }] } } }] } } : undefined, list: () => [] }
      if (name === 'modelController') return { catalog: async () => JSON.parse(JSON.stringify(CATALOG)) }
      if (name === 'llm') return { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null, stream: async function* (request) { streams.push(request); if (String(request.system || '').includes('后台复核判官')) { calls.push(request); yield { type: 'text-delta', text: VERDICT } } else yield { type: 'text-delta', text: '{"reply":"收到","tasks":[],"focus":[],"decisions":[],"approvals":[],"handled":[]}' } } }
      if (name === 'agentPresets') return { list: async () => [{ id: 'ptc', name: 'ptc' }] }
      if (name === 'sessionController') return { events: async () => ({ records: [], hasMore: false }), create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async () => ({ accepted: true }), resolveAgent: async () => ({ agent: { followup() {} } }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' } ) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return { ctx, streams, calls, logs, events,
    attach: async (id) => { for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id }, ctx: { tools: ctx.get('tools') } } }) },
    emitSession: async (session, event) => { for (const cb of events['session/event'] || []) await cb(session, event) },
    request: (body) => new Promise((resolve) => {
      const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    }) }
}

function setupState(dir, state = {}) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const file = join(dir, 'personal-agent', 'state.json')
  writeFileSync(file, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [], ...state }))
  return file
}

function withPlugin(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pa-effort-'))
    const prev = process.env.DSH_HOME; process.env.DSH_HOME = dir
    try { await fn(dir) } finally { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
  }
}

const wait = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(fn, timeout = 5000) {
  const deadline = Date.now() + timeout
  for (;;) { let v; try { v = await fn() } catch { v = false }; if (v) return v; if (Date.now() > deadline) throw new Error('waitFor timeout'); await wait(20) }
}

function judgeTask() { return { id: 't1', title: '判官档位回退', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'worker-1', goal: '验证判官能拿到正文', detail: '只调代码', plan: '改 index.js', steps: ['核对现状', '修改实现', '验证结果'], events: [], createdAt: 1 } }

test('judge off request falls back to catalog effort high and completes model -> state -> notice', withPlugin(async (dir) => {
  const file = setupState(dir, { tasks: [judgeTask()], workerModelSettings: { provider: 'codebuddy', model: 'hy4std', reasoningEffort: 'high', preset: 'ptc' } })
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile: file, mergeCheckRunner: async () => MERGE_OK })
  await wait(20)
  await fake.attach('sec-1')
  await fake.emitSession({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } })
  await waitFor(async () => {
    const s = JSON.parse(readFileSync(file, 'utf8'))
    return s.tasks.find(x => x.id === 't1')?.review?.state === 'accepted' && s.gate.some(g => String(g.key).startsWith('review-judge:'))
  })
  assert.equal(fake.calls.length, 1)
  assert.equal(fake.calls[0].reasoningEffort, 'high')
  assert.ok(fake.calls[0].maxTokens > 8000)
  assert.ok(fake.logs.some(l => l.includes('effort unsupported: off -> high')))
  assert.ok(fake.logs.some(l => l.includes('adaptive maxTokens: 8000 -> ' + fake.calls[0].maxTokens) && l.includes('catalog-fallback')))
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  const t = saved.tasks.find(x => x.id === 't1')
  assert.equal(t.review.state, 'accepted')
  assert.equal(t.review.judgePending, false)
  assert.equal(t.review.judgeModel.effort, 'high')
  assert.ok(saved.gate.some(g => String(g.key).startsWith('review-judge:') && g.tier === 'inapp'))
}))

test('chat keeps an effort the model supports', withPlugin(async (dir) => {
  const file = setupState(dir, { workerModelSettings: { provider: 'codebuddy', model: 'm-off', reasoningEffort: 'off', preset: 'ptc' } })
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile: file })
  const res = await fake.request({ action: 'chat', message: '你好' })
  assert.equal(res.ok, true)
  assert.ok(fake.streams.some(s => s.reasoningEffort === 'off'))
  assert.equal(fake.logs.some(l => l.includes('effort unsupported')), false)
}))

test('judge still requests off and 8000 tokens; callModel owns the fallback', withPlugin(async (dir) => {
  const file = setupState(dir, {})
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile: file })
  const INDEX = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(INDEX, /maxTokens: 8000, reasoningEffort: 'off'/)
  assert.match(INDEX, /await supportedReasoningEfforts\(ms.provider, ms.model\)/)
  const res = await fake.request({ action: 'chat', message: '你好' })
  assert.equal(res.ok, true)
  assert.equal(fake.streams[0].reasoningEffort, 'low')
}))
