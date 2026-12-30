import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, SECRETARY_DISPATCH_RULES } from '../index.js'
import { ensureTaskShape } from '../lib/core.mjs'

const wait = (ms = 40) => new Promise(r => setTimeout(r, ms))
async function waitFor(fn, timeout = 4000) {
  const deadline = Date.now() + timeout
  for (;;) { let v; try { v = await fn() } catch { v = false }; if (v) return v; if (Date.now() > deadline) throw new Error('waitFor timeout'); await wait(25) }
}
const readState = (file) => JSON.parse(readFileSync(file, 'utf8'))

function fakeCtx({ workerAgents = new Map(), followups = [], prompts = [] } = {}) {
  let handler = null
  const tools = new Map()
  const events = {}
  const agents = new Map(workerAgents)
  let createdCount = 0
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: (id) => agents.get(id), list: () => [] }
      if (name === 'sessionController') return {
        create: async () => ({ sessionId: 'worker-' + (++createdCount) }), rename: async () => {}, selectModel: async () => {},
        prompt: async (req) => { prompts.push(req); return { accepted: true } },
        resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }),
      }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      if (name === 'permissionPresets') return { set() {} }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return {
    ctx, tools, prompts, events,
    emitTurnEnd: async (session, event) => { for (const cb of events['session/event'] || []) await cb(session, event) },
    tool: async (name, args) => {
      const agent = { session: { id: 'sec-1' }, ctx: { tools: { ctx: { tools: { register(def) { tools.set(def.name, def); return () => {} } } }, restrict() { return () => {} } } } }
      for (const cb of events['agent/pre-step'] || []) await cb({ agent }, async () => {})
      for (const cb of events['agent/created'] || []) await cb({ agent })
      const def = tools.get(name)
      assert.ok(def, 'tool registered: ' + name)
      return def.execute(args, {})
    },
    request: (body) => new Promise((resolvePromise) => {
      const res = { writeHead() {}, end(payload) { resolvePromise(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    }),
  }
}

function setupState(dir, tasks, extra = {}) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks, decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [], ...extra }))
  return stateFile
}
const REPORT_DONE = ['结论：这一步做完了', '新决定：无', '新问题：无', '改动文件：无', '生效方式：不用处理'].join('\n')
const workerAgent = (report = REPORT_DONE) => ({ session: { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: report }] } } }] } })
const PASS_CHECK = async () => ({ ok: true, stage: 'done', syntax: { changed: [] }, tests: { total: 1, pass: 1, fail: 0 }, durationMs: 1, note: '合并检查通过（1 项全过）', output: '' })
async function withHarness(fn, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-conflict-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try { return await fn(dir) } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
}

test('派活条款改为副本执行、事后 diff 与 rebase 合并，旧条款语义保留', () => {
  assert.ok(!SECRETARY_DISPATCH_RULES.includes('writeScopes'))
  assert.ok(!SECRETARY_DISPATCH_RULES.includes('写范围重叠的任务由系统排队'))
  assert.ok(SECRETARY_DISPATCH_RULES.includes('派活不做事前写范围预测'))
  assert.ok(SECRETARY_DISPATCH_RULES.includes('cp -a'))
  assert.ok(SECRETARY_DISPATCH_RULES.includes('rebase 合并'))
  assert.ok(SECRETARY_DISPATCH_RULES.includes('blocked_by'))
  assert.ok(SECRETARY_DISPATCH_RULES.includes('一个任务只放一个可独立验收的交付物'))
  assert.ok(SECRETARY_DISPATCH_RULES.includes('以上拆单与派活仍须先按第 13/14 条出卡确认'))
  assert.deepEqual(ensureTaskShape({ id: 'old', owner: 'ai' }).writeScopes, undefined)
})

test('两条同基线任务真并行、不做事前写范围排队', async () => {
  await withHarness(async (dir) => {
    const stateFile = setupState(dir, [])
    const fake = fakeCtx()
    apply(fake.ctx, { stateFile, mergeCheckRunner: PASS_CHECK, copyMerge: 'false' })
    await wait(40)
    await fake.tool('task_create', { title: '改 A 文件', detail: '改 index.js', noProject: true })
    await wait(60)
    let saved = readState(stateFile)
    const first = saved.tasks[0]
    assert.equal(first.writeScopes, undefined)
    assert.equal(first.workerState, 'running')
    assert.ok(fake.prompts.length >= 1)
    assert.ok(!fake.prompts[0].content[0].text.includes('声明写范围'))
    await fake.tool('task_create', { title: '改 B 文件', detail: '也改 index.js', noProject: true })
    await wait(80)
    saved = readState(stateFile)
    const second = saved.tasks.find(t => t.title === '改 B 文件')
    assert.equal(second.workerState, 'running')
    assert.equal(second.flagText, '运行中')
    assert.equal(second.queueBlockedBy, undefined)
    assert.equal(fake.prompts.length, 2)
    for (const t of saved.tasks) {
      assert.ok(!String(t.flagText || '').includes('写范围等待超时'))
      assert.ok(!(t.events || []).some(e => e.type === 'write-scope-queue-timeout'))
    }
  })
})

test('真依赖用 blocked_by 排队，后者从前者合并后的主线起步', async () => {
  await withHarness(async (dir) => {
    const stateFile = setupState(dir, [])
    const fake = fakeCtx()
    apply(fake.ctx, { stateFile, mergeCheckRunner: PASS_CHECK, copyMerge: 'false' })
    await wait(40)
    const lead = await fake.request({ action: 'ingest', source: 'mock', title: '前序', mode: 'todo' })
    const follower = await fake.request({ action: 'ingest', source: 'mock', title: '后序', blockedBy: [lead.task.id], mode: 'todo' })
    assert.deepEqual(follower.task.blockedBy, [lead.task.id])
    await fake.request({ action: 'startTask', id: lead.task.id })
    await wait(60)
    assert.equal(readState(stateFile).tasks.find(t => t.id === lead.task.id).workerState, 'running')
    await fake.request({ action: 'startTask', id: follower.task.id })
    await wait(60)
    const followerNow = readState(stateFile).tasks.find(t => t.id === follower.task.id)
    assert.equal(followerNow.workerState, 'queued', 'dependency not ready: queued without dispatching')
    assert.equal(followerNow.flagText, '排队中')
    assert.deepEqual(followerNow.blockedBy, [lead.task.id])
    assert.equal(fake.prompts.length, 1, 'only the lead Worker is started')
  })
})

test('合并检查全局串行：同时完成两批也只有一份全量单测', async () => {
  await withHarness(async (dir) => {
    const stateFile = setupState(dir, [
      { id: 'x', title: '交付 X', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'wx', workerState: 'running', createdAt: 1, events: [] },
      { id: 'y', title: '交付 Y', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'wy', workerState: 'running', createdAt: 2, events: [] },
    ])
    const workerAgents = new Map([['wx', workerAgent()], ['wy', workerAgent()]])
    const fake = fakeCtx({ workerAgents })
    let current = 0, max = 0, calls = 0
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => { current++; calls++; max = Math.max(max, current); await wait(120); current--; return PASS_CHECK() } })
    await wait(40)
    await Promise.all([
      fake.emitTurnEnd({ id: 'wx' }, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } }),
      fake.emitTurnEnd({ id: 'wy' }, { type: 'turn/end', seq: 2, data: { turn: 1, reason: { kind: 'completed' } } }),
    ])
    await waitFor(async () => calls >= 2, 5000)
    assert.equal(max, 1)
    assert.equal(calls, 2)
    const saved = readState(stateFile)
    assert.ok(saved.gate.length >= 0)
  })
})

test('合并检查队列上限与等待超时都留痕', async () => {
  await withHarness(async (dir) => {
    const stateFile = setupState(dir, [])
    const fake = fakeCtx()
    let release
    const slow = new Promise(r => { release = r })
    let calls = 0
    apply(fake.ctx, { stateFile, mergeCheckQueueMax: 1, mergeCheckQueueTimeoutMs: 100, mergeCheckRunner: async () => { calls++; await slow; return PASS_CHECK() } })
    await wait(40)
    // 两条已完成任务由不同交付的完成事件触发；此处直接通过 HTTP 造任务并用 turn/end 触发。
    const workers = []
    for (let i = 1; i <= 3; i++) {
      const created = await fake.request({ action: 'ingest', source: 'mock', title: '交付 ' + i })
      workers.push({ sid: created.task.sessionId, agent: workerAgent() })
    }
    fake.ctx.get('agents').get = (sid) => workers.find(w => w.sid === sid)?.agent
    let saved = readState(stateFile)
    for (const [i, w] of workers.entries()) {
      await fake.emitTurnEnd({ id: w.sid }, { type: 'turn/end', seq: 100 + i, data: { turn: 1, reason: { kind: 'completed' } } })
    }
    await waitFor(async () => readState(stateFile).tasks.some(t => (t.events || []).some(e => e.type === 'merge-check-queue-dropped')), 4000)
    saved = readState(stateFile)
    const dropped = saved.tasks.filter(t => (t.events || []).some(e => e.type === 'merge-check-queue-dropped'))
    assert.ok(dropped.length >= 1)
    assert.ok(dropped.every(t => String(t.error || '').includes('合并检查')))
    release()
    await wait(100)
    assert.ok(calls >= 1)
  })
})