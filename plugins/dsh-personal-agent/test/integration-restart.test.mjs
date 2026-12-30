import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { __test as restart } from '../../dsh-restart-button/index.js'
const { writeReport } = restart

function fakeCtx() {
  let handler = null
  const prompts = []
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'agents') return { get: () => undefined }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async (req) => { prompts.push(req); return { accepted: true } } }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on() { return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { const d = fn(); return d },
  }
  return { ctx, prompts, request: (body) => new Promise((resolve) => {
    const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
    const req = {
      method: 'POST', url: '/plugin/dsh-personal-agent', headers: {},
      on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() },
    }
    handler(req, res, { principal: { kind: 'owner' } })
  }) }
}

test('integration: secretary startup keeps a running task alive when restart-button resumed its worker', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-restart-int-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const stateFile = join(dir, 'personal-agent', 'state.json')
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    writeFileSync(stateFile, JSON.stringify({
      version: 2,
      tasks: [{ id: 't1', title: '续跑改造', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sub: '正在跑', detail: '原说明', sessionId: 'worker-1', workerState: 'running' }],
      decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [],
    }))
    const resumeDir = join(dir, 'storages', 'restart-resume')
    mkdirSync(resumeDir, { recursive: true })
    writeReport(resumeDir, { at: new Date().toISOString(), trigger: 'snapshot', total: 1, resumed: [{ sessionId: 'worker-1', source: 'snapshot', noticeQueued: true, wasTurnOpen: true }], failed: [], skipped: [], queuedRestored: 0, goalsRearmed: 0, readingRestored: 0 })
    const { ctx, request } = fakeCtx()
    apply(ctx, { stateFile })
    const body = await request({ action: 'state' })
    assert.equal(body.ok, true)
    const task = body.state.tasks.find(t => t.id === 't1')
    assert.equal(task.flagText, '运行中')
    assert.equal(task.flag, 'run')
    assert.equal(task.resilience.resumeCount, 1)
    assert.equal(task.sub, '重启后已自动续上，续跑第 1 次')
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.tasks[0].resilience.resumeCount, 1)
    assert.ok(saved.tasks[0].events.some(e => e.type === 'resumed' && e.afterRestart === true))
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 })
  }
})

test('integration: a failed restart-button recovery triggers one guarded auto-continue', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-restart-int-fail-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    const stateFile = join(dir, 'personal-agent', 'state.json')
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    writeFileSync(stateFile, JSON.stringify({
      version: 2,
      tasks: [{ id: 't1', title: '续跑改造', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sub: '正在跑', detail: '原说明', sessionId: 'worker-1', workerState: 'running' }],
      decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [],
    }))
    const resumeDir = join(dir, 'storages', 'restart-resume')
    mkdirSync(resumeDir, { recursive: true })
    const report = { at: new Date().toISOString(), trigger: 'snapshot', total: 1, resumed: [], skipped: [], failed: [{ sessionId: 'worker-1', stage: 'reopen', error: 'not-found' }], queuedRestored: 0, goalsRearmed: 0, readingRestored: 0 }
    writeReport(resumeDir, report)
    const { ctx, prompts, request } = fakeCtx()
    apply(ctx, { stateFile })
    const body = await request({ action: 'state' })
    await new Promise(resolve => setTimeout(resolve, 30))
    const task = body.state.tasks.find(t => t.id === 't1')
    assert.equal(task.flagText, '运行中')
    assert.equal(task.flag, 'run')
    assert.equal(task.resilience.resumeCount, 1)
    assert.equal(prompts.filter(p => String(p.requestId).includes('pa-auto-continue-')).length, 1)
    assert.match(prompts.find(p => String(p.requestId).includes('pa-auto-continue-')).content[0].text, /已经完成的部分不要重做/)
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 })
  }
})