import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply, stateDigest } from '../index.js'
import { selectRetroBackfill, retroNeedsBackfill, withRetroRetryReminder } from '../lib/retro-backfill.mjs'
import { buildRetroPrompt } from '../lib/retro.mjs'

const GOOD_RETRO = JSON.stringify({ findings: [{ dimension: '交付', type: '方案可以更优', evidence: '只交回结论没有测试路径', suggestion: '交付时附测试路径与断言', target: 'skill', basis: '成熟做法把验证命令写进交付', gap: '缺验证路径', benefit: '省一轮追问', how: '在模板加一行验证命令', risk: '低', cardTitle: '交付附上测试路径', cardAction: '在交付模板加验证命令一行', cardWhy: '现在只给结论，复核要再问一轮' }] })
const NONE_RETRO = JSON.stringify({ none: true })

function fakeCtx(options = {}) {
  const calls = []; const logs = []; const prompts = []; const events = {}
  const texts = Array.isArray(options.texts) ? [...options.texts] : [GOOD_RETRO]
  const llm = { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null,
    async *stream(request) {
      calls.push(request)
      if (options.firstError && calls.length === 1) { yield { type: 'finish', reason: { kind: 'error', failure: { message: 'model does not support reasoning effort', code: 'UNSUPPORTED_REASONING_EFFORT' } } }; return }
      const t = texts.length > 1 ? texts.shift() : texts[0]; yield { type: 'text-delta', text: t || '' }
    } }
  const ctx = {
    logger: () => ({ info(m) { logs.push(String(m)) }, warn(m) { logs.push(String(m)) }, error() {} }),
    get(name) {
      if (name === 'llm') return llm
      if (name === 'webServer') return { register(route) { ctx._handler = route.handler; return () => {} } }
      if (name === 'tools') return { register() {} }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'modelController') return { catalog: async () => ({ groups: [], failures: [] }) }
      if (name === 'agentPresets') return { list: async () => [{ id: 'ptc' }] }
      if (name === 'sessionController') return { events: async () => ({ records: [], hasMore: false }), create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async (req) => { prompts.push(req); return { accepted: true } } }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else cb({}); return } cb(ctx) },
    effect(fn) { return fn() },
    request: (body) => new Promise(resolve => { const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }; const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }; ctx._handler(req, res, { principal: { kind: 'owner' } }) }),
  }
  return { ctx, calls, logs, prompts }
}

function task(id, extra = {}) { return { id, title: '补跑任务 ' + id, owner: 'ai', kind: 'work', state: 'done', acceptedAt: 100, effectiveAt: 110, createdAt: Number(id.replace(/\D/g, '')) || 1, events: [], report: '已交回', ...extra } }
function setup(tasks, texts, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-retro-fix-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  const stateFile = join(dir, 'personal-agent', 'state.json')
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks, decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [] }))
  const fake = fakeCtx({ ...options, texts })
  apply(fake.ctx, { stateFile })
  return { dir, prevHome, stateFile, fake, saved: () => JSON.parse(readFileSync(stateFile, 'utf8')), cleanup: () => { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) } }
}

test('复盘调用关闭思考并继承 Worker 模型：来源记录不变，判官口径不受影响', async () => {
  const env = setup([task('t1')], [NONE_RETRO])
  try {
    await env.fake.ctx.request({ action: 'retroRun', id: 't1', force: true })
    const c = env.fake.calls[0]
    assert.equal(c.reasoningEffort, 'off'); assert.equal(c.maxTokens, 2200)
    assert.equal(c.provider, 'codebuddy'); assert.match(c.model, /.+/ )
    assert.ok(env.fake.logs.some(l => l.includes('personal-agent internal LLM') && l.includes('effort=off') && l.includes('source=')))
    const t = env.saved().tasks[0]
    assert.equal(String(t.retro.error || ''), ''); assert.equal(t.retro.none, true); assert.equal(t.retro.raw, NONE_RETRO)
  } finally { env.cleanup() }
})

test('空正文或 bad_output 重试一次并带提醒，仍失败才标 bad_output 留痕', async () => {
  const prompt = buildRetroPrompt(task('t1'), { known: '' })
  const retry = withRetroRetryReminder(prompt)
  assert.match(retry.user, /重试提醒/); assert.equal(retry.system, prompt.system)
  const ok = setup([task('t2')], ['', NONE_RETRO])
  try {
    await ok.fake.ctx.request({ action: 'retroRun', id: 't2', force: true })
    assert.equal(ok.fake.calls.length, 2); assert.equal(ok.fake.calls[0].reasoningEffort, 'off'); assert.equal(ok.fake.calls[1].reasoningEffort, 'off')
    assert.equal(ok.fake.calls[1].maxTokens, 12000); assert.match(ok.fake.calls[1].messages[0].content[0].text, /重试提醒/)
    assert.ok(ok.fake.logs.some(l => l.includes('retro retry')))
    assert.equal(String(ok.saved().tasks[0].retro.error || ''), '')
  } finally { ok.cleanup() }
  const bad = setup([task('t3')], ['', 'not-json'])
  try {
    await bad.fake.ctx.request({ action: 'retroRun', id: 't3', force: true })
    assert.equal(bad.fake.calls.length, 2); assert.equal(bad.saved().tasks[0].retro.error, 'bad_output')
    assert.ok(bad.fake.logs.some(l => l.includes('retro bad_output after retry')))
  } finally { bad.cleanup() }
})

test('模型目录不支持 off 档位时回退继承 Worker 档位并放大输出预算', async () => {
  const env = setup([task('t4')], [NONE_RETRO], { firstError: true })
  try {
    await env.fake.ctx.request({ action: 'retroRun', id: 't4', force: true })
    assert.equal(env.fake.calls.length, 2)
    assert.equal(env.fake.calls[0].reasoningEffort, 'off')
    assert.notEqual(env.fake.calls[1].reasoningEffort, 'off', '回退到 Worker 继承档位')
    assert.equal(env.fake.calls[1].maxTokens, 12000)
    assert.match(env.fake.calls[1].messages[0].content[0].text, /重试提醒/)
    assert.ok(env.fake.logs.some(l => l.includes('off unsupported by model catalog')))
    assert.equal(String(env.saved().tasks[0].retro.error || ''), '')
  } finally { env.cleanup() }
})

test('静默兜底候选：已验收但无复盘、以及 bad_output 需要补；成功复盘与人类任务不补', () => {
  const state = { tasks: [ task('t1', { retro: null }), task('t2', { retro: { error: 'bad_output', raw: '', findings: [], none: true } }), task('t3', { retro: { error: '', raw: NONE_RETRO, findings: [], none: true } }), task('t4', { owner: 'human', retro: null }), task('t5', { owner: 'ai', state: 'doing', acceptedAt: 0, effectiveAt: 0, retro: null }) ] }
  assert.deepEqual(selectRetroBackfill(state, { limit: 50 }), ['t1', 't2'])
  assert.equal(retroNeedsBackfill(state.tasks[2]), false)
  assert.equal(retroNeedsBackfill(state.tasks[3]), false)
  assert.equal(retroNeedsBackfill(state.tasks[4]), false)
  assert.deepEqual(selectRetroBackfill(state, { ids: ['t2', 't3'], limit: 50 }), ['t2'])
  assert.deepEqual(selectRetroBackfill(state, { limit: 1 }), ['t1'])
})

test('存量补跑幂等可重入：批量动作限流预算、二次调用不再重复补', async () => {
  const bad = (id) => task(id, { retro: { ranAt: 1, error: 'bad_output', raw: '', findings: [], none: true } })
  const env = setup([bad('t1'), bad('t2'), task('t3', { retro: null })], [NONE_RETRO])
  try {
    const first = await env.fake.ctx.request({ action: 'retroBackfill', limit: 2, intervalMs: 0 })
    assert.equal(first.ok, true); assert.equal(first.budget, 2); assert.deepEqual(first.ids, ['t1', 't2'])
    assert.equal(first.remaining, 1); assert.equal(first.nextId, 't3')
    assert.equal(env.fake.calls.length, 2)
    const saved = env.saved()
    assert.ok(saved.tasks.slice(0, 2).every(t => !t.retro.error && t.retro.raw === NONE_RETRO))
    assert.equal(saved.tasks.filter(t => (t.events || []).some(e => e.type === 'retro')).length, 2)
    const second = await env.fake.ctx.request({ action: 'retroBackfill', limit: 2, intervalMs: 0 })
    assert.deepEqual(second.ids, ['t3']); assert.equal(second.remaining, 0)
    const third = await env.fake.ctx.request({ action: 'retroBackfill', limit: 2, intervalMs: 0 })
    assert.deepEqual(third.ids, []); assert.equal(env.fake.calls.length, 3)
    assert.ok(!env.fake.prompts.some(p => p.sessionId === 'sec-1'), '不唤醒前台聊天会话')
    assert.equal(typeof stateDigest(env.saved()), 'string')
  } finally { env.cleanup() }
})