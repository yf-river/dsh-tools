import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// 单测不连真实 OpenViking：默认指向必然拒绝连接的本地端口。
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply } from '../index.js'

const CATALOG = {
  default: { provider: 'codebuddy', model: 'm-flash', reasoningEffort: 'low' },
  routableProviders: ['codebuddy', 'workbuddy'],
  failures: [],
  groups: [
    { id: 'codebuddy', name: 'CodeBuddy', models: [
      { id: 'm-flash', name: 'Flash', description: '快', reasoning: { efforts: [{ id: 'low', name: '低' }, { id: 'high', name: '高' }], defaultEffort: 'low' } },
      { id: 'm-pro', name: 'Pro', reasoning: { efforts: [{ id: 'low', name: '低' }, { id: 'medium', name: '中' }, { id: 'high', name: '高' }], defaultEffort: 'low' } },
      { id: 'm-plain', name: 'Plain' },
    ] },
    { id: 'workbuddy', name: 'WorkBuddy', models: [{ id: 'w-1', name: 'W1', reasoning: { efforts: [{ id: 'off', name: 'Off' }, { id: 'low', name: '低' }, { id: 'high', name: '高' }], defaultEffort: 'high' } }] },
    { id: 'deepseek-official', name: 'DeepSeek', models: [{ id: 'd-1', name: 'D1', reasoning: { efforts: [{ id: 'off', name: 'Off' }, { id: 'high', name: '高' }], defaultEffort: 'high' } }] },
  ],
}

function fakeCtx() {
  let handler = null
  const tools = new Map()
  const events = {}
  const selects = []
  const creates = []
  let createdCount = 0
  const presets = [{ id: 'ptc', name: 'ptc' }, { id: 'buddy', name: 'buddy' }, { id: 'workerplus', name: 'Worker Plus' }]
  const streams = []
  const logs = []
  const sessionEvents = []
  const ctx = {
    logger: () => ({ info(msg) { logs.push(String(msg)) }, warn(msg) { logs.push(String(msg)) }, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'modelController') return { catalog: async () => JSON.parse(JSON.stringify(CATALOG)) }
      if (name === 'llm') return { stream: async function* (request) { streams.push(request); yield { type: 'text-delta', text: '{"reply":"收到","tasks":[],"focus":[],"decisions":[],"approvals":[],"handled":[]}' } } }
      if (name === 'agentPresets') return { list: async () => presets }
      if (name === 'sessionController') return {
        events: async () => ({ records: sessionEvents, hasMore: false }),
        create: async (args) => { creates.push(args); return { sessionId: 'w-' + (++createdCount) } },
        rename: async () => {},
        selectModel: async (args) => { selects.push(args) },
        prompt: async () => ({ accepted: true }),
      }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      if (name === 'permissionPresets') return { set() {} }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return {
    ctx, tools, selects, creates, streams, logs, sessionEvents,
    request: (body) => new Promise((resolve) => {
      const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    }),
  }
}

function setupState(dir, state = {}) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [], ...state }))
  return stateFile
}

function withPlugin(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pa-wm-'))
    const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
    try { await fn(dir) } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
  }
}

test('worker model settings use plugin defaults and ignore stale legacy secretary modelSettings', withPlugin(async (dir) => {
  const stateFile = setupState(dir, { modelSettings: { provider: 'codebuddy', model: 'm-pro', reasoningEffort: 'high', preset: 'buddy' } })
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile })
  const opts = await fake.request({ action: 'modelOptions', target: 'worker' })
  assert.equal(opts.ok, true)
  assert.equal(opts.catalogSource, 'modelController')
  assert.equal(opts.current.configured, false)
  assert.equal(opts.workerCurrent.provider, 'codebuddy')
  assert.equal(opts.workerCurrent.model, 'deepseek-v4.1-flash')
  assert.equal(opts.workerCurrent.reasoningEffort, 'low')
  assert.equal(Object.prototype.hasOwnProperty.call(opts, 'secretaryCurrent'), false)
  assert.equal(opts.target, 'worker')
  const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(saved.modelSettings.model, 'm-pro')
}))

test('worker model save persists separately and does not touch secretary modelSettings', withPlugin(async (dir) => {
  const orig = { provider: 'codebuddy', model: 'm-flash', reasoningEffort: 'low', preset: 'ptc' }
  const stateFile = setupState(dir, { modelSettings: { ...orig, buddyPreset: 'buddy', consultPreset: 'consult' } })
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile })
  const res = await fake.request({ action: 'workerModelSave', provider: 'codebuddy', model: 'm-pro', reasoningEffort: 'medium', preset: 'workerplus' })
  assert.equal(res.ok, true)
  assert.deepEqual(res.workerModel, { provider: 'codebuddy', model: 'm-pro', reasoningEffort: 'medium', preset: 'workerplus' })
  const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.deepEqual(saved.workerModelSettings, { provider: 'codebuddy', model: 'm-pro', reasoningEffort: 'medium', preset: 'workerplus' })
  assert.deepEqual(saved.modelSettings, { ...orig, buddyPreset: 'buddy', consultPreset: 'consult' })
  const opts = await fake.request({ action: 'modelOptions', target: 'worker' })
  assert.equal(opts.workerCurrent.configured, true)
  assert.equal(opts.current.model, 'm-pro')
  assert.equal(opts.current.reasoningEffort, 'medium')
  assert.deepEqual(opts.models.map(m => m.id), ['m-flash', 'm-pro', 'm-plain'])
  assert.deepEqual(opts.efforts.map(e => e.id), ['low', 'medium', 'high'])
  assert.equal(opts.defaultEffort, 'low')
  const defaultOpts = await fake.request({ action: 'modelOptions' })
  assert.equal(defaultOpts.target, 'worker')
  assert.equal(defaultOpts.workerCurrent.model, 'm-pro')
  assert.equal(Object.prototype.hasOwnProperty.call(defaultOpts, 'secretaryCurrent'), false)
  assert.deepEqual(defaultOpts.providers, opts.providers)
  assert.deepEqual(defaultOpts.catalog, opts.catalog)
}))

test('worker modelOptions come from the DSH catalog; provider switch returns its models and efforts', withPlugin(async (dir) => {
  const stateFile = setupState(dir, {})
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile })
  const wrk = await fake.request({ action: 'modelOptions', target: 'worker' })
  assert.equal(wrk.ok, true)
  assert.equal(wrk.target, 'worker')
  assert.deepEqual(wrk.providers.map(p => p.id), ['codebuddy', 'workbuddy', 'deepseek-official'])
  const w = await fake.request({ action: 'modelOptions', target: 'worker', provider: 'workbuddy' })
  assert.deepEqual(w.models.map(m => m.id), ['w-1'])
  assert.deepEqual(w.efforts.map(e => e.id), ['off', 'low', 'high'])
  assert.equal(w.defaultEffort, 'high')
  const plain = await fake.request({ action: 'modelOptions', target: 'worker', provider: 'codebuddy', model: 'm-plain' })
  assert.deepEqual(plain.efforts, [])
  assert.equal(plain.defaultEffort, '')
}))

test('worker model save validates provider, model, effort and preset', withPlugin(async (dir) => {
  const stateFile = setupState(dir, {})
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile })
  const bad = [
    { provider: 'nope', model: 'm-flash', reasoningEffort: '' },
    { provider: 'codebuddy', model: 'nope', reasoningEffort: '' },
    { provider: 'codebuddy', model: 'm-pro', reasoningEffort: 'extreme' },
    { provider: 'codebuddy', model: 'm-flash', reasoningEffort: 'off' },
    { provider: 'codebuddy', model: 'm-plain', reasoningEffort: 'high' },
    { provider: 'codebuddy', model: 'm-flash', reasoningEffort: '', preset: 'nope' },
  ]
  for (const body of bad) {
    const res = await fake.request({ action: 'workerModelSave', ...body })
    assert.equal(res.ok, false, JSON.stringify(body))
    assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).workerModelSettings, undefined)
  }
  const plainOk = await fake.request({ action: 'workerModelSave', provider: 'codebuddy', model: 'm-plain', reasoningEffort: '' })
  assert.equal(plainOk.ok, true)
  assert.equal(plainOk.workerModel.reasoningEffort, '')
  const high = await fake.request({ action: 'workerModelSave', provider: 'codebuddy', model: 'm-flash', reasoningEffort: 'high', preset: 'ptc' })
  assert.equal(high.ok, true)
}))

test('every new worker session uses the worker settings, not the secretary model or preset', withPlugin(async (dir) => {
  const stateFile = setupState(dir, { modelSettings: { provider: 'codebuddy', model: 'm-pro', reasoningEffort: 'high', preset: 'buddy' } })
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile })
  const saved = await fake.request({ action: 'workerModelSave', provider: 'workbuddy', model: 'w-1', reasoningEffort: 'low', preset: 'workerplus' })
  assert.equal(saved.ok, true)
  const r = await fake.request({ action: 'ingest', source: 'mock', title: '测试 Worker 模型' })
  assert.equal(r.ok, true)
  assert.equal(fake.creates.length, 1)
  assert.equal(fake.creates[0].agentPreset, 'workerplus')
  assert.equal(fake.selects.length, 1)
  assert.deepEqual(fake.selects[0], { sessionId: 'w-1', provider: 'workbuddy', model: 'w-1', reasoningEffort: 'low' })
  const tasks = JSON.parse(readFileSync(stateFile, 'utf8')).tasks
  assert.deepEqual(tasks[0].modelSelection, { provider: 'workbuddy', model: 'w-1', reasoningEffort: 'low', source: 'worker' })
}))

test('secretary session creation uses buddy preset and inherits the DSH session model (no selectModel)', withPlugin(async (dir) => {
  const stateFile = setupState(dir, { secretarySessionId: '', modelSettings: { provider: 'codebuddy', model: 'm-pro', reasoningEffort: 'high', preset: 'buddy' } })
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile })
  const res = await fake.request({ action: 'secretarySession' })
  assert.equal(res.ok, true)
  assert.equal(fake.creates[0].agentPreset, 'buddy')
  assert.equal(fake.selects.length, 0)
}))
test('secretary has no model setting: selectChatModel is gone, legacy settings.modelSettings is ignored, worker is unchanged', withPlugin(async (dir) => {
  const orig = { provider: 'codebuddy', model: 'm-pro', reasoningEffort: 'high', preset: 'buddy', buddyPreset: 'buddy', consultPreset: 'consult' }
  const stateFile = setupState(dir, { modelSettings: { ...orig } })
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile })
  const legacy = await fake.request({ action: 'selectChatModel', provider: 'codebuddy', model: 'm-pro', reasoningEffort: 'high' })
  assert.equal(legacy.ok, false)
  assert.equal(legacy.error, 'unknown action: selectChatModel')
  const settings = await fake.request({ action: 'settings', modelSettings: { provider: 'codebuddy', model: 'm-flash', reasoningEffort: 'low', preset: 'ptc' } })
  assert.equal(settings.ok, true)
  assert.deepEqual(JSON.parse(readFileSync(stateFile, 'utf8')).modelSettings, orig)
  assert.equal((await fake.request({ action: 'workerModelSave', provider: 'codebuddy', model: 'm-flash', reasoningEffort: 'low', preset: 'ptc' })).ok, true)
  assert.equal((await fake.request({ action: 'ingest', source: 'mock', title: '第一个 Worker' })).ok, true)
  assert.equal(fake.selects[0].model, 'm-flash')
  assert.equal(fake.selects[0].reasoningEffort, 'low')
  assert.equal((await fake.request({ action: 'ingest', source: 'mock', title: '第二个 Worker' })).ok, true)
  const second = fake.selects[fake.selects.length - 1]
  assert.equal(second.model, 'm-flash')
  assert.equal(second.reasoningEffort, 'low')
  assert.equal(fake.creates[fake.creates.length - 1].agentPreset, 'ptc')
  assert.equal(fake.selects.filter(s => s.sessionId === 'w-1').length, 1)
  const opts = await fake.request({ action: 'modelOptions', target: 'worker' })
  assert.equal(opts.workerCurrent.model, 'm-flash')
  assert.equal(opts.workerCurrent.reasoningEffort, 'low')
  assert.equal(opts.workerCurrent.configured, true)
}))

test('internal LLM calls inherit the worker model, effort and record the source', withPlugin(async (dir) => {
  const stateFile = setupState(dir, {})
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile })
  await fake.request({ action: 'workerModelSave', provider: 'workbuddy', model: 'w-1', reasoningEffort: 'high' })
  const res = await fake.request({ action: 'chat', message: '你好，随便回一句' })
  assert.equal(res.ok, true)
  assert.equal(fake.streams.length, 1)
  assert.equal(fake.streams[0].provider, 'workbuddy')
  assert.equal(fake.streams[0].model, 'w-1')
  assert.equal(fake.streams[0].reasoningEffort, 'high')
  assert.equal(fake.streams[0].preset, undefined)
  assert.ok(fake.logs.some(l => l.includes('source=worker')))
  const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(saved.chat.at(-1).meta.modelSource, 'worker')
  assert.equal(saved.chat.at(-1).meta.model, 'w-1')
  assert.equal(fake.selects.length, 0)
  assert.equal((await fake.request({ action: 'modelOptions' })).current.model, 'w-1')
}));

test('internal LLM calls fall back to plugin config when worker model is missing or invalid', withPlugin(async (dir) => {
  const stateFile = setupState(dir, { workerModelSettings: { provider: 'workbuddy', model: 'no-such-model', reasoningEffort: 'high' } })
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile })
  const res = await fake.request({ action: 'chat', message: '你好，随便回一句' })
  assert.equal(res.ok, true)
  assert.equal(fake.streams[0].provider, 'codebuddy')
  assert.equal(fake.streams[0].model, 'deepseek-v4.1-flash')
  assert.equal(fake.streams[0].reasoningEffort, 'low')
  assert.ok(fake.logs.some(l => l.includes('source=config-fallback')))
  assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).chat.at(-1).meta.modelSource, 'config-fallback')
}));

test('QA review inherits worker model and records actual model and source in report', withPlugin(async (dir) => {
  const stateFile = setupState(dir, { secretarySessionId: 'sec-1' })
  const fake = fakeCtx()
  apply(fake.ctx, { stateFile })
  await fake.request({ action: 'workerModelSave', provider: 'workbuddy', model: 'w-1', reasoningEffort: 'high' })
  const now = Date.now()
  const d = new Date(now); d.setMinutes(Math.floor(d.getMinutes() / 30) * 30, 0, 0)
  const pad = (n) => String(n).padStart(2, '0')
  const key = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
  const start = d.getTime()
  fake.sessionEvents.push(
    { type: 'turn/start', seq: 1, time: start + 10, data: { turn: 1 } },
    { type: 'user/message', seq: 2, time: start + 20, data: { message: { content: [{ type: 'text', text: '看一下任务' }], source: { kind: 'user' } } } },
    { type: 'assistant/message', seq: 3, time: start + 30, data: { message: { content: [{ type: 'text', text: '好的' }], source: { kind: 'model' } } } },
    { type: 'turn/end', seq: 4, time: start + 40, data: { turn: 1, reason: { kind: 'completed' } } },
  )
  const res = await fake.request({ action: 'qaSample', key, force: true })
  assert.equal(res.ok, true)
  assert.equal(fake.streams[0].provider, 'workbuddy')
  assert.equal(fake.streams[0].model, 'w-1')
  assert.equal(fake.streams[0].reasoningEffort, 'high')
  assert.match(fake.streams[0].system, /以模型对窗口事实的语义判断为主/)
  assert.match(fake.streams[0].system, /派活组织/)
  assert.match(fake.streams[0].system, /验收后必须核对生产实例/)
  const report = JSON.parse(readFileSync(stateFile, 'utf8')).qa.reports.at(-1)
  assert.equal(report.modelSource, 'worker')
  assert.equal(report.modelName, 'w-1')
  assert.equal(report.model, 'workbuddy/w-1（worker/high）')
}));
