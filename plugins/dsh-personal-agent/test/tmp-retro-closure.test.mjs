import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply } from '../index.js'
import { parseRetro } from '../lib/retro.mjs'

const BODY = '{"none":true}'
const EVIDENCE = '/data/ida/ai/secretary-workspace/evidence/retro-fix-20261229/8081-real-model-compare.json'

function fakeCtx(streams, catalog) {
  const calls = []; const logs = []
  const llm = {
    listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null,
    async *stream(request) {
      calls.push(request)
      for (const chunk of streams[Math.min(calls.length - 1, streams.length - 1)]) yield chunk
    }
  }
  const ctx = {
    logger: () => ({ info(m) { logs.push(String(m)) }, warn(m) { logs.push(String(m)) }, error() {} }),
    get(name) {
      if (name === 'llm') return llm
      if (name === 'modelController') return { catalog: async () => ({ groups: catalog || [], failures: [] }) }
      if (name === 'webServer') return { register(route) { ctx._handler = route.handler; return () => {} } }
      if (name === 'tools') return { register() {} }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'agentPresets') return { list: async () => [{ id: 'ptc' }] }
      if (name === 'sessionController') return { events: async () => ({ records: [], hasMore: false }), create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async () => ({ accepted: true }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on() { return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else cb({}); return } cb(ctx) },
    effect(fn) { return fn() },
    request: (body) => new Promise(resolve => { const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }; const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }; ctx._handler(req, res, { principal: { kind: 'owner' } }) }),
  }
  return { ctx, calls, logs }
}

function setup(streams, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-retro-closure-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  const stateFile = join(dir, 'personal-agent', 'state.json')
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const task = { id: 't1', title: '复盘闭环验证', owner: 'ai', kind: 'work', state: 'done', acceptedAt: 100, effectiveAt: 110, createdAt: 1, events: [], report: '已交回' }
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: [task], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [], workerModelSettings: options.workerModel }))
  const fake = fakeCtx(streams, options.catalog)
  apply(fake.ctx, { stateFile })
  return { fake, saved: () => JSON.parse(readFileSync(stateFile, 'utf8')), cleanup: () => { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) } }
}

test('复盘调用把流式分片汇总成模型正文并落到复盘留痕', async () => {
  const chunks = [{ type: 'text-delta', text: '{"no' }, { type: 'text-delta', text: 'ne":true}' }, { type: 'usage', usage: { outputTokens: 12 } }, { type: 'finish', reason: { kind: 'stop' } }]
  const env = setup([[chunks[0], chunks[1], chunks[2], chunks[3]]])
  try {
    const res = await env.fake.ctx.request({ action: 'retroRun', id: 't1', force: true })
    assert.equal(res.ok, true)
    assert.equal(env.fake.calls.length, 1)
    const call = env.fake.calls[0]
    assert.equal(call.reasoningEffort, 'off'); assert.equal(call.maxTokens, 2200); assert.deepEqual(call.tools, [])
    assert.match(call.system, /复盘评估者/); assert.match(call.messages[0].content[0].text, /任务：/)
    const retro = env.saved().tasks[0].retro
    assert.equal(retro.raw, BODY)
    assert.ok(!retro.error)
    assert.equal(retro.none, true)
    assert.ok(!parseRetro(retro.raw).error)
    assert.ok(env.fake.logs.some(l => l.includes('retro raw parsed keys=none attempt=1')))
    assert.ok(env.saved().tasks[0].events.some(e => e.type === 'retro'))
  } finally { env.cleanup() }
})

test('off 档位被模型目录回退后，调用前已是 Worker 档位；模型拒绝仍走重试拿到正文', async () => {
  const catalog = [{ id: 'codebuddy', name: 'codebuddy', models: [{ id: 'hy4std', name: 'Hy4', reasoning: { efforts: [{ id: 'high', name: 'high' }], defaultEffort: 'high' } }] }]
  const offFail = [{ type: 'finish', reason: { kind: 'error', failure: { message: 'provider "codebuddy" model "hy4std" does not support reasoning effort "off"', code: 'UNSUPPORTED_REASONING_EFFORT' } } }]
  const okBody = [{ type: 'text-delta', text: '' }, { type: 'block-end', index: 0, block: { type: 'text', text: BODY } }, { type: 'usage', usage: { outputTokens: 1751 } }, { type: 'finish', reason: { kind: 'stop' } }]
  const env = setup([offFail, okBody], { catalog, workerModel: { provider: 'codebuddy', model: 'hy4std', reasoningEffort: 'high' } })
  try {
    await env.fake.ctx.request({ action: 'retroRun', id: 't1', force: true })
    assert.equal(env.fake.calls.length, 2)
    assert.equal(env.fake.calls[0].reasoningEffort, 'high')
    const retry = env.fake.calls[1]
    assert.equal(retry.model, 'hy4std'); assert.equal(retry.reasoningEffort, 'high'); assert.equal(retry.maxTokens, 12000)
    assert.match(retry.messages[0].content[0].text, /重试提醒/)
    const retro = env.saved().tasks[0].retro
    assert.equal(retro.raw, BODY); assert.ok(!retro.error); assert.equal(retro.none, true)
    assert.ok(!parseRetro(retro.raw).error)
    assert.ok(env.fake.logs.some(l => l.includes('retro retry') && l.includes('off unsupported')))
    assert.ok(env.fake.logs.some(l => l.includes('attempt=2')))
  } finally { env.cleanup() }
})

test('只读核对真实模型证据：继承档位返回可解析正文，off 档位被拒绝', () => {
  const rows = JSON.parse(readFileSync(EVIDENCE, 'utf8'))
  const high = rows.find(r => r.step === 'callModel-equivalent' && r.effort === 'high')
  const off = rows.find(r => r.step === 'callModel-equivalent' && r.effort === 'off')
  assert.ok(high && high.textChars > 0)
  assert.equal(high.textHead, BODY)
  assert.ok(!high.parsed.error)
  assert.equal(high.parsed.none, true)
  assert.equal(off.textChars, 0)
  assert.match(off.finish, /UNSUPPORTED_REASONING_EFFORT/)
})
