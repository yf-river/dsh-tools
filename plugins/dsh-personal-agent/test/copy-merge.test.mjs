import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, resolveConfig, SECRETARY_DISPATCH_RULES } from '../index.js'
import { COPY_MERGE_EXCLUDES, COPY_MERGE_CONFLICT_CHOICES, copyMergeBaselineHash, copyMergeBaselineMap, createWorkCopy, readWorkCopyBaseline, removeWorkCopy, observeCopyDiff, threeWayMergeText, mergeBothSides, chooseCopyConflict, copyMergeIncrementalCheck, rebaseCopyIntoMainline } from '../index.js'

const INDEX = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms))
async function waitFor(fn, timeout = 4000) {
  const deadline = Date.now() + timeout
  for (;;) { let v; try { v = await fn() } catch { v = false }; if (v) return v; if (Date.now() > deadline) throw new Error('waitFor timeout'); await wait(25) }
}

function fixture(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pa-copy-fixture-'))
  const mainline = join(root, 'mainline')
  const workspace = join(root, 'workspace')
  mkdirSync(join(mainline, 'test'), { recursive: true })
  mkdirSync(workspace, { recursive: true })
  writeFileSync(join(mainline, 'package.json'), '{"type":"module"}')
  writeFileSync(join(mainline, 'state.json'), '{"tasks":[]}')
  writeFileSync(join(mainline, 'index.js'), ['export const alpha = 1', 'export function one() { return alpha }', 'export function two() { return 2 }'].join('\n'))
  writeFileSync(join(mainline, 'test', 'sample.test.mjs'), ['import test from \'node:test\'', 'import assert from \'node:assert/strict\'', 'test(\'sample\', () => assert.equal(1, 1))'].join('\n'))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(mainline, path, '..'), { recursive: true })
    writeFileSync(join(mainline, path), text)
  }
  return { root, mainline, workspace }
}

test('副本创建/清理：cp -a 源码快照、基线哈希与时间，state 保持单一', async () => {
  const { root, mainline, workspace } = fixture()
  try {
    const before = Date.now()
    const record = await createWorkCopy({ pluginDir: mainline, workspace, taskId: 't-alpha' })
    assert.ok(record.copyDir.includes('/work-copies/'))
    assert.ok(record.baselineAt >= before)
    assert.equal(record.baselineHash, copyMergeBaselineHash(Object.entries(record.baseline).map(([path, hash]) => ({ path, hash }))))
    assert.deepEqual(record.baseline, await copyMergeBaselineMap(record.baselineDir))
    assert.equal(record.copyHash, record.baselineHash)
    assert.equal(readFileSync(join(record.copyDir, 'index.js'), 'utf8'), readFileSync(join(mainline, 'index.js'), 'utf8'))
    assert.equal(existsSync(join(record.copyDir, 'state.json')), false)
    assert.equal(existsSync(join(record.copyDir, '.copy-baseline', 'state.json')), false)
    assert.equal(existsSync(join(mainline, '.copy-baseline.json')), false)
    assert.equal(existsSync(join(workspace, 'state.json')), false)
    assert.deepEqual(await readWorkCopyBaseline(record.copyDir), record)
    assert.equal(await removeWorkCopy(record.copyDir), true)
    assert.equal(existsSync(record.copyDir), false)
    assert.equal(await removeWorkCopy(mainline), false)
    assert.ok(COPY_MERGE_EXCLUDES.includes('state.json'))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('交回时事后 diff 观测：实际改动文件/符号登记冲突登记表，无事前预测', async () => {
  const { root, mainline, workspace } = fixture()
  try {
    const record = await createWorkCopy({ pluginDir: mainline, workspace, taskId: 't-diff' })
    writeFileSync(join(record.copyDir, 'index.js'), ['export const alpha = 1', 'export function one() { return alpha }', 'export function two() { return 2 }', 'export function addedInCopy() { return 9 }'].join('\n'))
    mkdirSync(join(record.copyDir, 'lib'), { recursive: true })
    writeFileSync(join(record.copyDir, 'lib', 'extra.mjs'), 'export const extra = 1\n')
    writeFileSync(join(mainline, 'index.js'), readFileSync(join(mainline, 'index.js'), 'utf8').replace('return 2', 'return 22'))
    const obs = await observeCopyDiff({ copyDir: record.copyDir, mainlineDir: mainline, baseline: record.baseline })
    assert.deepEqual(obs.files.map(f => f.path), ['index.js', 'lib/extra.mjs'])
    assert.ok(obs.symbols.includes('addedInCopy'))
    assert.equal(obs.files[0].mainlineChanged, true)
    assert.equal(obs.conflicts.length, 1)
    assert.equal(obs.conflicts[0].path, 'index.js')
    assert.deepEqual(obs.register.map(x => x.path), ['index.js', 'lib/extra.mjs'])
    assert.equal(INDEX.includes('pumpWriteScopeQueues'), false)
    assert.equal(INDEX.includes('normalizeWriteScopes'), false)
    assert.equal(INDEX.includes('writeScopeWaitTimeoutMs'), false)
    assert.equal(INDEX.includes('写范围等待超时'), false)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('rebase 合并：同文件不同函数自动合并到当前主线并过增量检查', async () => {
  const { root, mainline, workspace } = fixture()
  try {
    const record = await createWorkCopy({ pluginDir: mainline, workspace, taskId: 't-rebase' })
    const baseText = readFileSync(join(record.copyDir, 'index.js'), 'utf8')
    writeFileSync(join(record.copyDir, 'index.js'), baseText.replace('return 2', 'return 2 + 100'))
    writeFileSync(join(mainline, 'index.js'), baseText.replace('return alpha', 'return alpha + 1'))
    const result = await rebaseCopyIntoMainline({ copyDir: record.copyDir, mainlineDir: mainline, baselineDir: record.baselineDir, baseline: record.baseline, check: async () => ({ ok: true, note: '增量检查通过' }) })
    assert.equal(result.ok, true)
    assert.equal(result.stage, 'merged')
    assert.deepEqual(result.written, ['index.js'])
    assert.equal(result.conflicts.length, 0)
    const merged = readFileSync(join(mainline, 'index.js'), 'utf8')
    assert.ok(merged.includes('return alpha + 1'))
    assert.ok(merged.includes('return 2 + 100'))
    assert.ok(result.check.ok)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('三路对比、冲突三选一、合并两边与增量检查护栏', async () => {
  const base = ['const a = 1', 'const b = 2', 'const c = 3'].join('\n')
  const copy = base.replace('const b = 2', 'const b = 20')
  const main = base.replace('const b = 2', 'const b = 30')
  const merged = await threeWayMergeText(base, copy, main)
  assert.equal(merged.ok, false)
  assert.ok(merged.conflict.includes('<<<<<<<'))
  const both = mergeBothSides(merged.text)
  assert.ok(both.includes('const bFromCopy = 20'))
  assert.ok(both.includes('const b = 30'))
  assert.ok(!both.includes('<<<<<<<'))
  assert.equal(chooseCopyConflict('accept'), 'merge-both')
  assert.equal(chooseCopyConflict('reject'), 'replay')
  assert.equal(chooseCopyConflict('decision'), 'decision-card')
  assert.deepEqual(COPY_MERGE_CONFLICT_CHOICES, ['merge-both', 'replay', 'decision-card'])
  const { root, mainline, workspace } = fixture()
  try {
    const record = await createWorkCopy({ pluginDir: mainline, workspace, taskId: 't-conflict' })
    const baseText = readFileSync(join(record.copyDir, 'index.js'), 'utf8')
    writeFileSync(join(record.copyDir, 'index.js'), baseText.replace('return alpha', 'return alpha + 100'))
    writeFileSync(join(mainline, 'index.js'), baseText.replace('return alpha', 'return alpha + 200'))
    const replay = await rebaseCopyIntoMainline({ copyDir: record.copyDir, mainlineDir: mainline, baselineDir: record.baselineDir, baseline: record.baseline, conflictChoice: 'replay' })
    assert.equal(replay.ok, false)
    assert.equal(replay.stage, 'conflict')
    assert.equal(replay.conflicts[0].choice, 'replay')
    assert.equal(readFileSync(join(mainline, 'index.js'), 'utf8'), baseText.replace('return alpha', 'return alpha + 200'))
    const decide = await rebaseCopyIntoMainline({ copyDir: record.copyDir, mainlineDir: mainline, baselineDir: record.baselineDir, baseline: record.baseline, conflictChoice: 'decision-card' })
    assert.equal(decide.stage, 'conflict')
    assert.equal(decide.conflicts[0].choice, 'decision-card')
    const bothResult = await rebaseCopyIntoMainline({ copyDir: record.copyDir, mainlineDir: mainline, baselineDir: record.baselineDir, baseline: record.baseline, conflictChoice: 'merge-both', check: async () => ({ ok: true, note: 'ok' }) })
    assert.equal(bothResult.ok, true)
    const text = readFileSync(join(mainline, 'index.js'), 'utf8')
    assert.ok(text.includes('return alpha + 100'))
    assert.ok(text.includes('return alpha + 200'))
    assert.equal((await copyMergeIncrementalCheck(mainline, ['index.js'], { tests: ['test/sample.test.mjs'] })).ok, true)
    writeFileSync(join(mainline, 'broken.js'), 'const =\n')
    const bad = await copyMergeIncrementalCheck(mainline, ['broken.js'])
    assert.equal(bad.ok, false)
    assert.match(bad.note, /语法检查未通过/)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('冲突决策卡与依赖队列：撞段出卡，前序合并后后序从新基线起步', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-copy-host-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const sandbox = fixture()
    const stateFile = setupState(dir, [
      { id: 'lead', title: '前序', owner: 'ai', state: 'doing', flag: 'wait', flagText: '排队中', workerState: 'queued', createdAt: 1, events: [] },
    ])
    const fake = fakeCtx()
    apply(fake.ctx, { stateFile, workspace: join(dir, 'workspace'), copyMergePluginDir: sandbox.mainline, copyMergeMainlineDir: sandbox.mainline, copyMergeCheck: async () => ({ ok: true, note: 'ok' }) })
    await wait(40)
    await fake.tool('task_create', { title: '后序', detail: '等前序合并', noProject: true, blockedBy: ['lead'] })
    await wait(80)
    let saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const follower = saved.tasks.find(t => t.title === '后序')
    assert.equal(follower.workerState, 'queued')
    assert.equal(follower.copyMerge, undefined)
    assert.equal(fake.prompts.length, 0)
    await fake.request({ action: 'startTask', id: 'lead' })
    await waitFor(async () => JSON.parse(readFileSync(stateFile, 'utf8')).tasks.find(t => t.id === 'lead')?.copyMerge?.copyDir)
    const leadMerge = await fake.request({ action: 'copyMerge', id: 'lead' })
    assert.equal(leadMerge.ok, true)
    await waitFor(async () => JSON.parse(readFileSync(stateFile, 'utf8')).tasks.find(t => t.id === follower.id)?.workerState === 'running')
    saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.ok(saved.tasks.find(t => t.id === follower.id).copyMerge?.baselineHash)
    assert.equal(saved.tasks.find(t => t.id === follower.id).copyMerge.baselineHash, copyMergeBaselineHash(Object.entries(await copyMergeBaselineMap(sandbox.mainline)).map(([path, hash]) => ({ path, hash }))), 'dependency ready: auto-released from the merged mainline baseline')
    const record = saved.tasks.find(t => t.id === follower.id).copyMerge
    const base = readFileSync(join(record.copyDir, 'index.js'), 'utf8')
    writeFileSync(join(record.copyDir, 'index.js'), base.replace('return alpha', 'return alpha + 100'))
    writeFileSync(join(sandbox.mainline, 'index.js'), base.replace('return alpha', 'return alpha + 200'))
    const conflict = await fake.request({ action: 'copyMerge', id: follower.id })
    assert.equal(conflict.ok, false)
    assert.equal(conflict.result.stage, 'conflict')
    const card = (await fake.request({ action: 'state' })).state.tasks.find(t => t.owner === 'human' && t.parentTaskId === follower.id)
    assert.ok(card)
    assert.ok(String(card.sourceRef || '').startsWith('copy-merge:'))
    assert.equal(card.recommend, 'decision-card')
    assert.ok((card.options || []).some(o => o.value === 'replay'))
    fs.rmSync(sandbox.root, { recursive: true, force: true })
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('合并结果检查不通过不落库', async () => {
  const { root, mainline, workspace } = fixture()
  try {
    const record = await createWorkCopy({ pluginDir: mainline, workspace, taskId: 't-check' })
    const original = readFileSync(join(mainline, 'index.js'), 'utf8')
    writeFileSync(join(record.copyDir, 'index.js'), original.replace('return 2', 'return 2 + 1'))
    const result = await rebaseCopyIntoMainline({ copyDir: record.copyDir, mainlineDir: mainline, baselineDir: record.baselineDir, baseline: record.baseline, check: async () => ({ ok: false, note: '相关单测未通过' }) })
    assert.equal(result.ok, false)
    assert.equal(result.stage, 'check')
    assert.deepEqual(result.written, undefined)
    assert.equal(readFileSync(join(mainline, 'index.js'), 'utf8'), original)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

function fakeCtx() {
  let handler = null
  const tools = new Map(), events = {}, prompts = []
  let createdCount = 0
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'w-' + (++createdCount) }), rename: async () => {}, selectModel: async () => {}, prompt: async (req) => { prompts.push(req); return { accepted: true } } }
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
    tool: async (name, args) => {
      const agent = { session: { id: 'sec-1' }, ctx: { tools: { ctx: { tools: { register(def) { tools.set(def.name, def); return () => {} } } }, restrict() { return () => {} } } } }
      for (const cb of events['agent/pre-step'] || []) await cb({ agent }, async () => {})
      for (const cb of events['agent/created'] || []) await cb({ agent })
      const def = tools.get(name)
      assert.ok(def, 'tool registered: ' + name)
      return def.execute(args, {})
    },
    request: (body) => new Promise(resolveRequest => {
      const res = { writeHead() {}, end(payload) { resolveRequest(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    }),
  }
}

function setupState(dir, tasks = []) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks, decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [] }))
  return stateFile
}

test('派活：两条同基线任务真并行、副本开工说明含基线哈希、无写范围排队/超时状态', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-copy-host-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir)
    const fake = fakeCtx()
    apply(fake.ctx, { stateFile, workspace: join(dir, 'workspace'), copyMergeCheck: async () => ({ ok: true, note: 'ok' }) })
    await wait(40)
    await fake.tool('task_create', { title: '副本任务 A', detail: '只读低风险', noProject: true })
    await fake.tool('task_create', { title: '副本任务 B', detail: '只读低风险', noProject: true })
    await waitFor(async () => JSON.parse(readFileSync(stateFile, 'utf8')).tasks.filter(t => t.workerState === 'running').length === 2)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    for (const t of saved.tasks) {
      assert.equal(t.workerState, 'running')
      assert.ok(t.copyMerge?.baselineHash)
      assert.ok(t.copyMerge?.baselineAt)
      assert.ok(t.copyMerge?.copyDir.includes('/work-copies/'))
      assert.equal(t.copyMerge?.baseline?.['state.json'], undefined)
      assert.ok(!String(t.flagText || '').includes('写范围'))
      assert.equal(t.writeScopes, undefined)
    }
    const briefs = fake.prompts.map(p => p.content[0].text).join('\n')
    assert.ok(briefs.includes('源码副本：开工已 cp -a 快照'))
    assert.ok(briefs.includes('基线哈希'))
    assert.ok(!briefs.includes('声明写范围'))
    assert.equal(saved.tasks[0].copyMerge.copyDir === saved.tasks[1].copyMerge.copyDir, false)
    assert.equal(resolveConfig().writeScopeWaitTimeoutMs, undefined)
    assert.ok(SECRETARY_DISPATCH_RULES.includes('派活不做事前写范围预测'))
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome
    try { fs.rmSync(join(dir, 'workspace', 'work-copies'), { recursive: true, force: true }) } catch {}
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('副本交回闭环：copyObserve 观测 diff、copyMerge 落库并清理副本', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-copy-host-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir)
    const sandbox = fixture()
    const fake = fakeCtx()
    apply(fake.ctx, { stateFile, workspace: join(dir, 'workspace'), copyMergePluginDir: sandbox.mainline, copyMergeMainlineDir: sandbox.mainline, copyMergeCheck: async () => ({ ok: true, note: '增量检查通过' }) })
    await wait(40)
    await fake.tool('task_create', { title: '副本交回任务', detail: '只读低风险', noProject: true })
    await waitFor(async () => JSON.parse(readFileSync(stateFile, 'utf8')).tasks[0]?.copyMerge?.copyDir)
    let saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const task = saved.tasks[0]
    const record = task.copyMerge
    const base = readFileSync(join(record.copyDir, 'index.js'), 'utf8')
    writeFileSync(join(record.copyDir, 'index.js'), base.replace('return 2', 'return 2 + 7'))
    const observed = await fake.request({ action: 'copyObserve', id: task.id })
    assert.equal(observed.ok, true)
    assert.ok(observed.observation.files.some(f => f.path === 'index.js'), 'copy diff should see index.js')
    assert.ok(observed.observation.register.length >= 1)
    const merged = await fake.request({ action: 'copyMerge', id: task.id })
    assert.equal(merged.ok, true, 'copyMerge: ' + JSON.stringify(merged).slice(0, 600))
    assert.equal(merged.result.stage, 'merged')
    assert.equal(existsSync(record.copyDir), false)
    saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.tasks[0].copyMerge.cleaned, true)
    assert.ok(saved.tasks[0].copyMerge.observation.register.length >= 1)
    assert.equal((saved.gate || []).some(g => String(g.key || '').startsWith('copy-merge:')), true)
    assert.equal((saved.gate || []).some(g => String(g.key || '').includes('write-scope')), false)
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
