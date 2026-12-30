import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, cpSync, existsSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdtemp } from 'node:fs/promises'
import { apply } from '../index.js'
import { runMergeCheck, changedFilesForCheck, summarizeCheckForNotice } from '../lib/delivery-check.mjs'

const PLUGIN_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const wait = (ms = 40) => new Promise(r => setTimeout(r, ms))
async function waitFor(fn, timeout = 3000, step = 20) {
  const deadline = Date.now() + timeout
  for (;;) {
    let v
    try { v = await fn() } catch { v = false }
    if (v) return v
    if (Date.now() > deadline) throw new Error('waitFor timeout')
    await wait(step)
  }
}
const readState = (file) => JSON.parse(readFileSync(file, 'utf8'))

function fakeCtx({ workerAgents = new Map(), followups = [], prompts = [], workerPromptImpl } = {}) {
  let handler = null
  const tools = new Map()
  const events = {}
  const agents = new Map()
  let createdCount = 0
  for (const [sid, agent] of workerAgents) agents.set(sid, agent)
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: (id) => agents.get(id), list: () => [] }
      if (name === 'sessionController') return {
        create: async () => ({ sessionId: 'worker-' + (++createdCount) }),
        rename: async () => {}, selectModel: async () => {},
        prompt: async (req) => { prompts.push(req); if (workerPromptImpl) return workerPromptImpl(req); return { accepted: true } },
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
    ctx, tools, followups, prompts, events,
    emitTurnEnd: async (session, event) => { for (const cb of events['session/event'] || []) await cb(session, event) },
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

function workerAgent(report) {
  return { session: { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: report }] } } }] } }
}
const REPORT_DONE = ['结论：这一步做完了', '新决定：无', '新问题：无', '改动文件：无', '生效方式：不用处理'].join('\n')
const REPORT_FIXED = ['结论：合并检查问题已修复', '新决定：无', '新问题：无', '改动文件：无', '生效方式：不用处理'].join('\n')
const PASS_CHECK = async () => ({ ok: true, stage: 'done', syntax: { changed: [{ file: 'index.js', ok: true }] }, tests: { total: 160, pass: 160, fail: 0, files: 16, ok: true }, durationMs: 12, note: '合并检查通过（160 项全过）', output: '' })
const FAIL_CHECK = async () => ({ ok: false, stage: 'tests', syntax: { changed: [] }, tests: { ok: false, total: 160, pass: 158, fail: 2, files: 16, failure: { tests: ['queue test'], hints: [], summaryLine: '# fail 2' } }, durationMs: 12, note: '全量单测未通过', output: 'not ok 1 - queue test\n# tests 160\n# pass 158\n# fail 2' })

test('delivery queue: same-delivery tasks wait FIFO behind the running one; other delivery runs in parallel', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-queue-fifo-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, [
      { id: 'a1', title: '交付A-1', deliveryId: 'dA', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'wa1', workerState: 'running', createdAt: 1, events: [] },
      { id: 'a2', title: '交付A-2', deliveryId: 'dA', owner: 'ai', state: 'todo', flag: 'wait', createdAt: 2, events: [] },
      { id: 'a3', title: '交付A-3', deliveryId: 'dA', owner: 'ai', state: 'todo', flag: 'wait', createdAt: 3, events: [] },
      { id: 'b1', title: '交付B-1', deliveryId: 'dB', owner: 'ai', state: 'todo', flag: 'wait', createdAt: 4, events: [] },
    ])
    const fake = fakeCtx()
    apply(fake.ctx, { stateFile, mergeCheckRunner: PASS_CHECK })
    await wait(40)
    // Start a2 while a1 is running: it must queue, not spawn a worker.
    const r2 = await fake.request({ action: 'startTask', id: 'a2' })
    assert.equal(r2.ok, true)
    let saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.tasks.find(t => t.id === 'a2').workerState, 'queued')
    assert.equal(saved.tasks.find(t => t.id === 'a2').flagText, '排队中')
    assert.equal(saved.tasks.find(t => t.id === 'a2').state, 'doing')
    assert.equal(fake.prompts.length, 0)
    // Start a3 while a2 is queued: queues behind a2 in FIFO order.
    await fake.request({ action: 'startTask', id: 'a3' })
    saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.tasks.find(t => t.id === 'a3').flagText, '排队中')
    assert.ok(saved.tasks.find(t => t.id === 'a2').queuedAt <= saved.tasks.find(t => t.id === 'a3').queuedAt)
    // Another delivery starts immediately and is not queued.
    await fake.request({ action: 'startTask', id: 'b1' })
    saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.tasks.find(t => t.id === 'b1').flagText, '运行中')
    assert.equal(saved.tasks.find(t => t.id === 'b1').workerState, 'running')
    assert.equal(fake.prompts.length, 1)
    assert.equal(fake.prompts[0].sessionId, 'worker-1')
    // Single-task delivery without deliveryId also runs immediately.
    await fake.request({ action: 'ingest', source: 'mock', title: '单独任务' })
    saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const solo = saved.tasks.find(t => t.title === '单独任务')
    assert.ok(solo && solo.state === 'doing' && !String(solo.deliveryId || ''))
    assert.equal(fake.prompts.length, 2)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('delivery queue: completion starts the next FIFO task, but no review notice is sent before the last task completes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-queue-pump-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, [
      { id: 'a1', title: '交付A-1', deliveryId: 'dA', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'w1', workerState: 'running', createdAt: 1, events: [] },
      { id: 'a2', title: '交付A-2', deliveryId: 'dA', owner: 'ai', state: 'doing', flag: 'wait', flagText: '排队中', workerState: 'queued', queuedAt: 2, createdAt: 2, events: [] },
      { id: 'a3', title: '交付A-3', deliveryId: 'dA', owner: 'ai', state: 'doing', flag: 'wait', flagText: '排队中', workerState: 'queued', queuedAt: 3, createdAt: 3, events: [] },
    ])
    const workerAgents = new Map([['w1', workerAgent(REPORT_DONE)]])
    const fake = fakeCtx({ workerAgents })
    let checks = 0
    apply(fake.ctx, { stateFile, mergeCheckRunner: async (o) => { checks++; return PASS_CHECK() } })
    await wait(30)
    await fake.emitTurnEnd({ id: 'w1' }, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } })
    await waitFor(() => { const s = readState(stateFile).tasks.find(t => t.id === 'a2'); return fake.prompts.length === 1 && s?.workerState === 'running' }, 5000)
    let saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const byId = Object.fromEntries(saved.tasks.map(t => [t.id, t]))
    assert.equal(byId.a1.workerState, 'idle')
    assert.equal(byId.a1.review.state, 'delivered')
    assert.equal(fake.followups.length, 0, 'previous task completion must not notify secretary for review')
    assert.equal(fake.prompts.length, 1, 'only the next queued Worker is started')
    assert.equal(fake.prompts[0].sessionId, 'worker-1')
    assert.equal(byId.a2.workerState, 'running')
    assert.equal(byId.a2.flagText, '运行中')
    assert.equal(byId.a3.workerState, 'queued')
    assert.equal(checks, 0)
    // Duplicate completion event for a1 must not start a second Worker.
    await fake.emitTurnEnd({ id: 'w1' }, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } })
    await wait(80)
    assert.equal(fake.prompts.length, 1)
    // Complete a2 with its new worker session id, then a3: now all delivered -> merge check -> one merged review notice.
    workerAgents.set('worker-1', workerAgent(REPORT_DONE))
    await fake.emitTurnEnd({ id: 'worker-1' }, { type: 'turn/end', seq: 2, data: { turn: 1, reason: { kind: 'completed' } } })
    await waitFor(() => { const s = readState(stateFile).tasks.find(t => t.id === 'a3'); return fake.prompts.length === 2 && s?.workerState === 'running' }, 5000)
    saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.tasks.find(t => t.id === 'a2').review.state, 'delivered')
    assert.equal(fake.followups.length, 0)
    assert.equal(fake.prompts.length, 2)
    assert.equal(saved.tasks.find(t => t.id === 'a3').workerState, 'running')
    workerAgents.set('worker-2', workerAgent(REPORT_DONE))
    await fake.emitTurnEnd({ id: 'worker-2' }, { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'completed' } } })
    await waitFor(() => checks === 1 && readState(stateFile).gate.some(g => String(g.key).startsWith('review-judge-failed:')), 5000)
    assert.equal(checks, 1)
    assert.equal(fake.followups.length, 0, 'internal notices never wake the front chat session')
    saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.gate.filter(g => String(g.key).startsWith('review-judge-failed:')).length, 1)
    assert.equal(saved.tasks.find(t => t.id === 'a3').review.state, 'pending')
    assert.equal(saved.tasks.find(t => t.id === 'a3').review.judgePending, true)
    assert.equal(saved.tasks.find(t => t.id === 'a1').review.state, 'batched')
    assert.equal(saved.tasks.find(t => t.id === 'a2').review.state, 'batched')
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('delivery queue: failed first task holds the queue until rerun; shelving releases it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-queue-fail-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, [
      { id: 'a1', title: '交付A-1', deliveryId: 'dA', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'w1', workerState: 'running', retries: 1, createdAt: 1, events: [] },
      { id: 'a2', title: '交付A-2', deliveryId: 'dA', owner: 'ai', state: 'doing', flag: 'wait', flagText: '排队中', workerState: 'queued', queuedAt: 2, createdAt: 2, events: [] },
    ])
    const fake = fakeCtx()
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => { throw new Error('should not check a failed delivery') } })
    await wait(30)
    await fake.emitTurnEnd({ id: 'w1' }, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'error', error: { message: 'boom' } } } })
    await wait(160)
    let saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.tasks.find(t => t.id === 'a1').flagText, '出错了')
    assert.equal(saved.tasks.find(t => t.id === 'a2').flagText, '等待前序处理')
    assert.equal(saved.tasks.find(t => t.id === 'a2').workerState, 'queued')
    assert.equal(fake.prompts.length, 0, 'a failure must not silently start the next Worker')
    // Shelving the failed task releases the queue.
    const shelved = await fake.request({ action: 'shelveTask', id: 'a1' })
    assert.equal(shelved.ok, true)
    await wait(120)
    saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.tasks.find(t => t.id === 'a1').state, 'shelved')
    assert.equal(saved.tasks.find(t => t.id === 'a2').workerState, 'running')
    assert.equal(fake.prompts.length, 1)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('delivery queue: merged check failure goes back to the last Worker, capped rounds fail to user without review notice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-queue-checkfail-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, [
      { id: 'a1', title: '交付A-1', deliveryId: 'dA', owner: 'ai', state: 'done', flag: 'done', flagText: '已生效', createdAt: 1, events: [] },
      { id: 'a2', title: '交付A-2', deliveryId: 'dA', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'w2', workerState: 'running', createdAt: 2, events: [], review: { } },
    ])
    const workerAgents = new Map([['w2', workerAgent(REPORT_DONE)]])
    const fake = fakeCtx({ workerAgents })
    let runs = 0
    apply(fake.ctx, { stateFile, mergeCheckMaxFixes: 1, mergeCheckRunner: async () => { runs++; return FAIL_CHECK() } })
    await wait(30)
    await fake.emitTurnEnd({ id: 'w2' }, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } })
    await waitFor(() => { const x = readState(stateFile).tasks.find(t => t.id === 'a2'); return runs === 1 && x?.review?.state === 'running' && x.flagText === '修复合并检查中' && fake.prompts.length === 1 }, 5000)
    let saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    let a2 = saved.tasks.find(t => t.id === 'a2')
    assert.equal(runs, 1)
    assert.equal(fake.followups.length, 0, 'no review notice while merge check failed')
    assert.equal(a2.review.state, 'running')
    assert.equal(a2.flagText, '修复合并检查中')
    assert.equal(fake.prompts.length, 1)
    const fixPrompt = fake.prompts[0].content[0].text
    assert.ok(fixPrompt.includes('合并检查未通过'))
    assert.ok(fixPrompt.includes('全量单测'))
    assert.ok(fixPrompt.includes('not ok 1 - queue test'))
    // Fix completes but check still fails: max fixes (1) reached -> escalate, no secretary review notice; one escalation notice is sent to secretary.
    await fake.emitTurnEnd({ id: 'w2' }, { type: 'turn/end', seq: 2, data: { turn: 1, reason: { kind: 'completed' } } })
    await waitFor(() => { const x = readState(stateFile).tasks.find(t => t.id === 'a2'); const gate = readState(stateFile).gate; return runs === 2 && x?.review?.state === 'merge-failed' && x.flagText === '合并检查失败' && x.workerState === 'idle' && gate.some(g => String(g.key).startsWith('merge-failed:') && String(g.reason).includes('交付合并检查未通过')) }, 5000)
    saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    a2 = saved.tasks.find(t => t.id === 'a2')
    assert.equal(runs, 2)
    assert.equal(a2.review.state, 'merge-failed')
    assert.equal(a2.flagText, '合并检查失败')
    assert.equal(fake.followups.length, 0)
    const state = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.ok(state.gate.some(g => String(g.key).startsWith('merge-failed:') && String(g.reason).includes('交付合并检查未通过')))
    assert.equal(a2.workerState, 'idle')
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('delivery merge check module: passes on a valid changed file, catches syntax errors and failing tests, limits output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa-check-module-'))
  try {
    mkdirSync(join(root, 'test'), { recursive: true })
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture', type: 'module' }))
    writeFileSync(join(root, 'ok.mjs'), 'export const ok = 1\n')
    writeFileSync(join(root, 'test', 'sample.test.mjs'), "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { ok } from '../ok.mjs'\ntest('ok', () => assert.equal(ok, 1))\n")
    const pass = await runMergeCheck({ pluginDir: root, reports: ['改动文件：ok.mjs'], timeoutMs: 30000 })
    assert.equal(pass.ok, true); assert.equal(pass.stage, 'done'); assert.equal(pass.tests.total, 1); assert.equal(pass.tests.fail, 0)
    assert.deepEqual(pass.syntax.changed.map(x => x.file), ['ok.mjs'])
    assert.ok(summarizeCheckForNotice(pass).includes('合并检查通过（1 项全过）'))
    // syntax failure
    writeFileSync(join(root, 'bad.mjs'), 'export const x = (\n')
    const syn = await runMergeCheck({ pluginDir: root, changedFiles: ['bad.mjs'], timeoutMs: 30000 })
    assert.equal(syn.ok, false); assert.equal(syn.stage, 'syntax'); assert.ok(syn.syntax.failed.includes('bad.mjs'))
    // failing test
    writeFileSync(join(root, 'test', 'sample.test.mjs'), "import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('fails', () => assert.equal(1, 2))\n")
    const fail = await runMergeCheck({ pluginDir: root, changedFiles: ['ok.mjs'], timeoutMs: 30000 })
    assert.equal(fail.ok, false); assert.equal(fail.stage, 'tests'); assert.equal(fail.tests.fail, 1); assert.ok(fail.tests.failure.tests.includes('fails'))
    assert.ok(fail.output.length <= 2000)
    const disabled = await runMergeCheck({ pluginDir: root, enabled: false })
    assert.equal(disabled.ok, true); assert.equal(disabled.skipped, true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('delivery merge check module: extracts plugin-relative changed files from reports and ignores outside paths', () => {
  const root = mkdtempSync(join(tmpdir(), 'pa-check-files-'))
  try {
    mkdirSync(join(root, 'lib'), { recursive: true })
    writeFileSync(join(root, 'lib', 'a.mjs'), 'export const a = 1\n')
    writeFileSync(join(root, 'index.js'), 'export const i = 1\n')
    const files = changedFilesForCheck(['结论：改了\n改动文件：lib/a.mjs；/etc/passwd.js；../outside.js；https://x.test/a.js；index.js'], root)
    assert.deepEqual(files.map(f => f.slice(root.length + 1)), ['index.js', 'lib/a.mjs'])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('delivery queue pure helpers: queued tasks are not mistaken for stalled and queue eligibility survives restart', async () => {
  const q = await import('../lib/delivery-queue.mjs')
  const s = { tasks: [
    { id: 'a1', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', deliveryId: 'd1' },
    { id: 'a2', owner: 'ai', state: 'doing', flag: 'wait', flagText: '排队中', workerState: 'queued', queuedAt: 5, deliveryId: 'd1' },
    { id: 'b1', owner: 'ai', state: 'done', flag: 'done', flagText: '已生效', deliveryId: 'd2' },
    { id: 'b2', owner: 'ai', state: 'doing', flag: 'wait', flagText: '排队中', workerState: 'queued', queuedAt: 6, deliveryId: 'd2' },
  ] }
  assert.equal(q.isQueueWaiting(s.tasks[1]), true)
  assert.equal(q.isWorkerRunning(s.tasks[1]), false)
  assert.equal(q.isWorkerRunning(s.tasks[0]), true)
  assert.deepEqual(q.pendingDeliveryQueues(s), ['d2'], 'only the delivery without a running Worker resumes its queue')
  s.tasks[0].state = 'done'; s.tasks[0].flag = 'done'
  assert.deepEqual(q.pendingDeliveryQueues(s).sort(), ['d1', 'd2'])
  assert.equal(q.blocksDeliveryQueue({ id: 'x', owner: 'ai', state: 'doing', flag: 'wait', flagText: '出错了', workerState: 'idle' }), true)
  assert.equal(q.blocksDeliveryQueue({ id: 'y', owner: 'ai', state: 'shelved', flag: 'wait', flagText: '已搁置' }), false)
  assert.equal(q.blocksDeliveryQueue({ id: 'z', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收' }), false)
})
