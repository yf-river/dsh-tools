import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

function fakeCtx({ resolveAgent, promptImpl, workerAgent } = {}) {
  let handler = null
  const tools = new Map()
  const prompts = []
  const followups = []
  const events = {}
  const agents = new Map()
  if (workerAgent) agents.set('worker-1', workerAgent)
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: (id) => agents.get(id), list: () => [] }
      if (name === 'sessionController') return {
        create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {},
        prompt: async (req) => { prompts.push(req); if (promptImpl) return promptImpl(req); return { accepted: true } },
        resolveAgent: resolveAgent || (async () => ({ agent: { followup: (msg) => followups.push(msg) } })),
      }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return {
    ctx, tools, prompts, followups, events,
    emitSession: async (session, event) => { for (const cb of events['session/event'] || []) await cb(session, event) },
    attach: async (id, registry) => { for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id }, ctx: { tools: registry || ctx.get('tools') } } }) },
    tool: (name, args, exec) => tools.get(name).execute(args, exec || {}),
    request: (body) => new Promise((resolve) => {
      const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    }),
  }
}

function setupState(dir, state) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: state.tasks || [], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [] }))
  return stateFile
}

const wait = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms))

function workerAgentWith(report) {
  return { session: { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: report }] } } }] } }
}

const REPORT = [
  '结论：已把展示顺序调整好，8081 两种宽度都验证过，全程没有不重启 8080、也没有动生产 8080。',
  '新决定：无',
  '新问题：无',
  '改动文件：/data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent/client.js；/data/ida/ai/secretary-workspace/evidence/demo/report.json',
  '生效方式：已热加载。',
].join('\n')

test('worker completion leaves a retryable in-app trace when the judge is unavailable, without waking chat', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-review-notice-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [{
      id: 't1', title: '调整展示顺序', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'worker-1',
      goal: '让状态屏顺序符合要求', detail: '只调顺序，怎么验证：8081 两宽度实测；边界：不重启 8080，不动生产 8080',
      plan: '改 client.js 顺序并在 8081 验证', steps: ['核对现状', '修改实现', '验证结果'], briefSlice: '主线：状态屏', events: [], createdAt: 1,
    }] })
    const fake = fakeCtx({ workerAgent: workerAgentWith(REPORT) })
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => ({ ok: true, stage: 'done', syntax: { changed: [] }, tests: { total: 158, pass: 158, fail: 0, files: 15, ok: true }, durationMs: 5, note: '合并检查通过（158 项全过）', output: '' }) })
    await wait(20)
    await fake.attach('sec-1')
    await fake.emitSession({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } })
    await wait(120)
    assert.equal(fake.followups.length, 0); assert.equal(fake.prompts.length, 0)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const t = saved.tasks.find(x => x.id === 't1')
    assert.equal(t.review.judgePending, true); assert.ok(saved.gate.some(g => String(g.key).startsWith('review-judge-failed:')))
    await fake.emitSession({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } })
    await wait(60)
    assert.equal(fake.followups.length, 0)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('secretary accepts pending-review task itself, including negated-risk wording, and no extra acceptance notice is sent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-review-accept-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [{
      id: 't1', title: '不重启 8080 的改动', deliveryId: 'd1', owner: 'ai', state: 'doing', flag: 'run', flagText: '秘书复核中', sessionId: 'worker-1',
      detail: '怎么做、怎么验证写清；不要动生产 8080', plan: '只改测试实例', report: REPORT, events: [],
      review: { id: 't1:1', state: 'notified', notifiedAt: 100, files: '/tmp/client.js' }, reviewNotifiedAt: 100, reviewNoticeKey: 'pa-review-t1-1',
    }] })
    const fake = fakeCtx()
    apply(fake.ctx, { stateFile })
    await wait(20)
    await fake.attach('sec-1')
    const res = await fake.tool('task_accept', { id: 't1', note: '证据齐全，确认收尾' }, { agent: { session: { id: 'sec-1' } } })
    assert.match(res.text, /已验收（待核对生效）/)
    assert.equal(fake.followups.length, 0, 'no separate acceptance notice after completion review notice')
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const t = saved.tasks.find(x => x.id === 't1')
    assert.equal(t.state, 'done'); assert.equal(t.acceptedBy, 'secretary'); assert.equal(t.acceptNote, '证据齐全，确认收尾'); assert.equal(t.review.state, 'accepted')
    // task_effective works after secretary acceptance
    const eff = await fake.tool('task_effective', { id: 't1', evidence: '8081 日志显示新代码已加载', method: 'hot-reload' }, { agent: { session: { id: 'sec-1' } } })
    assert.match(eff.text, /已标记已生效/)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('review judge failure keeps the task pending and leaves a retryable in-app trace', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-review-fail-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [{ id: 't1', title: '通知失败回落', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'worker-1', detail: '验证：单测', events: [], createdAt: 1 }] })
    const fake = fakeCtx({ resolveAgent: async () => { throw new Error('boom') }, promptImpl: async () => { throw new Error('prompt unavailable') }, workerAgent: workerAgentWith(REPORT) })
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => ({ ok: true, stage: 'done', syntax: { changed: [] }, tests: { total: 158, pass: 158, fail: 0, files: 15, ok: true }, durationMs: 5, note: '合并检查通过（158 项全过）', output: '' }) })
    await wait(20)
    await fake.emitSession({ id: 'worker-1' }, { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'completed' } } })
    await wait(120)
    assert.equal(fake.followups.length, 0); assert.equal(fake.prompts.length, 0)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const t = saved.tasks.find(x => x.id === 't1')
    assert.equal(t.review.state, 'pending'); assert.equal(t.review.judgePending, true)
    assert.ok(saved.gate.some(g => String(g.key).startsWith('review-judge-failed:')))
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('restart reconcile retries the background judge instead of dropping reviews to the user', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-review-restart-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [
      { id: 't1', title: '重启时待发通知', owner: 'ai', state: 'doing', flag: 'run', flagText: '秘书复核中', finishedAt: 10, detail: '验证：单测', report: REPORT, review: { id: 't1:10', state: 'pending' }, events: [] },
      { id: 't2', title: '重启时旧 running', owner: 'ai', state: 'doing', flag: 'run', flagText: '秘书复核中', finishedAt: 20, detail: '验证：单测', report: REPORT, review: { id: 't2:20', state: 'running' }, events: [] },
      { id: 't3', title: '重启时已通知', owner: 'ai', state: 'doing', flag: 'run', flagText: '秘书复核中', finishedAt: 30, detail: '验证：单测', report: REPORT, review: { id: 't3:30', state: 'notified', notifiedAt: 55 }, reviewNotifiedAt: 55, reviewNoticeKey: 'pa-review-t3-30', events: [] },
    ] })
    const fake = fakeCtx()
    apply(fake.ctx, { stateFile })
    await wait(80)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const byId = Object.fromEntries(saved.tasks.map(t => [t.id, t]))
    assert.equal(byId.t1.review.state, 'pending'); assert.equal(byId.t1.review.judgePending, true)
    assert.equal(byId.t2.review.state, 'pending'); assert.equal(byId.t2.review.judgePending, true)
    assert.equal(byId.t3.review.state, 'pending'); assert.equal(byId.t3.review.judgePending, true)
    assert.equal(fake.followups.length, 0); assert.equal(fake.prompts.length, 0)
    assert.equal(saved.gate.filter(g => String(g.key).startsWith('review-judge-failed:')).length, 3)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})