import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply } from '../index.js'
import { buildRetroPrompt, parseRetro } from '../lib/retro.mjs'
import { buildRetroWindowContext, retroWindowOf, RETRO_SPEED_FACTS, RETRO_WINDOW_MAX_CHARS } from '../lib/retro-window.mjs'
import { RETRO_DIMENSIONS, RETRO_TYPES } from '../lib/adapters.mjs'

const NONE_RETRO = JSON.stringify({ none: true })
const THREE = JSON.stringify({ findings: [1, 2, 3].map(i => ({ dimension: '路径', type: '走了弯路', suggestion: '发现 ' + i, evidence: '证据 ' + i })) })
const BASE = 1798601000000
const task = (id, extra = {}) => ({ id, title: '任务 ' + id, owner: 'ai', kind: 'work', state: 'done', createdAt: BASE, finishedAt: BASE + 120000, events: [], report: '已交回', ...extra })

function fakeCtx(options = {}) {
  const calls = []; const logs = []; const events = {}
  const texts = Array.isArray(options.texts) ? [...options.texts] : [NONE_RETRO]
  const llm = { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null,
    async *stream(request) { calls.push(request); const t = texts.length > 1 ? texts.shift() : texts[0]; yield { type: 'text-delta', text: t || '' } } }
  const ctx = {
    logger: () => ({ info(m) { logs.push(String(m)) }, warn(m) { logs.push(String(m)) }, error() {} }),
    get(name) {
      if (name === 'llm') return llm
      if (name === 'webServer') return { register(route) { ctx._handler = route.handler; return () => {} } }
      if (name === 'tools') return { register() {} }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'modelController') return { catalog: async () => ({ groups: [], failures: [] }) }
      if (name === 'agentPresets') return { list: async () => [{ id: 'ptc' }] }
      if (name === 'sessionController') return { events: async () => ({ records: [], hasMore: false }), create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async () => ({ accepted: true }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else cb({}); return } cb(ctx) },
    effect(fn) { return fn() },
    request: (body) => new Promise(resolve => { const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }; const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }; ctx._handler(req, res, { principal: { kind: 'owner' } }) }),
  }
  return { ctx, calls, logs }
}
function setup(tasks, texts, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-retro-window-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  const stateFile = join(dir, 'personal-agent', 'state.json')
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks, decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [] }))
  const fake = fakeCtx({ ...options, texts })
  apply(fake.ctx, { stateFile })
  return { dir, prevHome, stateFile, fake, saved: () => JSON.parse(readFileSync(stateFile, 'utf8')), cleanup: () => { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) } }
}

test('时间窗取 createdAt → finishedAt 并留少量余量', () => {
  const w = retroWindowOf(task('main'))
  assert.equal(w.start, BASE); assert.equal(w.end, BASE + 120000)
  assert.equal(w.from, BASE - 120000); assert.equal(w.to, BASE + 240000)
  assert.equal(retroWindowOf({ title: '无时间' }), null)
})

test('窗口内重叠任务、依赖、同交付组、副本执行、队列重叠都进叙述性背景', () => {
  const main = task('main', { deliveryId: 'd1' })
  const peers = [
    task('b', { title: '并行的副本任务', deliveryId: 'd1', blockedBy: ['main'], queuedAt: BASE + 10000, workerState: 'queued', state: 'doing', flag: 'wait', flagText: '排队中', finishedAt: BASE + 100000, events: [{ type: 'dispatched', at: BASE + 20000 }, { type: 'done', at: BASE + 90000 }], copyMerge: { baselineHash: 'abcdef1234567890', startedAt: BASE + 15000, observation: { files: [] }, result: { ok: true }, mergeAt: BASE + 95000, cleaned: true } }),
    task('c', { title: '同时在跑的另一件', createdAt: BASE + 30000, finishedAt: BASE + 80000, state: 'doing', flag: 'run', workerState: 'running', events: [{ type: 'dispatched', at: BASE + 35000 }] }),
    task('outside', { title: '窗口外任务', createdAt: BASE - 3000000, finishedAt: BASE - 2900000 })
  ]
  const state = { tasks: [main, ...peers], pipelineStats: { recycle: { overlap: 3 } } }
  const text = buildRetroWindowContext(main, state)
  assert.match(text, /本次执行时间窗/); assert.match(text, /并行的副本任务/); assert.match(text, /同时在跑的另一件/)
  assert.ok(!text.includes('窗口外任务'), '窗口外任务不进材料')
  assert.match(text, /事件时间线/); assert.match(text, /blockedBy/); assert.match(text, /同一交付组/); assert.match(text, /FIFO/)
  assert.match(text, /副本执行/); assert.match(text, /abcdef123456/); assert.match(text, /重叠计数 3/); assert.match(text, /排队/)
  assert.ok(text.length <= RETRO_WINDOW_MAX_CHARS)
  const prompt = buildRetroPrompt(main, { window: text, known: '' })
  assert.match(prompt.user, /【同一时间窗里还在发生什么】/); assert.match(prompt.user, /并行的副本任务/)
  assert.equal(prompt.user.split('【同一时间窗里还在发生什么】')[0].includes('【系统已知情况】'), false)
})

test('窗口内无其它任务时不产生噪音段落', () => {
  assert.equal(buildRetroWindowContext(task('main'), { tasks: [task('main')] }), '')
  const prompt = buildRetroPrompt(task('main'), { known: '已有 skill' })
  assert.ok(!prompt.user.includes('【同一时间窗里还在发生什么】'))
  assert.ok(!prompt.user.includes('没有其它任务'))
  assert.match(prompt.user, /【系统已知情况】/)
})

test('材料长度可控：任务数、事件数与总字符都有限量', () => {
  const main = task('main')
  const many = Array.from({ length: 40 }, (_, i) => task('p' + i, { title: '很长的任务标题'.repeat(8) + i, createdAt: BASE + i * 1000, finishedAt: BASE + 110000, events: Array.from({ length: 20 }, (_, j) => ({ type: 'dispatched', at: BASE + j * 1000 })) }))
  const text = buildRetroWindowContext(main, { tasks: [main, ...many] })
  assert.ok(text.length <= RETRO_WINDOW_MAX_CHARS)
  assert.ok(text.split('\n').filter(x => x.startsWith('· ')).length <= 8)
  assert.ok(!/· [^\n]*事件时间线[^\n]*建档[^\n]*建档[^\n]*建档[^\n]*建档[^\n]*建档/.test(text))
  const capped = buildRetroWindowContext(main, { tasks: [main, ...many] }, { maxChars: 600, maxTasks: 3 })
  assert.ok(capped.length <= 600); assert.ok(capped.split('\n').filter(x => x.startsWith('· ')).length <= 3)
})

test('发现仍受最多 2 条与 none 约束，维度/类型不变', () => {
  assert.equal(RETRO_DIMENSIONS.length, 10)
  assert.deepEqual(RETRO_TYPES, ['走了弯路', '方案可以更优', '下次可以更省力'])
  assert.equal(parseRetro(THREE).findings.length, 2)
  const none = parseRetro(NONE_RETRO); assert.equal(none.none, true); assert.deepEqual(none.findings, [])
  assert.equal(parseRetro('not-json').error, 'bad_output')
})

test('真实复盘调用带时间窗背景与提速实测结论，仍走 off/2200 闭环', async () => {
  const main = task('main', { acceptedAt: BASE + 1000, effectiveAt: BASE + 2000 })
  const peer = task('p1', { title: '同窗口并行任务', createdAt: BASE + 10000, finishedAt: BASE + 90000, events: [{ type: 'dispatched', at: BASE + 15000 }] })
  const env = setup([main, peer], [NONE_RETRO])
  try {
    const res = await env.fake.ctx.request({ action: 'retroRun', id: 'main', force: true })
    assert.equal(res.ok, true)
    const c = env.fake.calls[0]
    assert.equal(c.reasoningEffort, 'off'); assert.equal(c.maxTokens, 2200)
    const user = c.messages[0].content[0].text
    assert.match(user, /【同一时间窗里还在发生什么】/); assert.match(user, /同窗口并行任务/)
    assert.match(user, /并行提效实测结论/); assert.match(user, /多加一个子代理/); assert.match(user, /25\.77/)
    assert.match(user, /【系统已知情况】/)
    const t = env.saved().tasks.find(x => x.id === 'main')
    assert.equal(t.retro.none, true); assert.equal(String(t.retro.error || ''), '')
    assert.ok(t.events.some(e => e.type === 'retro'))
  } finally { env.cleanup() }
})

test('窗口内无其它任务时真实复盘不产生多余的窗口段落', async () => {
  const main = task('main', { acceptedAt: BASE + 1000, effectiveAt: BASE + 2000 })
  const env = setup([main], [NONE_RETRO])
  try {
    await env.fake.ctx.request({ action: 'retroRun', id: 'main', force: true })
    const user = env.fake.calls[0].messages[0].content[0].text
    assert.ok(!user.includes('【同一时间窗里还在发生什么】'))
    assert.match(user, /并行提效实测结论/)
  } finally { env.cleanup() }
})
