/** 上游同步对外服务：只读快照、扫描批次、人工标记、草稿吸收任务与归档回写。 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { isAbsolute } from 'node:path'
import { GitError, localDirectory, matchBaseline, scan, validateEntry, validateSource, type GitRunner } from './scanner.ts'
import { UpstreamStore } from './store.ts'
import { ITEM_STATUSES, RegistrySchema, SourceStateSchema, UpstreamError, aggregateStatus,
  type ItemStatus, type ItemsView, type PluginView, type Registry, type RunsView, type SourceView,
  type UpstreamItem, type UpstreamRun, type UpstreamSnapshot, type UpstreamSource, type UpstreamState } from './model.ts'

const now = (): string => new Date().toISOString()
const sha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})?$/)
const identifier = z.string().regex(/^[a-z0-9][a-z0-9._-]*$/)
const SourceInput = z.object({
  id: identifier.optional(),
  label: z.string().max(200).optional(),
  url: z.string().max(1000).optional(),
  branch: z.string().min(1).max(200).optional(),
  subdir: z.string().max(500).optional(),
  baselineSha: sha.optional(),
  protectedPaths: z.array(z.string().min(1).max(300)).max(100).optional(),
}).strict()
const ConfigPatch = z.object({
  pluginId: z.string().min(1),
  name: z.string().min(1).max(200).optional(),
  protectedPaths: z.array(z.string().min(1).max(300)).max(100).optional(),
  enabled: z.boolean().optional(),
  note: z.string().max(2000).optional(),
  /** 整份替换该插件的上游列表；不传则不动。 */
  upstreams: z.array(SourceInput).max(10).optional(),
}).strict()
const MarkBody = z.object({ ids: z.array(z.string().min(1)).min(1).max(100), status: z.enum(ITEM_STATUSES) })
const AbsorbBody = z.object({ ids: z.array(z.string().min(1)).min(1).max(50), requestId: z.uuid(),
  copyOnly: z.boolean().default(false) })
const ItemsQuery = z.object({
  pluginId: z.string().optional(), sourceId: z.string().optional(),
  status: z.enum([...ITEM_STATUSES, 'all']).catch('all'),
  q: z.string().max(200).catch(''), limit: z.coerce.number().int().positive().max(200).catch(100),
  offset: z.coerce.number().int().nonnegative().catch(0),
})
const RunsQuery = z.object({ pluginId: z.string().optional(), sourceId: z.string().optional(),
  limit: z.coerce.number().int().positive().max(200).catch(30), offset: z.coerce.number().int().nonnegative().catch(0) })

/** 页面与 Host 路由共用的接口；所有方法只读台账或写台账，不改插件代码。 */
export interface UpstreamApi {
  snapshot(): Promise<UpstreamSnapshot>
  items(query: Record<string, string>): Promise<ItemsView>
  runs(query: Record<string, string>): Promise<RunsView>
  /** 扫一个插件的全部已配置上游，或只扫其中一个。 */
  scan(pluginId: string, sourceId?: string, trigger?: 'manual' | 'schedule'): Promise<UpstreamRun[]>
  mark(body: unknown): Promise<{ updated: number }>
  updateConfig(body: unknown): Promise<{ plugin: PluginView }>
  matchBaseline(pluginId: string, sourceId?: string): Promise<{ baselineSha: string; score: number; scanned: number; atHead: boolean }>
  absorb(body: unknown): Promise<{ taskId?: string; prompt: string; dirty: boolean; warning: string }>
  exportRegistry(): Promise<Registry>
  importRegistry(body: unknown): Promise<{ plugins: number }>
  /** 对已建吸收任务的条目回写：任务归档即视为已采纳，否则保持待定。 */
  reconcile(): Promise<{ resolved: number; reopened: number }>
}

export interface UpstreamOptions {
  repoRoot: string
  /** 每次扫描读取当前值；配置是 volatile，改了不用重启。 */
  batchSize: () => number
  /** 自动扫描间隔（分钟），0 表示关闭。同样每次读取。 */
  scanMinutes?: () => number
  /** 查任务所在的桶；任务不存在时返回 null。用于把吸收任务的结果回写到条目。 */
  taskBucket?: (taskId: string) => string | null
  git: GitRunner
  createTask: (input: { requestId: string; title: string; description: string; directory: string }) => Promise<{ id: string }>
}

/** 对外服务：快照、扫描批次、人工标记、草稿吸收任务，全部落在台账上。 */
export class UpstreamService implements UpstreamApi {
  private readonly busy = new Set<string>()
  private timer?: ReturnType<typeof setInterval>
  /** 最近一次自动扫描的起点，用于在 snapshots 里算出下一次触发时刻。 */
  private lastScheduledAt = ''
  constructor(private readonly store: UpstreamStore, private readonly options: UpstreamOptions) {}

  private entry(registry: Registry, id: string) {
    const entry = registry.plugins.find(item => item.id === id)
    if (!entry) throw new UpstreamError(`注册表里没有插件 ${id}`, 404, 'unknown_plugin')
    return entry
  }
  private source(entry: Registry['plugins'][number], sourceId: string): UpstreamSource {
    const found = entry.upstreams.find(item => item.id === sourceId)
    if (!found) throw new UpstreamError(`插件 ${entry.id} 没有上游 ${sourceId}`, 404, 'unknown_source')
    return found
  }
  private async pair(): Promise<{ registry: Registry; state: UpstreamState }> {
    return { registry: await this.store.registry(), state: await this.store.state() }
  }
  private sourceView(entry: Registry['plugins'][number], source: UpstreamSource, state: UpstreamState, directory: string): SourceView {
    const own = UpstreamStore.sourceState(state, entry.id, source.id)
    const items = state.items.filter(item => item.pluginId === entry.id && item.sourceId === source.id)
    return { ...source, pluginId: entry.id, localDirectory: directory, cursorSha: own.cursorSha, headSha: own.headSha,
      lastScanAt: own.lastScanAt, status: source.url === '' || source.baselineSha === '' ? 'unconfigured' : own.status,
      error: own.error, activeRunId: own.activeRunId,
      pending: items.filter(item => item.status === 'open').length,
      adopted: items.filter(item => item.status === 'adopted').length,
      ignored: items.filter(item => item.status === 'ignored').length }
  }
  private view(entry: Registry['plugins'][number], state: UpstreamState): PluginView {
    const directory = localDirectory(entry, this.options.repoRoot)
    const sources = entry.upstreams.map(source => this.sourceView(entry, source, state, directory))
    const items = state.items.filter(item => item.pluginId === entry.id)
    return { id: entry.id, name: entry.name, localPath: entry.localPath, localDirectory: directory,
      protectedPaths: entry.protectedPaths, enabled: entry.enabled, note: entry.note,
      status: aggregateStatus(sources),
      pending: items.filter(item => item.status === 'open').length,
      adopted: items.filter(item => item.status === 'adopted').length,
      ignored: items.filter(item => item.status === 'ignored').length,
      sources }
  }

  async snapshot(): Promise<UpstreamSnapshot> {
    // 进程崩溃会留下 status=scanning / activeRunId 的台账；不清理的话页面永远显示「同步中」，
    // 而 busy 集合在重启后是空的，扫描其实早就可用了。只复位本进程没在跑的那些。
    // 用只读预检避开写锁：快照每 5–30 秒轮询一次，扫描持锁可达数分钟，
    // 每次都排队会把这页的刷新全部卡在扫描后面。
    const head = await this.store.state()
    if (this.stale(head).length > 0) await this.store.exclusive(() => this.clearStaleRuns())
    const { registry, state } = await this.pair()
    const plugins = registry.plugins.map(entry => this.view(entry, state))
    const activeRunId = plugins.flatMap(plugin => plugin.sources).find(source => source.activeRunId !== '')?.activeRunId ?? ''
    const lastRun = [...state.runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null
    return { plugins, activeRunId, lastRun, repoRoot: this.options.repoRoot, batchSize: this.options.batchSize(),
      schedule: this.schedule() }
  }
  /**
   * 当前的自动扫描计划。
   * @returns 是否启用、间隔分钟数，以及下一次触发的 ISO 时刻（未启用时为空串）。
   */
  private schedule(): UpstreamSnapshot['schedule'] {
    const minutes = this.options.scanMinutes?.() ?? 0
    if (minutes <= 0) return { enabled: false, intervalMinutes: 0, nextAt: '' }
    const anchor = this.lastScheduledAt === '' ? Date.now() : new Date(this.lastScheduledAt).getTime() + minutes * 60_000
    return { enabled: true, intervalMinutes: minutes, nextAt: new Date(Math.max(anchor, Date.now())).toISOString() }
  }

  /**
   * 启动按间隔的自动扫描。间隔取自配置，每次触发时读取，因此改配置不用重启。
   * 每轮只扫到期的「启用且配好基线」的上游，单个失败不影响其它上游，也不阻塞下一轮。
   * @param signal - 插件停止时中止在途轮次。
   * @returns 停止函数；重复调用无副作用。
   */
  startSchedule(signal?: AbortSignal): () => void {
    if (this.timer !== undefined) return () => this.stopSchedule()
    // 一分钟粒度的心跳：间隔配置可以随时改成任意分钟数，不必重建定时器。
    this.timer = setInterval(() => { void this.scheduledTick() }, 60_000)
    this.timer.unref?.()
    if (signal !== undefined) signal.addEventListener('abort', () => { this.stopSchedule() }, { once: true })
    return () => { this.stopSchedule() }
  }
  /** 停止自动扫描；已开始的轮次跑完当前上游就结束。 */
  stopSchedule(): void {
    if (this.timer !== undefined) { clearInterval(this.timer); this.timer = undefined }
  }
  private lastTickAt = 0
  /** 心跳里的到期判断：上一轮结束后满间隔时长才再扫一次。 */
  private async scheduledTick(): Promise<void> {
    const minutes = this.options.scanMinutes?.() ?? 0
    if (minutes <= 0) return
    if (this.lastTickAt !== 0 && Date.now() - this.lastTickAt < minutes * 60_000) return
    this.lastTickAt = Date.now()
    this.lastScheduledAt = new Date(this.lastTickAt).toISOString()
    const registry = await this.store.registry()
    for (const entry of registry.plugins) {
      if (!entry.enabled) continue
      for (const source of entry.upstreams) {
        if (source.url === '' || source.baselineSha === '') continue
        try { await this.scan(entry.id, source.id, 'schedule') }
        catch (error) { void error /* 单个上游失败记在台账里，下一轮继续 */ }
      }
    }
  }

  async items(query: Record<string, string>): Promise<ItemsView> {
    const { pluginId, sourceId, status, q, limit, offset } = ItemsQuery.parse(query)
    const { state } = await this.pair()
    const needle = q.trim().toLowerCase()
    const filtered = state.items.filter(item => (pluginId === undefined || pluginId === '' || item.pluginId === pluginId)
      && (sourceId === undefined || sourceId === '' || item.sourceId === sourceId)
      && (status === 'all' || item.status === status)
      && (needle === '' || `${item.title} ${item.summary} ${item.paths.join(' ')}`.toLowerCase().includes(needle)))
      .sort((a, b) => b.lastCommitAt.localeCompare(a.lastCommitAt))
    const window = filtered.slice(offset, offset + limit)
    // 分组按路径首段：一次改动横跨多个目录时也能看清落在哪一块。
    const counts = new Map<string, number>()
    for (const item of filtered) {
      const key = item.paths[0]?.split('/')[0] ?? '—'
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const groups = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)
      .map(([key, count]) => ({ key, count }))
    return { items: window, total: filtered.length, groups, limit }
  }

  async runs(query: Record<string, string>): Promise<RunsView> {
    const { pluginId, sourceId, limit, offset } = RunsQuery.parse(query)
    const { state } = await this.pair()
    const filtered = state.runs.filter(run => (pluginId === undefined || pluginId === '' || run.pluginId === pluginId)
      && (sourceId === undefined || sourceId === '' || run.sourceId === sourceId))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    return { runs: filtered.slice(offset, offset + limit), total: filtered.length }
  }

  /** 单上游单飞：同一上游的并发扫描返回 409，不排队、不重复写台账。 */
  async scan(pluginId: string, sourceId?: string, trigger: 'manual' | 'schedule' = 'manual'): Promise<UpstreamRun[]> {
    const registry = await this.store.registry()
    const entry = this.entry(registry, pluginId)
    if (!entry.enabled) throw new UpstreamError(`插件 ${pluginId} 的同步已停用`, 409, 'disabled')
    const targets = entry.upstreams.filter(source => source.url !== '' && source.baselineSha !== ''
      && (sourceId === undefined || sourceId === '' || source.id === sourceId))
    if (sourceId !== undefined && sourceId !== '' && targets.length === 0) this.source(entry, sourceId)
    if (targets.length === 0) throw new UpstreamError('没有可扫描的上游：请先配置仓库并设置基线', 400, 'no_scannable_source')
    const runs: UpstreamRun[] = []
    for (const source of targets) {
      const key = `${pluginId}:${source.id}`
      if (this.busy.has(key)) throw new UpstreamError(`「${pluginId}/${source.id}」正在同步中`, 409, 'busy')
      this.busy.add(key)
      try { runs.push(await this.store.exclusive(() => this.runScan(entry, source, trigger))) }
      finally { this.busy.delete(key) }
    }
    return runs
  }
  private async runScan(entry: Registry['plugins'][number], source: UpstreamSource, trigger: 'manual' | 'schedule'): Promise<UpstreamRun> {
    const state = await this.store.state()
    const before = UpstreamStore.sourceState(state, entry.id, source.id)
    const runId = randomUUID(), startedAt = now()
    UpstreamStore.setSourceState(state, entry.id, source.id,
      { ...before, status: 'scanning', activeRunId: runId, error: '' })
    await this.store.saveState(state)
    let outcome: Awaited<ReturnType<typeof scan>>
    try {
      outcome = await scan(entry, source, before.cursorSha, {
        run: this.options.git, mirrorDir: this.store.mirrorDir(entry.id, source.id),
        repoRoot: this.options.repoRoot, batchSize: this.options.batchSize(),
      })
    } catch (error) {
      const message = error instanceof GitError ? `git ${error.command} 失败：${error.detail}`
        : error instanceof UpstreamError ? error.message : String(error)
      const failed: UpstreamRun = { id: runId, pluginId: entry.id, sourceId: source.id,
        mode: before.cursorSha === '' ? 'bootstrap' : 'incremental',
        trigger, status: 'failed', baseSha: source.baselineSha, observedHeadSha: '', cursorSha: before.cursorSha,
        scannedCommits: 0, itemCount: 0, hasMore: false, error: message, startedAt, completedAt: now() }
      const current = await this.store.state()
      UpstreamStore.setSourceState(current, entry.id, source.id,
        { ...UpstreamStore.sourceState(current, entry.id, source.id), status: 'error', activeRunId: '', error: message, lastScanAt: now() })
      current.runs.push(failed)
      await this.store.saveState(current)
      throw error instanceof UpstreamError ? error : new UpstreamError(message, 400, 'git_failed')
    }
    const current = await this.store.state()
    const known = new Set(current.items.map(item => item.id))
    const fresh = outcome.items.filter(item => !known.has(item.id))
    current.items.push(...fresh)
    const pending = current.items.filter(item => item.pluginId === entry.id && item.sourceId === source.id && item.status === 'open').length
    const run: UpstreamRun = { id: runId, pluginId: entry.id, sourceId: source.id, mode: outcome.mode, trigger,
      status: 'completed', baseSha: outcome.baseSha, observedHeadSha: outcome.observedHeadSha, cursorSha: outcome.cursorSha,
      scannedCommits: outcome.scannedCommits, itemCount: fresh.length, hasMore: outcome.hasMore, error: '',
      startedAt, completedAt: now() }
    current.runs.push(run)
    UpstreamStore.setSourceState(current, entry.id, source.id,
      { ...UpstreamStore.sourceState(current, entry.id, source.id), cursorSha: outcome.cursorSha,
        headSha: outcome.observedHeadSha, lastScanAt: now(),
        status: outcome.hasMore || pending > 0 ? 'pending' : 'current', activeRunId: '', error: '' })
    await this.store.saveState(current)
    return run
  }

  /**
   * 进程重启后遗留的 scanning 上游：台账上写着在扫，本进程的 busy 里却没有。
   * @param state - 当前台账。
   * @returns 需要复位的 `[插件 id, 上游 id]` 列表。
   */
  private stale(state: UpstreamState): [string, string][] {
    return Object.entries(state.plugins).flatMap(([pluginId, plugin]) =>
      Object.entries(plugin.sources)
        .filter(([sourceId, own]) => own.status === 'scanning' && !this.busy.has(`${pluginId}:${sourceId}`))
        .map(([sourceId]) => [pluginId, sourceId] as [string, string]))
  }
  /**
   * 复位上一次进程遗留的 scanning 状态：把它的批次记为 interrupted，上游回到 error 并说明原因。
   * 只用内存里的 busy 判断，所以本进程正在跑的扫描不会被误伤。
   * @returns 复位的上游个数。
   */
  private async clearStaleRuns(): Promise<number> {
    const state = await this.store.state()
    const stale = this.stale(state)
    if (stale.length === 0) return 0
    for (const [pluginId, sourceId] of stale) {
      const own = UpstreamStore.sourceState(state, pluginId, sourceId)
      const detail = '上次扫描被进程重启中断，可重新扫描'
      UpstreamStore.setSourceState(state, pluginId, sourceId, { ...own, status: 'error', activeRunId: '', error: detail })
      state.runs = state.runs.map(run => run.id === own.activeRunId && run.status === 'running'
        ? { ...run, status: 'interrupted', error: detail, completedAt: now() } : run)
    }
    await this.store.saveState(state)
    return stale.length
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
      const { pluginId: _pluginId, upstreams, ...changes } = patch
      void _pluginId
      // 无上游的插件也要能改名称、备注、保护路径和启用状态，所以插件级校验先跑，
      // 上游字段只在真有一条上游时才校验。
      const next = { ...previous, ...changes,
        upstreams: upstreams === undefined ? previous.upstreams : upstreams.map((source, order) => ({
          id: source.id ?? `s${order + 1}`, label: source.label ?? '', url: source.url ?? '',
          branch: source.branch ?? 'main', subdir: source.subdir ?? '', baselineSha: source.baselineSha ?? '',
          protectedPaths: source.protectedPaths ?? [],
        })) }
      validateEntry(next, this.options.repoRoot)
      const changed = new Set<string>()
      for (const source of next.upstreams) {
        validateSource(source, next.id, false)
        if (source.url !== '') changed.add(source.id)
      }
      const ids = new Set(next.upstreams.map(source => source.id))
      if (ids.size !== next.upstreams.length) throw new UpstreamError('同一个插件里的上游 id 不能重复', 400, 'duplicate_source')
      // 换仓库/分支/子目录/基线会让旧游标失效，重置该上游的进度但保留历史条目。
      for (const source of next.upstreams) {
        const before = previous.upstreams.find(item => item.id === source.id)
        if (before === undefined || before.url !== source.url || before.branch !== source.branch
          || before.subdir !== source.subdir || before.baselineSha !== source.baselineSha)
          UpstreamStore.setSourceState(state, next.id, source.id, SourceStateSchema.parse({}))
      }
      for (const source of previous.upstreams) {
        if (!ids.has(source.id)) delete state.plugins[next.id]?.sources[source.id]
      }
      registry.plugins[index] = next
      await this.store.saveRegistry(registry)
      await this.store.saveState(state)
      return { plugin: this.view(next, await this.store.state()) }
    })
  }

  async matchBaseline(pluginId: string, sourceId?: string): Promise<{ baselineSha: string; score: number; scanned: number; atHead: boolean }> {
    return this.store.exclusive(async () => {
      const registry = await this.store.registry(), state = await this.store.state()
      const index = registry.plugins.findIndex(item => item.id === pluginId)
      if (index < 0) throw new UpstreamError(`注册表里没有插件 ${pluginId}`, 404, 'unknown_plugin')
      const entry = registry.plugins[index]!
      const target = sourceId === undefined || sourceId === ''
        ? entry.upstreams.find(source => source.url !== '')
        : this.source(entry, sourceId)
      if (target === undefined) throw new UpstreamError('该插件还没有配置上游仓库', 400, 'no_upstream')
      validateSource(target, entry.id, false)
      const result = await matchBaseline(entry, target, { run: this.options.git,
        mirrorDir: this.store.mirrorDir(pluginId, target.id), repoRoot: this.options.repoRoot })
      registry.plugins[index] = { ...entry,
        upstreams: entry.upstreams.map(source => source.id === target.id ? { ...source, baselineSha: result.baselineSha } : source) }
      UpstreamStore.setSourceState(state, pluginId, target.id, SourceStateSchema.parse({}))
      // 基线变了，这个上游此前扫出的条目描述的是「旧基线与旧游标之间」的提交，现在没有任何提交
      // 对应它们了：不清理的话，本地已经吸收完的条目会一直躺在待吸收列表里（例如升级到 2.6.0
      // 后仍显示 0.29.0 时代的 74 条）。游标已经重置，下次扫描会按新基线重新产出。
      state.items = state.items.filter(item => !(item.pluginId === pluginId && item.sourceId === target.id))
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
      const lines = items.map(item => {
        const source = entry?.upstreams.find(candidate => candidate.id === item.sourceId)
        const where = source ? `${source.url} @ ${source.branch}${source.subdir ? ` (${source.subdir})` : ''}` : item.sourceId
        return `- ${item.commitShas.join(', ')} ${item.title}\n  来源：${where}`
          + `\n  路径：${item.paths.join(', ') || '（无）'}`
          + `\n  判定：${item.verdict === 'protected' ? '含定制文件，需人工' : item.reason}`
      })
      return [`插件：${entry?.localPath ?? id}`, ...lines].join('\n')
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
    // 记住任务与条目的对应关系，任务归档后由 reconcile 回写为已采纳。
    await this.store.exclusive(async () => {
      const current = await this.store.state()
      const wanted = new Set(ids)
      current.items = current.items.map(item => wanted.has(item.id) ? { ...item, taskId: task.id } : item)
      await this.store.saveState(current)
    })
    return { taskId: task.id, prompt, dirty: false, warning: '' }
  }

  /**
   * 回写吸收结果：任务已归档（完成或取消）的条目标为已采纳，任务被删掉的退回待定。
   * @returns 本次转为已采纳与退回待定的条目数。
   */
  async reconcile(): Promise<{ resolved: number; reopened: number }> {
    const lookup = this.options.taskBucket
    if (lookup === undefined) return { resolved: 0, reopened: 0 }
    return this.store.exclusive(async () => {
      const state = await this.store.state()
      let resolved = 0, reopened = 0
      state.items = state.items.map(item => {
        if (item.taskId === '' || item.resolvedAt !== '') return item
        const bucket = lookup(item.taskId)
        if (bucket === null) { reopened += 1; return { ...item, taskId: '' } }
        if (bucket !== 'archived') return item
        resolved += 1
        return { ...item, status: 'adopted', adoptedAt: now(), resolvedAt: now() }
      })
      if (resolved > 0 || reopened > 0) await this.store.saveState(state)
      return { resolved, reopened }
    })
  }

  async exportRegistry(): Promise<Registry> { return this.store.registry() }
  async importRegistry(body: unknown): Promise<{ plugins: number }> {
    const registry = RegistrySchema.parse(body)
    for (const entry of registry.plugins) {
      if (isAbsolute(entry.localPath) || entry.localPath.split('/').includes('..'))
        throw new UpstreamError(`本地插件目录不合法：${entry.localPath}`, 400, 'invalid_local_path')
      const ids = new Set(entry.upstreams.map(source => source.id))
      if (ids.size !== entry.upstreams.length) throw new UpstreamError(`插件 ${entry.id} 的上游 id 重复`, 400, 'duplicate_source')
    }
    await this.store.exclusive(() => this.store.saveRegistry(registry))
    return { plugins: registry.plugins.length }
  }
}
