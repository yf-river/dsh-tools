/** 上游同步台账：schema 兜底、旧数据折算、原子读写、标记语义、多上游与回写。 */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { RegistrySchema, SourceStateSchema, UpstreamStateSchema, UpstreamItemSchema,
  aggregateStatus, migrateEntry, migratePluginState } from '../src/app/upstream/model.ts'
import { UpstreamStore } from '../src/app/upstream/store.ts'
import { UpstreamService } from '../src/app/upstream/service.ts'
import type { GitRunner } from '../src/app/upstream/scanner.ts'
import type { Registry, UpstreamState } from '../src/app/upstream/model.ts'

const directories: string[] = []
afterEach(async () => { for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true }) })
const temp = async (): Promise<string> => { const dir = await mkdtemp(join(tmpdir(), 'dsh-upstream-')); directories.push(dir); return dir }

/** 一个已存在的插件目录 + 服务实例，git 用桩替代。 */
async function harness(git: GitRunner = async () => '') {
  const dir = await temp(), root = join(dir, 'repo')
  await mkdir(join(root, 'plugins', 'demo'), { recursive: true })
  const store = new UpstreamStore(join(dir, 'upstream'))
  const service = new UpstreamService(store, { repoRoot: root, batchSize: () => 50, git,
    createTask: async () => ({ id: 'task' }) })
  return { dir, root, store, service }
}
const registryOf = (upstreams: Registry['plugins'][number]['upstreams'], more: Partial<Registry['plugins'][number]> = {}): Registry =>
  ({ version: 2, plugins: [{ id: 'demo', name: 'Demo', localPath: 'plugins/demo', upstreams,
    protectedPaths: [], enabled: true, note: '', ...more }] })
const source = (id: string, url = 'https://github.com/a/b') =>
  ({ id, label: '', url, branch: 'main', subdir: '', baselineSha: 'a'.repeat(40), protectedPaths: [] as string[] })
const itemOf = (id: string, more: Record<string, unknown> = {}) => UpstreamItemSchema.parse({ id, pluginId: 'demo',
  sourceId: 'default', title: 'feat: a', paths: ['a.ts'], commitShas: ['c'.repeat(40)], ...more })

it('旧台账缺字段按默认值兜底，不丢已有内容', () => {
  const state = UpstreamStateSchema.parse({
    version: 1,
    plugins: { demo: migratePluginState({ cursorSha: 'a'.repeat(40), status: 'current' }) },
    runs: [{ id: 'r1', pluginId: 'demo', status: 'failed', error: 'network' }],
    items: [{ id: 'i1', pluginId: 'demo', title: 'feat: something' }],
  })
  const own = state.plugins.demo?.sources.default
  expect(own?.cursorSha).toBe('a'.repeat(40))
  expect(own?.status).toBe('current')
  expect(own?.headSha).toBe('')
  expect(own?.lastScanAt).toBe('')
  expect(state.runs[0]?.scannedCommits).toBe(0)
  expect(state.runs[0]?.error).toBe('network')
  expect(state.runs[0]?.trigger).toBe('manual')
  expect(state.items[0]?.status).toBe('open')
  expect(state.items[0]?.sourceId).toBe('default')
  expect(state.items[0]?.taskId).toBe('')
})

it('旧注册表单值上游折算成一条 default 上游', () => {
  const migrated = migrateEntry({ id: 'demo', name: 'Demo', localPath: 'plugins/demo',
    upstreamUrl: 'https://github.com/a/b', upstreamBranch: 'dev', upstreamSubdir: 'pkg', baselineSha: 'b'.repeat(40),
    protectedPaths: ['package.json'], enabled: true, note: '' })
  const entry = RegistrySchema.parse({ version: 1, plugins: [migrated] }).plugins[0]!
  expect(entry.upstreams).toHaveLength(1)
  expect(entry.upstreams[0]).toMatchObject({ id: 'default', url: 'https://github.com/a/b', branch: 'dev',
    subdir: 'pkg', baselineSha: 'b'.repeat(40) })
  // 已经是一对多形状的记录原样保留。
  const already = { id: 'demo', name: 'Demo', localPath: 'plugins/demo', upstreams: [source('x')] }
  expect(migrateEntry(already)).toBe(already)
})

it('空台账与未知上游都返回未配置状态', async () => {
  const { store } = await harness()
  const state = await store.state()
  expect(state.plugins).toEqual({})
  expect(UpstreamStore.sourceState(state, 'missing', 'default').status).toBe('unconfigured')
})

it('首次打开从随包 seed 初始化注册表，保存后可回读', async () => {
  const { store } = await harness()
  const registry = await store.registry()
  expect(registry.plugins.length).toBeGreaterThan(0)
  const lens = registry.plugins.find(item => item.id === 'dsh-lens')
  expect(lens?.upstreams.map(source => source.id)).toEqual(['context', 'cost-meter'])
  const superagent = registry.plugins.find(item => item.id === 'superagent')
  expect(superagent?.upstreams[0]?.url).toContain('multica')
  // 已删除的插件不会再出现在默认注册表里。
  expect(registry.plugins.some(item => item.id === 'dsh-old-result-clearer')).toBe(false)
  await store.saveRegistry({ ...registry, plugins: [{ ...registry.plugins[0]!, note: '改过' }, ...registry.plugins.slice(1)] })
  expect((await store.registry()).plugins[0]?.note).toBe('改过')
})

it('state.json 原子写：文件名不留 .tmp，内容可解析', async () => {
  const { dir, store } = await harness()
  const state = UpstreamStateSchema.parse({})
  UpstreamStore.setSourceState(state, 'demo', 'default', SourceStateSchema.parse({ cursorSha: 'b'.repeat(40) }))
  await store.saveState(state)
  const raw = JSON.parse(await readFile(join(dir, 'upstream', 'state.json'), 'utf8')) as
    { plugins: Record<string, { sources: Record<string, { cursorSha: string }> }> }
  expect(raw.plugins.demo?.sources.default?.cursorSha).toBe('b'.repeat(40))
})

it('旧形状的 state.json 在被读到时就折算成多上游，不需要手工迁移', async () => {
  const { dir, store } = await harness()
  await mkdir(join(dir, 'upstream'), { recursive: true })
  await writeFile(join(dir, 'upstream', 'state.json'), JSON.stringify({ version: 1,
    plugins: { demo: { cursorSha: 'd'.repeat(40), status: 'current', error: '', lastScanAt: 'x',
      headSha: '', activeRunId: '' } }, runs: [], items: [] }))
  const state = await store.state()
  expect(UpstreamStore.sourceState(state, 'demo', 'default').cursorSha).toBe('d'.repeat(40))
})

it('标记采纳只改 status 与 adoptedAt，不触碰其它台账字段', async () => {
  const { store, service } = await harness()
  await store.saveState({ version: 2, plugins: {}, runs: [], items: [itemOf('demo:c1')] })
  const before = await store.state()
  expect(await service.mark({ ids: ['demo:c1'], status: 'adopted' })).toEqual({ updated: 1 })
  const after = await store.state()
  expect(after.items[0]?.status).toBe('adopted')
  expect(after.items[0]?.adoptedAt).not.toBe('')
  expect(after.items[0]?.title).toBe(before.items[0]?.title)
  expect(after.items[0]?.paths).toEqual(before.items[0]?.paths)
  expect(after.runs).toEqual([])
})

it('换上游分支重置该上游游标，但保留历史条目与其它上游状态', async () => {
  const { store, service } = await harness()
  await store.saveRegistry(registryOf([source('one'), source('two', 'https://github.com/c/d')]))
  const state = UpstreamStateSchema.parse({})
  UpstreamStore.setSourceState(state, 'demo', 'one', SourceStateSchema.parse({ cursorSha: 'b'.repeat(40), status: 'current' }))
  UpstreamStore.setSourceState(state, 'demo', 'two', SourceStateSchema.parse({ cursorSha: 'e'.repeat(40), status: 'current' }))
  state.items = [itemOf('demo:c1', { sourceId: 'one' })]
  await store.saveState(state)
  const { plugin } = await service.updateConfig({ pluginId: 'demo',
    upstreams: [{ id: 'one', url: 'https://github.com/a/b', branch: 'dev', baselineSha: 'a'.repeat(40) },
      { id: 'two', url: 'https://github.com/c/d', branch: 'main', baselineSha: 'a'.repeat(40) }] })
  expect(plugin.sources.find(entry => entry.id === 'one')?.branch).toBe('dev')
  expect(plugin.sources.find(entry => entry.id === 'one')?.cursorSha).toBe('')
  expect(plugin.sources.find(entry => entry.id === 'two')?.cursorSha).toBe('e'.repeat(40))
  expect((await store.state()).items).toHaveLength(1)
})

it('删除一条上游只清掉它自己的状态', async () => {
  const { store, service } = await harness()
  await store.saveRegistry(registryOf([source('one'), source('two', 'https://github.com/c/d')]))
  const state = UpstreamStateSchema.parse({})
  UpstreamStore.setSourceState(state, 'demo', 'two', SourceStateSchema.parse({ cursorSha: 'e'.repeat(40) }))
  await store.saveState(state)
  await service.updateConfig({ pluginId: 'demo',
    upstreams: [{ id: 'one', url: 'https://github.com/a/b', branch: 'main', baselineSha: 'a'.repeat(40) }] })
  const after = await store.state()
  expect(after.plugins.demo?.sources.two).toBeUndefined()
})

it('无上游的插件也能改备注与启用状态', async () => {
  const { store, service } = await harness()
  await store.saveRegistry(registryOf([]))
  const { plugin } = await service.updateConfig({ pluginId: 'demo', note: '自研补注', enabled: false,
    protectedPaths: ['package.json'] })
  expect(plugin.note).toBe('自研补注')
  expect(plugin.enabled).toBe(false)
  expect(plugin.protectedPaths).toEqual(['package.json'])
  expect(plugin.status).toBe('unconfigured')
})

it('上游 id 重复被拒绝', async () => {
  const { store, service } = await harness()
  await store.saveRegistry(registryOf([]))
  await expect(service.updateConfig({ pluginId: 'demo',
    upstreams: [{ id: 'same', url: 'https://github.com/a/b' }, { id: 'same', url: 'https://github.com/c/d' }] }))
    .rejects.toMatchObject({ status: 400, code: 'duplicate_source' })
})

it('scan 并发对同一上游返回 409，不重复跑', async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const { store, service } = await harness(async () => { await gate; return '' })
  await store.saveRegistry(registryOf([source('default')]))
  const first = service.scan('demo')
  await Promise.resolve()
  await expect(service.scan('demo')).rejects.toMatchObject({ status: 409 })
  release()
  await expect(first).rejects.toBeDefined()
  expect((await store.state()).runs).toHaveLength(1)
})

it('未配置上游或禁用插件时扫描给出明确错误', async () => {
  const { store, service } = await harness()
  await store.saveRegistry(registryOf([], { enabled: false }))
  await expect(service.scan('demo')).rejects.toMatchObject({ status: 409, code: 'disabled' })
  // 上游存在但没填地址：明确说「没有可扫描的上游」，而不是含糊的失败。
  await store.saveRegistry(registryOf([source('default', '')]))
  await expect(service.scan('demo')).rejects.toMatchObject({ status: 400, code: 'no_scannable_source' })
})

it('进程重启后遗留的 scanning 状态在首次读取快照时复位为可重试', async () => {
  const { store, service } = await harness()
  await store.saveRegistry(registryOf([source('default')]))
  const state = UpstreamStateSchema.parse({})
  UpstreamStore.setSourceState(state, 'demo', 'default',
    SourceStateSchema.parse({ status: 'scanning', activeRunId: 'crashed-run' }))
  state.runs = [{ id: 'crashed-run', pluginId: 'demo', sourceId: 'default', mode: 'bootstrap', trigger: 'manual',
    status: 'running', baseSha: '', observedHeadSha: '', cursorSha: '', scannedCommits: 0, itemCount: 0,
    hasMore: false, error: '', startedAt: '2026-12-02T00:00:00Z', completedAt: '' }]
  await store.saveState(state)
  const snapshot = await service.snapshot()
  expect(snapshot.activeRunId).toBe('')
  const plugin = snapshot.plugins[0]!
  expect(plugin.status).toBe('error')
  expect(plugin.sources[0]?.activeRunId).toBe('')
  expect(plugin.sources[0]?.error).toContain('中断')
  expect((await store.state()).runs[0]?.status).toBe('interrupted')
})

it('吸收任务归档后回写为已采纳，任务被删则退回待定', async () => {
  const dir = await temp(), root = join(dir, 'repo')
  await mkdir(join(root, 'plugins', 'demo'), { recursive: true })
  const store = new UpstreamStore(join(dir, 'upstream'))
  // 任务 1 已归档，任务 2 已被删掉（查不到）。
  const service = new UpstreamService(store, { repoRoot: root, batchSize: () => 50, git: async () => '',
    createTask: async () => ({ id: 'task' }),
    taskBucket: id => id === 'task-1' ? 'archived' : id === 'task-2' ? 'active' : null })
  await store.saveState({ version: 2, plugins: {}, runs: [],
    items: [itemOf('demo:c1', { taskId: 'task-1' }), itemOf('demo:c2', { taskId: 'task-gone' }),
      itemOf('demo:c3', { taskId: 'task-2' })] })
  const result = await service.reconcile()
  expect(result).toEqual({ resolved: 1, reopened: 1 })
  const after = await store.state()
  expect(after.items.find(item => item.id === 'demo:c1')?.status).toBe('adopted')
  expect(after.items.find(item => item.id === 'demo:c1')?.resolvedAt).not.toBe('')
  expect(after.items.find(item => item.id === 'demo:c2')?.taskId).toBe('')
  expect(after.items.find(item => item.id === 'demo:c2')?.status).toBe('open')
  // 任务还在跑：既不算已采纳，也不退回待定。
  expect(after.items.find(item => item.id === 'demo:c3')?.taskId).toBe('task-2')
  expect(after.items.find(item => item.id === 'demo:c3')?.status).toBe('open')
})

it('插件聚合状态按 error > scanning > pending > current 取', () => {
  const make = (status: 'error' | 'scanning' | 'pending' | 'current' | 'unconfigured') =>
    ({ id: 'x', label: '', url: '', branch: 'main', subdir: '', baselineSha: '', protectedPaths: [],
      pluginId: 'demo', localDirectory: '/tmp', cursorSha: '', headSha: '', lastScanAt: '', status, error: '',
      activeRunId: '', pending: 0, adopted: 0, ignored: 0 })
  expect(aggregateStatus([make('current'), make('pending')])).toBe('pending')
  expect(aggregateStatus([make('pending'), make('scanning')])).toBe('scanning')
  expect(aggregateStatus([make('scanning'), make('error')])).toBe('error')
  expect(aggregateStatus([make('current'), make('unconfigured')])).toBe('current')
  expect(aggregateStatus([])).toBe('unconfigured')
})

it('吸收建任务后条目带上任务 id，任务归档后回写为已采纳', async () => {
  const dir = await temp(), root = join(dir, 'repo')
  await mkdir(join(root, 'plugins', 'demo'), { recursive: true })
  const store = new UpstreamStore(join(dir, 'upstream'))
  const created: { id: string; description: string }[] = []
  let bucket = 'active'
  const service = new UpstreamService(store, { repoRoot: root, batchSize: () => 50, git: async () => '',
    createTask: async input => { created.push({ id: 'task-9', description: input.description }); return { id: 'task-9' } },
    taskBucket: () => bucket })
  await store.saveState({ version: 2, plugins: {}, runs: [], items: [itemOf('demo:c1')] })
  const result = await service.absorb({ ids: ['demo:c1'], requestId: '69b6b1f0-0000-4000-8000-000000000000', copyOnly: false })
  expect(result.taskId).toBe('task-9')
  expect(result.dirty).toBe(false)
  expect(created[0]?.description).toContain('未经确认不要改代码')
  expect((await store.state()).items[0]?.taskId).toBe('task-9')
  // 任务还在跑：不回写。
  expect(await service.reconcile()).toEqual({ resolved: 0, reopened: 0 })
  bucket = 'archived'
  expect(await service.reconcile()).toEqual({ resolved: 1, reopened: 0 })
  expect((await store.state()).items[0]?.status).toBe('adopted')
})

it('定时扫描只扫启用且配好基线的上游，并按间隔节流', async () => {
  const dir = await temp(), root = join(dir, 'repo')
  await mkdir(join(root, 'plugins', 'demo'), { recursive: true })
  const store = new UpstreamStore(join(dir, 'upstream'))
  const scanned: string[] = []
  const service = new UpstreamService(store, { repoRoot: root, batchSize: () => 50,
    scanMinutes: () => 30, git: async () => '', createTask: async () => ({ id: 'task' }),
    taskBucket: () => null })
  const spy = vi.spyOn(service, 'scan').mockImplementation(async (pluginId: string, sourceId?: string) => {
    scanned.push(`${pluginId}/${sourceId ?? '*'}`)
    return []
  })
  await store.saveRegistry({ version: 2, plugins: [
    { id: 'demo', name: 'Demo', localPath: 'plugins/demo', protectedPaths: [], enabled: true, note: '',
      upstreams: [{ id: 'ready', label: '', url: 'https://github.com/a/b', branch: 'main', subdir: '',
        baselineSha: 'a'.repeat(40), protectedPaths: [] },
      { id: 'nobase', label: '', url: 'https://github.com/c/d', branch: 'main', subdir: '',
        baselineSha: '', protectedPaths: [] }] },
    { id: 'off', name: 'Off', localPath: 'plugins/demo', protectedPaths: [], enabled: false, note: '',
      upstreams: [{ id: 'ready', label: '', url: 'https://github.com/e/f', branch: 'main', subdir: '',
        baselineSha: 'a'.repeat(40), protectedPaths: [] }] },
  ] })
  // 直接调心跳：第一次到期即扫，第二次在间隔内被节流。
  await (service as unknown as { scheduledTick: () => Promise<void> }).scheduledTick()
  expect(scanned).toEqual(['demo/ready'])
  await (service as unknown as { scheduledTick: () => Promise<void> }).scheduledTick()
  expect(scanned).toEqual(['demo/ready'])
  spy.mockRestore()
  service.stopSchedule()
})
