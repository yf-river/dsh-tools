import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, resolveConfig } from '../index.js'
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
