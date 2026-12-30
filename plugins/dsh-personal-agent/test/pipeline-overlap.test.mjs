import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { apply, relatedTestFiles, gradedCheckCacheKey, runGradedMergeCheck } from '../index.js'

const wait = (ms = 30) => new Promise(r => setTimeout(r, ms))
async function waitFor(fn, timeout = 5000) {
  const deadline = Date.now() + timeout
  for (;;) { let v; try { v = await fn() } catch { v = false }; if (v) return v; if (Date.now() > deadline) throw new Error('waitFor timeout'); await wait(20) }
}
const readState = (file) => JSON.parse(readFileSync(file, 'utf8'))
const REPORT_DONE = ['结论：这一步做完了', '新决定：无', '新问题：无', '改动文件：无', '生效方式：不用处理'].join('\n')
const workerAgent = (report = REPORT_DONE) => ({ session: { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: report }] } } }] } })
const PASS_CHECK = async () => ({ ok: true, stage: 'done', graded: true, syntax: { changed: [] }, tests: { total: 3, pass: 3, fail: 0, files: 1, ok: true }, durationMs: 5, note: '分级检查通过', output: '' })

function fakeCtx({ workerAgents = new Map(), prompts = [] } = {}) {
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
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'worker-' + (++createdCount) }), rename: async () => {}, selectModel: async () => {}, prompt: async (req) => { prompts.push(req); return { accepted: true } }, resolveAgent: async () => ({ agent: {} }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      if (name === 'permissionPresets') return { set() {} }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return {
    ctx, tools, prompts, events, agents,
    emitTurnEnd: async (session, event) => { for (const cb of events['session/event'] || []) await cb(session, event) },
    request: (body) => new Promise(resolvePromise => {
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
const withHarness = async (fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-pipeline-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try { return await fn(dir) } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
}
const endTurn = (fake, sid, seq) => fake.emitTurnEnd({ id: sid }, { type: 'turn/end', seq, data: { turn: 1, reason: { kind: 'completed' } } })

test('收口窗口串行不变：运行期不再跑全量单测，全量只在收口窗口统一跑一次', () => {
  assert.equal(typeof runGradedMergeCheck, 'function')
  assert.ok(!String(readFileSync(resolve(new URL('../index.js', import.meta.url).pathname), 'utf8')).includes("'--test', '--test-concurrency=1', '--test-reporter=tap', ...files"))
})

test('分级检查：按实际 diff 只挑相关测试，缓存键含源码哈希与测试文件哈希', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-graded-'))
  try {
    mkdirSync(join(dir, 'test'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), '{}')
    writeFileSync(join(dir, 'index.js'), 'export const a = 1\n')
    writeFileSync(join(dir, 'test', 'delivery-queue.test.mjs'), "import test from 'node:test'\ntest('x', () => {})\n")
    writeFileSync(join(dir, 'test', 'unrelated.test.mjs'), "import test from 'node:test'\ntest('y', () => {})\n")
    const changed = ['index.js']
    const tests = relatedTestFiles(changed, dir, ['myNewSymbol'])
    assert.ok(tests.includes('delivery-queue.test.mjs') === false, '无引用时不误选无关测试')
    writeFileSync(join(dir, 'test', 'delivery-queue.test.mjs'), "import { myNewSymbol } from '../index.js'\nimport test from 'node:test'\ntest('x', () => {})\n")
    const tests2 = relatedTestFiles(changed, dir, ['myNewSymbol'])
    assert.ok(tests2.includes('delivery-queue.test.mjs'), '引用新符号时选中相关测试')
    assert.ok(!tests2.includes('unrelated.test.mjs'), '不跑无关测试')
    const k1 = gradedCheckCacheKey(dir, changed, tests2)
    writeFileSync(join(dir, 'test', 'delivery-queue.test.mjs'), "import test from 'node:test'\ntest('x changed', () => {})\n")
    const k2 = gradedCheckCacheKey(dir, changed, tests2)
    assert.notEqual(k1, k2, '测试文件哈希变化后缓存键失效')
    writeFileSync(join(dir, 'index.js'), 'export const a = 2\n')
    assert.notEqual(k2, gradedCheckCacheKey(dir, changed, tests2), '源码哈希变化后缓存键失效')
    const result = await runGradedMergeCheck({ pluginDir: dir, changedFiles: changed, testFiles: tests2, timeoutMs: 30000 })
    assert.equal(result.ok, true)
    assert.equal(result.graded, true)
    assert.deepEqual(result.tests.files, 1, '只跑相关单测，全量单测留到收口窗口')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('缓存命中：同一源码哈希 + 测试哈希第二次不重复跑分级检查', async () => {
  await withHarness(async (dir) => {
    const stateFile = setupState(dir, [
      { id: 'a', title: '交付A', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'wa', workerState: 'running', createdAt: 1, events: [] },
    ])
    const fake = fakeCtx({ workerAgents: new Map([['wa', workerAgent('结论：做完了\n新决定：无\n新问题：无\n改动文件：index.js\n')]]) })
    let checks = 0
    const dir2 = mkdtempSync(join(tmpdir(), 'pa-graded-src-'))
    mkdirSync(join(dir2, 'test'), { recursive: true })
    writeFileSync(join(dir2, 'package.json'), '{}')
    writeFileSync(join(dir2, 'index.js'), 'export const a = 1\n')
    writeFileSync(join(dir2, 'test', 'sample.test.mjs'), "import test from 'node:test'\ntest('s', () => {})\n")
    apply(fake.ctx, { stateFile, copyMerge: 'false', gradedCheckPluginDir: dir2, gradedCheckCache: true, mergeCheckRunner: async () => { checks++; return PASS_CHECK() } })
    await wait(40)
    await endTurn(fake, 'wa', 1)
    await waitFor(async () => (await fake.request({ action: 'pipeline' })).pipeline.stats.check.misses >= 1)
    assert.equal(checks, 1)
    await fake.request({ action: 'recheck', id: 'a' })
    await wait(120)
    assert.equal(checks, 1, '相同哈希命中缓存，不重复跑检查')
    const snap = (await fake.request({ action: 'pipeline' })).pipeline
    assert.ok(snap.stats.check.hits >= 1, '诊断到缓存命中')
    assert.equal(snap.layer, 3)
    assert.equal(snap.gradedCache, true)
    assert.equal(snap.fullSuiteOnlyInClosingWindow, true)
    rmSync(dir2, { recursive: true, force: true })
  })
})

test('队列重叠：A 回收/检查期间 B 已在副本开工，回收段不占开工许可', async () => {
  await withHarness(async (dir) => {
    const stateFile = setupState(dir, [
      { id: 'a', title: '交付A', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'wa', workerState: 'running', createdAt: 1, events: [] },
      { id: 'b', title: '交付B', owner: 'ai', state: 'todo', flag: 'wait', createdAt: 2, events: [] },
    ])
    const fake = fakeCtx({ workerAgents: new Map([['wa', workerAgent()]]) })
    let release
    const slow = new Promise(r => { release = r })
    apply(fake.ctx, { stateFile, workspace: join(dir, 'workspace'), copyMergePluginDir: resolve(new URL('../', import.meta.url).pathname), copyMergeMainlineDir: resolve(new URL('../', import.meta.url).pathname), mergeCheckRunner: async () => { await slow; return PASS_CHECK() } })
    await wait(40)
    await endTurn(fake, 'wa', 1)
    await waitFor(async () => (await fake.request({ action: 'pipeline' })).pipeline.running.check)
    const during = (await fake.request({ action: 'pipeline' })).pipeline
    assert.equal(during.running.check, true, 'A 合并检查正在回收队列跑')
    assert.equal(during.stats.dispatch.started, 0)
    // B 是不同交付，A 检查/判官/落库期间照常开工。
    await fake.request({ action: 'startTask', id: 'b' })
    await waitFor(async () => readState(stateFile).tasks.find(t => t.id === 'b')?.workerState === 'running')
    const saved = readState(stateFile)
    const b = saved.tasks.find(t => t.id === 'b')
    assert.equal(b.flagText, '运行中')
    assert.ok(b.copyMerge?.copyDir, 'B 已在源码副本开工')
    assert.ok(b.copyMerge.copyDir.includes('/work-copies/'))
    const overlap = (await fake.request({ action: 'pipeline' })).pipeline
    assert.equal(overlap.running.check, true, 'A 仍在检查，B 已开工')
    assert.ok(overlap.stats.recycle.overlap >= 1, '记录到回收期间开工的重叠')
    assert.ok(overlap.stats.dispatch.started >= 1)
    release()
    await waitFor(async () => readState(stateFile).tasks.find(t => t.id === 'a')?.review?.state === 'pending')
    const after = readState(stateFile)
    assert.equal(after.tasks.find(t => t.id === 'a').review.state, 'pending', '检查通过后进入判官判定')
    assert.ok((after.gate || []).some(g => String(g.key).startsWith('review-judge-failed:')))
  })
})

test('同任务内部顺序：先交回再检查再判定再生效，判官队列独立于开工', async () => {
  await withHarness(async (dir) => {
    const stateFile = setupState(dir, [
      { id: 'a', title: '交付A', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'wa', workerState: 'running', createdAt: 1, events: [] },
    ])
    const fake = fakeCtx({ workerAgents: new Map([['wa', workerAgent()]]) })
    apply(fake.ctx, { stateFile, copyMerge: 'false', mergeCheckRunner: PASS_CHECK })
    await wait(40)
    await endTurn(fake, 'wa', 1)
    await waitFor(async () => readState(stateFile).tasks.find(t => t.id === 'a')?.review?.state === 'pending')
    const snap = (await fake.request({ action: 'pipeline' })).pipeline
    assert.equal(snap.stats.recycle.done >= 2, true, '合并落库与检查两段均在回收队列走完')
    assert.ok(snap.stats.judge.enqueued >= 1, '判官在自己的队列持续跑')
    assert.equal(snap.fullSuiteOnlyInClosingWindow, true)
    const saved = readState(stateFile)
    const task = saved.tasks.find(t => t.id === 'a')
    assert.equal(task.review.state, 'pending', '判官未给出结论前不自动生效')
    assert.ok((saved.gate || []).some(g => String(g.key).startsWith('review-judge-failed:')))
    assert.ok((task.events || []).some(e => e.type === 'merge-check'), '合并检查留痕在判定之前')
  })
})
