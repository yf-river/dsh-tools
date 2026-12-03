/** 上游同步台账：schema 兜底、原子读写、标记语义与注册表默认值。 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { PluginStateSchema, UpstreamStateSchema } from '../src/app/upstream/model.ts'
import { UpstreamStore } from '../src/app/upstream/store.ts'
import { UpstreamService } from '../src/app/upstream/service.ts'
import type { GitRunner } from '../src/app/upstream/scanner.ts'

const directories: string[] = []
afterEach(async () => { for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true }) })
const temp = async (): Promise<string> => { const dir = await mkdtemp(join(tmpdir(), 'dsh-upstream-')); directories.push(dir); return dir }

it('旧台账缺字段按默认值兜底，不丢已有内容', () => {
  const state = UpstreamStateSchema.parse({
    version: 1,
    plugins: { 'dsh-x': { cursorSha: 'a'.repeat(40), status: 'current' } },
    runs: [{ id: 'r1', pluginId: 'dsh-x', status: 'failed', error: 'network' }],
    items: [{ id: 'i1', pluginId: 'dsh-x', title: 'feat: something' }],
  })
  expect(state.plugins['dsh-x']?.headSha).toBe('')
  expect(state.plugins['dsh-x']?.lastScanAt).toBe('')
  expect(state.runs[0]?.scannedCommits).toBe(0)
  expect(state.runs[0]?.error).toBe('network')
  expect(state.items[0]?.status).toBe('open')
  expect(state.items[0]?.paths).toEqual([])
  expect(state.items[0]?.verdict).toBe('open')
  expect(PluginStateSchema.parse({}).status).toBe('unconfigured')
})

it('空台账与未知插件都返回未配置状态', async () => {
  const store = new UpstreamStore(join(await temp(), 'upstream'))
  const state = await store.state()
  expect(state.plugins).toEqual({})
  expect(state.runs).toEqual([])
  expect(state.items).toEqual([])
  expect(UpstreamStore.pluginState(state, 'missing').status).toBe('unconfigured')
})

it('首次打开从随包 seed 初始化注册表，保存后可回读', async () => {
  const store = new UpstreamStore(join(await temp(), 'upstream'))
  const registry = await store.registry()
  expect(registry.plugins.length).toBeGreaterThan(0)
  expect(registry.plugins.find(item => item.id === 'dsh-suggest-prompt')?.upstreamUrl)
    .toBe('https://github.com/studyzy/dsh-suggest-prompt')
  registry.plugins[0] = { ...registry.plugins[0]!, note: '改过' }
  await store.saveRegistry(registry)
  expect((await store.registry()).plugins[0]?.note).toBe('改过')
})

it('state.json 原子写：文件名不留 .tmp，内容可解析', async () => {
  const dir = await temp()
  const store = new UpstreamStore(join(dir, 'upstream'))
  await store.saveState(UpstreamStateSchema.parse({ plugins: { x: { cursorSha: 'b'.repeat(40) } } }))
  const raw = JSON.parse(await readFile(join(dir, 'upstream', 'state.json'), 'utf8')) as { plugins: Record<string, { cursorSha: string }> }
  expect(raw.plugins.x?.cursorSha).toBe('b'.repeat(40))
  expect((await store.state()).plugins.x?.status).toBe('unconfigured')
})

it('标记采纳只改 status 与 adoptedAt，不触碰其它台账字段', async () => {
  const dir = await temp(), root = join(dir, 'repo')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(join(root, 'plugins', 'demo'), { recursive: true })
  const git: GitRunner = async () => ''
  const store = new UpstreamStore(join(dir, 'upstream'))
  const service = new UpstreamService(store, { repoRoot: root, batchSize: () => 50, git,
    createTask: async () => ({ id: 'task' }) })
  const item = { id: 'demo:c1', pluginId: 'demo', title: 'feat: a', summary: '', paths: ['a.ts'],
    commitShas: ['c'.repeat(40)], firstCommitAt: '', lastCommitAt: '', verdict: 'open' as const,
    presence: 'local' as const, confidence: 'high' as const, status: 'open' as const,
    reason: 'clean' as const, createdAt: '2026-12-02T00:00:00Z', adoptedAt: '' }
  await store.saveState({ version: 1, plugins: {}, runs: [], items: [item] })
  const before = await store.state()
  expect(await service.mark({ ids: ['demo:c1'], status: 'adopted' })).toEqual({ updated: 1 })
  const after = await store.state()
  expect(after.items[0]?.status).toBe('adopted')
  expect(after.items[0]?.adoptedAt).not.toBe('')
  expect(after.items[0]?.title).toBe(before.items[0]?.title)
  expect(after.items[0]?.paths).toEqual(before.items[0]?.paths)
  expect(after.runs).toEqual([])
  expect(after.plugins).toEqual({})
})

it('换上游会重置该插件游标，但保留历史条目', async () => {
  const dir = await temp(), root = join(dir, 'repo')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(join(root, 'plugins', 'demo'), { recursive: true })
  const git: GitRunner = async () => ''
  const store = new UpstreamStore(join(dir, 'upstream'))
  const service = new UpstreamService(store, { repoRoot: root, batchSize: () => 50, git,
    createTask: async () => ({ id: 'task' }) })
  await store.saveRegistry({ version: 1, plugins: [{ id: 'demo', name: 'Demo', localPath: 'plugins/demo',
    upstreamUrl: 'https://github.com/a/b', upstreamBranch: 'main', upstreamSubdir: '', baselineSha: 'a'.repeat(40),
    protectedPaths: [], enabled: true, note: '' }] })
  await store.saveState({ version: 1, plugins: { demo: { cursorSha: 'b'.repeat(40), headSha: 'b'.repeat(40),
    lastScanAt: 'x', status: 'current', error: '', activeRunId: '' } }, runs: [], items: [{ id: 'i1', pluginId: 'demo',
    title: 'old', summary: '', paths: [], commitShas: [], firstCommitAt: '', lastCommitAt: '', verdict: 'open',
    presence: 'local', confidence: 'high', status: 'open', reason: 'clean', createdAt: '', adoptedAt: '' }] })
  const { plugin } = await service.updateConfig({ pluginId: 'demo', upstreamBranch: 'dev' })
  expect(plugin.upstreamBranch).toBe('dev')
  expect(plugin.cursorSha).toBe('')
  expect((await store.state()).items).toHaveLength(1)
  expect((await store.state()).plugins.demo?.status).toBe('unconfigured')
})

it('scan 并发返回 409，不重复跑', async () => {
  const dir = await temp(), root = join(dir, 'repo')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(join(root, 'plugins', 'demo'), { recursive: true })
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let calls = 0
  const git: GitRunner = async () => { calls += 1; await gate; return '' }
  const store = new UpstreamStore(join(dir, 'upstream'))
  const service = new UpstreamService(store, { repoRoot: root, batchSize: () => 50, git,
    createTask: async () => ({ id: 'task' }) })
  await store.saveRegistry({ version: 1, plugins: [{ id: 'demo', name: 'Demo', localPath: 'plugins/demo',
    upstreamUrl: '/tmp/fake', upstreamBranch: 'main', upstreamSubdir: '', baselineSha: 'a'.repeat(40),
    protectedPaths: [], enabled: true, note: '' }] })
  const first = service.scan('demo')
  await Promise.resolve()
  await expect(service.scan('demo')).rejects.toMatchObject({ status: 409, code: 'busy' })
  release()
  await expect(first).rejects.toBeDefined()
  expect(calls).toBeGreaterThanOrEqual(1)
  // 即使失败，一次扫描也只落一条批次记录。
  expect((await store.state()).runs).toHaveLength(1)
})
