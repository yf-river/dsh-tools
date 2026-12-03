/** 上游同步对外服务：只读快照、扫描批次、人工标记、草稿吸收任务。 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { isAbsolute } from 'node:path'
import { GitError, localDirectory, matchBaseline, scan, validateEntry, type GitRunner } from './scanner.ts'
import { UpstreamStore } from './store.ts'
import { ITEM_STATUSES, PluginStateSchema, RegistrySchema, UpstreamError,
  type ItemStatus, type ItemsView, type PluginView, type Registry, type RunsView,
  type UpstreamItem, type UpstreamRun, type UpstreamSnapshot, type UpstreamState } from './model.ts'

const now = (): string => new Date().toISOString()
const sha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})?$/)
const ConfigPatch = z.object({
  pluginId: z.string().min(1),
  name: z.string().min(1).max(200).optional(),
  upstreamUrl: z.string().max(1000).optional(),
  upstreamBranch: z.string().min(1).max(200).optional(),
  upstreamSubdir: z.string().max(500).optional(),
  baselineSha: sha.optional(),
  protectedPaths: z.array(z.string().min(1).max(300)).max(100).optional(),
  enabled: z.boolean().optional(),
  note: z.string().max(2000).optional(),
}).strict()
const MarkBody = z.object({ ids: z.array(z.string().min(1)).min(1).max(100), status: z.enum(ITEM_STATUSES) })
const AbsorbBody = z.object({ ids: z.array(z.string().min(1)).min(1).max(50), requestId: z.uuid(),
  copyOnly: z.boolean().default(false) })
const ItemsQuery = z.object({
  pluginId: z.string().optional(), status: z.enum([...ITEM_STATUSES, 'all']).catch('all'),
  q: z.string().max(200).catch(''), limit: z.coerce.number().int().positive().max(200).catch(100),
  offset: z.coerce.number().int().nonnegative().catch(0),
})
const RunsQuery = z.object({ pluginId: z.string().optional(), limit: z.coerce.number().int().positive().max(200).catch(30),
  offset: z.coerce.number().int().nonnegative().catch(0) })

/** 页面与 Host 路由共用的接口；所有方法只读台账或写台账，不改插件代码。 */
export interface UpstreamApi {
  snapshot(): Promise<UpstreamSnapshot>
  items(query: Record<string, string>): Promise<ItemsView>
  runs(query: Record<string, string>): Promise<RunsView>
  scan(pluginId: string): Promise<UpstreamRun>
  mark(body: unknown): Promise<{ updated: number }>
  updateConfig(body: unknown): Promise<{ plugin: PluginView }>
  matchBaseline(pluginId: string): Promise<{ baselineSha: string; score: number; scanned: number }>
  absorb(body: unknown): Promise<{ taskId?: string; prompt: string; dirty: boolean; warning: string }>
  exportRegistry(): Promise<Registry>
  importRegistry(body: unknown): Promise<{ plugins: number }>
}

export interface UpstreamOptions {
  repoRoot: string
  /** 每次扫描读取当前值；配置是 volatile，改了不用重启。 */
  batchSize: () => number
  git: GitRunner
  createTask: (input: { requestId: string; title: string; description: string; directory: string }) => Promise<{ id: string }>
}

/** 对外服务：快照、扫描批次、人工标记、草稿吸收任务，全部落在台账上。 */
export class UpstreamService implements UpstreamApi {
  private readonly busy = new Set<string>()
  constructor(private readonly store: UpstreamStore, private readonly options: UpstreamOptions) {}

  private entry(registry: Registry, id: string) {
    const entry = registry.plugins.find(item => item.id === id)
    if (!entry) throw new UpstreamError(`注册表里没有插件 ${id}`, 404, 'unknown_plugin')
    return entry
  }
  private stateOf(state: UpstreamState, id: string) { return UpstreamStore.pluginState(state, id) }
  private async pair(): Promise<{ registry: Registry; state: UpstreamState }> {
    return { registry: await this.store.registry(), state: await this.store.state() }
  }
  private view(entry: Registry['plugins'][number], state: UpstreamState): PluginView {
    const own = this.stateOf(state, entry.id)
    const items = state.items.filter(item => item.pluginId === entry.id)
    const directory = localDirectory(entry, this.options.repoRoot)
    return { ...entry, localDirectory: directory, cursorSha: own.cursorSha, headSha: own.headSha,
      lastScanAt: own.lastScanAt, status: entry.upstreamUrl === '' || entry.baselineSha === '' ? 'unconfigured' : own.status,
      error: own.error, activeRunId: own.activeRunId,
      pending: items.filter(item => item.status === 'open').length,
      adopted: items.filter(item => item.status === 'adopted').length,
      ignored: items.filter(item => item.status === 'ignored').length }
  }

  async snapshot(): Promise<UpstreamSnapshot> {
    const { registry, state } = await this.pair()
    const plugins = registry.plugins.map(entry => this.view(entry, state))
    const activeRunId = plugins.find(plugin => plugin.activeRunId !== '')?.activeRunId ?? ''
    const lastRun = [...state.runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null
    return { plugins, activeRunId, lastRun, repoRoot: this.options.repoRoot, batchSize: this.options.batchSize() }
  }

  async items(query: Record<string, string>): Promise<ItemsView> {
    const { pluginId, status, q, limit, offset } = ItemsQuery.parse(query)
    const { state } = await this.pair()
    const needle = q.trim().toLowerCase()
    const filtered = state.items.filter(item => (pluginId === undefined || pluginId === '' || item.pluginId === pluginId)
      && (status === 'all' || item.status === status)
      && (needle === '' || `${item.title} ${item.summary} ${item.paths.join(' ')}`.toLowerCase().includes(needle)))
    return { items: filtered.slice(offset, offset + limit), total: filtered.length }
  }

  async runs(query: Record<string, string>): Promise<RunsView> {
    const { pluginId, limit, offset } = RunsQuery.parse(query)
    const { state } = await this.pair()
    const filtered = state.runs.filter(run => pluginId === undefined || pluginId === '' || run.pluginId === pluginId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    return { runs: filtered.slice(offset, offset + limit), total: filtered.length }
  }

  /** 单插件单飞：同一插件的并发扫描返回 409，不排队、不重复写台账。 */
  async scan(pluginId: string): Promise<UpstreamRun> {
    if (this.busy.has(pluginId)) throw new UpstreamError('该插件正在同步中', 409, 'busy')
    this.busy.add(pluginId)
    try { return await this.store.exclusive(() => this.runScan(pluginId)) }
    finally { this.busy.delete(pluginId) }
  }
  private async runScan(pluginId: string): Promise<UpstreamRun> {
    const { registry, state } = await this.pair()
    const entry = this.entry(registry, pluginId)
    const before = this.stateOf(state, pluginId)
    const runId = randomUUID(), startedAt = now()
    state.plugins[pluginId] = { ...before, status: 'scanning', activeRunId: runId, error: '' }
    await this.store.saveState(state)
    const result = async () => scan(entry, before.cursorSha, {
      run: this.options.git, mirrorDir: this.store.mirrorDir(pluginId),
      repoRoot: this.options.repoRoot, batchSize: this.options.batchSize(),
    })
    let outcome: Awaited<ReturnType<typeof result>>
    try { outcome = await result() }
    catch (error) {
      const message = error instanceof GitError ? `git ${error.command} 失败：${error.detail}`
        : error instanceof UpstreamError ? error.message : String(error)
      const failed: UpstreamRun = { id: runId, pluginId, mode: before.cursorSha === '' ? 'bootstrap' : 'incremental',
        trigger: 'manual', status: 'failed', baseSha: entry.baselineSha, observedHeadSha: '', cursorSha: before.cursorSha,
        scannedCommits: 0, itemCount: 0, hasMore: false, error: message, startedAt, completedAt: now() }
      const current = await this.store.state()
      const own = this.stateOf(current, pluginId)
      current.plugins[pluginId] = { ...own, status: 'error', activeRunId: '', error: message, lastScanAt: now() }
      current.runs.push(failed)
      await this.store.saveState(current)
      throw error instanceof UpstreamError ? error : new UpstreamError(message, 400, 'git_failed')
    }
    const current = await this.store.state()
    const known = new Set(current.items.map(item => item.id))
    const fresh = outcome.items.filter(item => !known.has(item.id))
    current.items.push(...fresh)
    const pending = current.items.filter(item => item.pluginId === pluginId && item.status === 'open').length
    const run: UpstreamRun = { id: runId, pluginId, mode: outcome.mode, trigger: 'manual', status: 'completed',
      baseSha: outcome.baseSha, observedHeadSha: outcome.observedHeadSha, cursorSha: outcome.cursorSha,
      scannedCommits: outcome.scannedCommits, itemCount: fresh.length, hasMore: outcome.hasMore, error: '', startedAt, completedAt: now() }
    current.runs.push(run)
    const own = this.stateOf(current, pluginId)
    current.plugins[pluginId] = { ...own, cursorSha: outcome.cursorSha, headSha: outcome.observedHeadSha,
      lastScanAt: now(), status: outcome.hasMore || pending > 0 ? 'pending' : 'current', activeRunId: '', error: '' }
    await this.store.saveState(current)
    return run
  }

  /** 采纳/忽略只是台账标记，不触碰任何插件文件。 */
  async mark(body: unknown): Promise<{ updated: number }> {
    const { ids, status } = MarkBody.parse(body)
    return this.store.exclusive(async () => {
      const state = await this.store.state()
      const wanted = new Set(ids)
      let updated = 0
      state.items = state.items.map(item => {
        if (!wanted.has(item.id)) return item
        updated += 1
        return { ...item, status, adoptedAt: status === 'adopted' ? now() : '' }
      })
      await this.store.saveState(state)
      return { updated }
    })
  }

  async updateConfig(body: unknown): Promise<{ plugin: PluginView }> {
    const patch = ConfigPatch.parse(body)
    return this.store.exclusive(async () => {
      const registry = await this.store.registry(), state = await this.store.state()
      const index = registry.plugins.findIndex(item => item.id === patch.pluginId)
      if (index < 0) throw new UpstreamError(`注册表里没有插件 ${patch.pluginId}`, 404, 'unknown_plugin')
      const previous = registry.plugins[index]!
      const { pluginId: _pluginId, ...changes } = patch
      void _pluginId
      const next = { ...previous, ...changes }
      // 换仓库/分支/子目录/基线会让旧游标失效，重置该插件的进度但保留历史条目。
      const scopeChanged = ['upstreamUrl', 'upstreamBranch', 'upstreamSubdir', 'baselineSha'].some(key => key in changes)
      if (scopeChanged) state.plugins[next.id] = PluginStateSchema.parse({})
      validateEntry(next, this.options.repoRoot, false)
      registry.plugins[index] = next
      await this.store.saveRegistry(registry)
      if (scopeChanged) await this.store.saveState(state)
      return { plugin: this.view(next, await this.store.state()) }
    })
  }

  async matchBaseline(pluginId: string): Promise<{ baselineSha: string; score: number; scanned: number }> {
    return this.store.exclusive(async () => {
      const registry = await this.store.registry(), state = await this.store.state()
      const index = registry.plugins.findIndex(item => item.id === pluginId)
      if (index < 0) throw new UpstreamError(`注册表里没有插件 ${pluginId}`, 404, 'unknown_plugin')
      const entry = registry.plugins[index]!
      const result = await matchBaseline(entry, { run: this.options.git, mirrorDir: this.store.mirrorDir(pluginId),
        repoRoot: this.options.repoRoot })
      registry.plugins[index] = { ...entry, baselineSha: result.baselineSha }
      state.plugins[pluginId] = PluginStateSchema.parse({})
      await this.store.saveRegistry(registry)
      await this.store.saveState(state)
      return result
    })
  }

  /** 生成吸收提示词；工作树干净时顺手建一个草稿任务，不派活、不提交。 */
  async absorb(body: unknown): Promise<{ taskId?: string; prompt: string; dirty: boolean; warning: string }> {
    const { ids, requestId, copyOnly } = AbsorbBody.parse(body)
    const { registry, state } = await this.pair()
    const selected = state.items.filter(item => ids.includes(item.id))
    if (selected.length === 0) throw new UpstreamError('所选条目不存在', 404, 'unknown_item')
    const byPlugin = new Map<string, UpstreamItem[]>()
    for (const item of selected) byPlugin.set(item.pluginId, [...(byPlugin.get(item.pluginId) ?? []), item])
    const sections = [...byPlugin.entries()].map(([id, items]) => {
      const entry = registry.plugins.find(item => item.id === id)
      const head = entry ? `${entry.upstreamUrl} @ ${entry.upstreamBranch}${entry.upstreamSubdir ? ` (${entry.upstreamSubdir})` : ''}` : id
      const lines = items.map(item => `- ${item.commitShas.join(', ')} ${item.title}\n  路径：${item.paths.join(', ') || '（无）'}`
        + `\n  判定：${item.verdict === 'protected' ? '含定制文件，需人工' : item.reason}`)
      return [`插件：${entry?.localPath ?? id}`, `上游：${head}`, ...lines].join('\n')
    })
    const prompt = [
      '上游同步吸收任务（草稿）。先给方案与 diff 预览，未经确认不要改代码、不要提交、不要 push。',
      `仓库根目录：${this.options.repoRoot}`,
      '必须保留的定制：package.json 中的 @yf-river/* 包名与 dsh.compatibility、cordis.patch.yml、README/安装文档、以及本仓的单仓路径；只处理下面列出的路径。',
      '', ...sections,
    ].join('\n')
    let dirty = false, warning = ''
    try {
      const status = await this.options.git(['-C', this.options.repoRoot, 'status', '--porcelain'])
      dirty = status.trim() !== ''
      if (dirty) warning = '仓库有未提交改动，未创建草稿任务；请复制提示词并手动建任务。'
    } catch (error) {
      dirty = true
      warning = `无法确认工作树状态（${error instanceof Error ? error.message : String(error)}），未创建草稿任务。`
    }
    if (dirty || copyOnly) return { prompt, dirty, warning }
    const first = selected[0]!
    const task = await this.options.createTask({ requestId, title: `吸收上游改动：${first.pluginId} 等 ${selected.length} 条`,
      description: prompt.slice(0, 100_000), directory: this.options.repoRoot })
    return { taskId: task.id, prompt, dirty: false, warning: '' }
  }

  async exportRegistry(): Promise<Registry> { return this.store.registry() }
  async importRegistry(body: unknown): Promise<{ plugins: number }> {
    const registry = RegistrySchema.parse(body)
    for (const entry of registry.plugins) {
      if (isAbsolute(entry.localPath) || entry.localPath.split('/').includes('..'))
        throw new UpstreamError(`本地插件目录不合法：${entry.localPath}`, 400, 'invalid_local_path')
    }
    await this.store.exclusive(() => this.store.saveRegistry(registry))
    return { plugins: registry.plugins.length }
  }
}
