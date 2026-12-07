/**
 * 上游同步页：状态头 + 插件卡片（每个插件列出它的全部上游）+ 待吸收/同步记录双页签 + 设置抽屉。
 *
 * 页面只读台账；扫描、标记、设置都走 Gateway 的 superagentTasks/request。
 * 「创建吸收任务」只建草稿，不派活；「复制提示词」完全无写入。
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button, Icon, Input, Pill, SegmentedTabs, Sheet, Tag } from './controls.tsx'
import { usePoll } from './api.ts'
import type { T } from './text.ts'
import { taskCaller, type ApiTransport } from './task-api.ts'
import type { ItemStatus, ItemsView, PluginView, Registry, RunsView, SourceView,
  UpstreamItem, UpstreamRun, UpstreamSnapshot } from '../app/upstream/model.ts'

type Call = ReturnType<typeof taskCaller>
type Tab = 'pending' | 'runs'
type Filter = ItemStatus | 'all'
interface AbsorbResult { taskId?: string; prompt: string; dirty: boolean; warning: string }

const brief = (sha: string): string => sha.slice(0, 8)
const timeOf = (value: string): string => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}
/** 仓库显示成 `owner/repo`，完整地址放 title 里。 */
const repoLabel = (url: string): string => url.replace(/^https?:\/\//, '').replace(/^git@/, '').replace(/\.git$/, '')
const sourceLabel = (source: SourceView): string => source.label !== '' ? source.label
  : source.url === '' ? source.id : repoLabel(source.url).split('/').slice(-2).join('/')

function stateLabel(t: T, status: SourceView['status'], pending: number): string {
  switch (status) {
    case 'unconfigured': return t('upstream.state.unconfigured')
    case 'current': return t('upstream.state.current')
    case 'scanning': return t('upstream.state.scanning')
    case 'error': return t('upstream.state.error')
    case 'pending': return t('upstream.state.pending', { count: pending })
  }
}
function verdictLabel(t: T, item: UpstreamItem): string {
  return item.verdict === 'protected' ? t('upstream.verdict.protected') : t('upstream.verdict.open')
}
function presenceLabel(t: T, item: UpstreamItem): string {
  switch (item.presence) {
    case 'local': return t('upstream.presence.local')
    case 'partial': return t('upstream.presence.partial')
    case 'absent': return t('upstream.presence.absent')
  }
}
function confidenceLabel(t: T, item: UpstreamItem): string {
  switch (item.confidence) {
    case 'high': return t('upstream.confidence.high')
    case 'medium': return t('upstream.confidence.medium')
    case 'low': return t('upstream.confidence.low')
  }
}
function itemStatusLabel(t: T, item: UpstreamItem): string {
  switch (item.status) {
    case 'open': return t('upstream.status.open')
    case 'adopted': return t('upstream.status.adopted')
    case 'ignored': return t('upstream.status.ignored')
  }
}
function reasonLabel(t: T, item: UpstreamItem): string {
  switch (item.reason) {
    case 'clean': return t('upstream.reason.clean')
    case 'protected': return t('upstream.reason.protected')
    case 'absent': return t('upstream.reason.absent')
  }
}
function runModeLabel(t: T, run: UpstreamRun): string {
  return run.mode === 'bootstrap' ? t('upstream.runMode.bootstrap') : t('upstream.runMode.incremental')
}
function runStatusLabel(t: T, run: UpstreamRun): string {
  switch (run.status) {
    case 'completed': return t('upstream.runStatus.completed')
    case 'failed': return t('upstream.runStatus.failed')
    case 'running': return t('upstream.runStatus.running')
    case 'interrupted': return t('upstream.runStatus.interrupted')
  }
}
const FILTERS: readonly Filter[] = ['all', 'open', 'adopted', 'ignored']
function markLabel(t: T, status: ItemStatus): string {
  switch (status) {
    case 'open': return t('upstream.status.open')
    case 'adopted': return t('upstream.status.adopted')
    case 'ignored': return t('upstream.status.ignored')
  }
}
function filterLabel(t: T, filter: Filter): string {
  switch (filter) {
    case 'all': return t('upstream.filter.all')
    case 'open': return t('upstream.filter.open')
    case 'adopted': return t('upstream.filter.adopted')
    case 'ignored': return t('upstream.filter.ignored')
  }
}

/** 上游同步页面。 */
export function UpstreamPage({ t, transport, switcher }: { t: T; transport: ApiTransport; switcher?: ReactNode }) {
  const call = useMemo(() => taskCaller(transport), [transport])
  const [tab, setTab] = useState<Tab>('pending')
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState('')
  const [failure, setFailure] = useState('')
  const [notice, setNotice] = useState('')
  const [settings, setSettings] = useState<{ plugin: PluginView; sourceId?: string } | undefined>()
  const [pluginId, setPluginId] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const { data: snapshot, error, reload } = usePoll(() => call<UpstreamSnapshot>('GET', 'upstream/snapshot'),
    [call, version], 30_000)
  const running = (snapshot?.activeRunId ?? '') !== ''
  const interval = running ? 5000 : 30_000

  const act = async (work: () => Promise<void>) => {
    setBusy('working'); setFailure(''); setNotice('')
    try { await work(); setVersion(value => value + 1) }
    catch (problem) { setFailure(problem instanceof Error ? problem.message : String(problem)) }
    finally { setBusy('') }
  }
  const show = (message: string) => { setNotice(message); setFailure('') }
  const scan = (id: string, sourceId?: string) => act(async () => {
    const runs = await call<UpstreamRun[]>('POST', 'upstream/scan',
      sourceId === undefined ? { pluginId: id } : { pluginId: id, sourceId })
    show(t('upstream.scanned', { count: runs.reduce((total, run) => total + run.itemCount, 0) }))
  })
  const matchBaseline = (id: string, sourceId: string) => act(async () => {
    const result = await call<{ baselineSha: string; score: number; atHead: boolean }>('POST', 'upstream/match-baseline',
      { pluginId: id, sourceId })
    show(result.atHead
      ? t('upstream.matchedAtHead', { sha: brief(result.baselineSha) })
      : t('upstream.matched', { sha: brief(result.baselineSha), score: Math.round(result.score * 100) }))
  })
  const mark = (ids: string[], status: ItemStatus) => act(async () => {
    const result = await call<{ updated: number }>('POST', 'upstream/items/mark', { ids, status })
    setSelected(new Set())
    // 标记后条目会离开当前筛选（例如「待定」里点采纳就消失），必须回一句数，否则像没生效。
    show(t('upstream.marked', { count: result.updated, status: markLabel(t, status) }))
  })
  const absorb = (ids: string[], copyOnly: boolean) => act(async () => {
    const result = await call<AbsorbResult>('POST', 'upstream/absorb', { ids, requestId: crypto.randomUUID(), copyOnly })
    if (result.warning !== '') show(result.warning)
    if (copyOnly) {
      try { await navigator.clipboard.writeText(result.prompt); show(t('upstream.copyDone')) }
      catch { show(result.prompt) }
    } else if (result.taskId) show(t('upstream.absorbDone', { id: result.taskId }))
    else show(result.prompt)
    setSelected(new Set())
  })
  const exportRegistry = () => act(async () => {
    const registry = await call<Registry>('GET', 'upstream/registry')
    const blob = new Blob([JSON.stringify(registry, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url; anchor.download = 'upstream-registry.json'; anchor.click()
    URL.revokeObjectURL(url)
    show(t('upstream.exportDone'))
  })
  const importRegistry = (file: File) => act(async () => {
    let parsed: unknown
    try { parsed = JSON.parse(await file.text()) as unknown }
    catch { throw new Error(t('upstream.importError')) }
    const result = await call<{ plugins: number }>('PUT', 'upstream/registry', parsed)
    show(t('upstream.importDone', { count: result.plugins }))
  })
  const toggle = (id: string) => setSelected(previous => {
    const next = new Set(previous)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const plugins = snapshot?.plugins ?? []
  const sources = plugins.flatMap(plugin => plugin.sources)
  const schedule = snapshot?.schedule

  return <div className="dt-page">
    <div className="dt-column">
      {switcher}
      <div className="dt-headrow">
        <div className="dt-headrow-titles">
          <h2 className="dt-status-title">{t('upstream.title')}</h2>
          <p className="dt-hint">{t('upstream.hint')}</p>
        </div>
        <div className="dt-toolbar">
          <Button size="sm" icon={<Icon name="refresh" size={14}/>} disabled={busy !== ''} onClick={() => void reload()}>{t('upstream.refresh')}</Button>
          <Button size="sm" icon={<Icon name="settings" size={14}/>} disabled={plugins.length === 0}
            onClick={() => setSettings({ plugin: plugins[0]! })}>{t('upstream.settings')}</Button>
          <Button size="sm" icon={<Icon name="copy" size={14}/>} disabled={busy !== ''} onClick={() => void exportRegistry()}>{t('upstream.export')}</Button>
          <label className="dt-btn dt-btn-ghost dt-btn-sm" title={t('upstream.import')}>
            <span className="dt-btn-icon"><Icon name="pull" size={14}/></span>{t('upstream.import')}
            <input type="file" accept="application/json,.json" hidden onChange={event => {
              const file = event.target.files?.[0]
              if (file) void importRegistry(file)
              event.target.value = ''
            }}/>
          </label>
        </div>
      </div>

      {failure !== '' && <p role="alert" className="dt-banner dt-danger">{failure}</p>}
      {notice !== '' && <p className="dt-banner">{notice}</p>}
      {error && <p role="alert" className="dt-error">{error.message}</p>}

      <div className="dt-upstream-status">
        <Tag tone={running ? 'info' : snapshot?.lastRun?.status === 'failed' ? 'danger' : 'success'}>
          {running ? t('upstream.state.scanning') : t('upstream.state.current')}
        </Tag>
        <span className="dt-row-meta">{t('upstream.batchSize', { count: snapshot?.batchSize ?? 50 })}</span>
        <span className="dt-row-meta">{snapshot?.lastRun
          ? t('upstream.lastScan', { at: timeOf(snapshot.lastRun.startedAt) }) : t('upstream.noScan')}</span>
        <span className="dt-row-meta">{schedule?.enabled
          ? t('upstream.scheduleOn', { minutes: schedule.intervalMinutes, at: timeOf(schedule.nextAt) })
          : t('upstream.scheduleOff')}</span>
        <span className="dt-row-meta">{sources.length} {t('upstream.sourcesCount')}</span>
      </div>

      <section className="dt-card">
        <div className="dt-card-head"><h3 className="dt-card-title">{t('upstream.plugins')}</h3>
          <span className="dt-card-count">{plugins.length}</span></div>
        {plugins.length === 0 ? <p className="dt-hint">{t('upstream.noPlugins')}</p>
          : <ul className="dt-upstream-plugins">{plugins.map(plugin => <li key={plugin.id} className="dt-upstream-plugin" data-status={plugin.status}>
            <div className="dt-upstream-plugin-main">
              <div className="dt-upstream-plugin-head">
                <button type="button" className="dt-upstream-plugin-name"
                  onClick={() => setPluginId(pluginId === plugin.id ? '' : plugin.id)}>{plugin.name}</button>
                <Tag tone={plugin.status === 'error' ? 'danger' : plugin.status === 'pending' ? 'warning' : 'neutral'}>
                  {stateLabel(t, plugin.status, plugin.pending)}</Tag>
                <span className="dt-row-meta">{plugin.id}</span>
              </div>
              <div className="dt-row-meta">{t('upstream.pending', { count: plugin.pending })}
                {' / '}{t('upstream.adoptedCount', { count: plugin.adopted })}
                {' / '}{t('upstream.ignoredCount', { count: plugin.ignored })}</div>
              {plugin.sources.length === 0
                ? <p className="dt-hint">{t('upstream.noUpstream')}</p>
                : <ul className="dt-upstream-sources">{plugin.sources.map(source => <li key={source.id}
                    className="dt-upstream-source" data-status={source.status}>
                    <div className="dt-upstream-source-head">
                      <span className="dt-upstream-source-label">{sourceLabel(source)}</span>
                      <Tag tone={source.status === 'error' ? 'danger' : source.status === 'pending' ? 'warning' : 'neutral'}>
                        {stateLabel(t, source.status, source.pending)}</Tag>
                      <span className="dt-row-meta">{source.branch}</span>
                      {source.subdir !== '' && <span className="dt-row-meta">{source.subdir}</span>}
                    </div>
                    <div className="dt-row-meta">{source.url === '' ? t('upstream.noUpstream') : repoLabel(source.url)}</div>
                    <div className="dt-row-meta">
                      {[source.baselineSha ? t('upstream.baseline', { sha: brief(source.baselineSha) }) : '',
                        source.cursorSha ? t('upstream.cursor', { sha: brief(source.cursorSha) }) : '',
                        t('upstream.pending', { count: source.pending })].filter(Boolean).join(' · ')}
                    </div>
                    {source.error !== '' && <p className="dt-error">{source.error}</p>}
                    <div className="dt-upstream-source-actions">
                      <Button size="sm" variant="outline" icon={<Icon name="refresh" size={13}/>}
                        disabled={busy !== '' || source.url === '' || source.baselineSha === ''}
                        onClick={() => void scan(plugin.id, source.id)}>{t('upstream.scan')}</Button>
                      <Button size="sm" onClick={() => setSettings({ plugin, sourceId: source.id })}>{t('upstream.settings')}</Button>
                    </div>
                  </li>)}</ul>}
            </div>
            {plugin.sources.length > 0 && <div className="dt-upstream-plugin-actions">
              <Button size="sm" variant="outline" icon={<Icon name="refresh" size={13}/>} disabled={busy !== ''}
                onClick={() => void scan(plugin.id)}>{t('upstream.scanAll')}</Button>
            </div>}
          </li>)}</ul>}
      </section>

      <div className="dt-headrow">
        <SegmentedTabs<Tab> label={t('upstream.title')} value={tab} onChange={setTab} className="dt-tabs"
          items={[{ value: 'pending', label: t('upstream.tab.pending'), id: 'upstream-tab-pending', panelId: 'upstream-page' },
            { value: 'runs', label: t('upstream.tab.runs'), id: 'upstream-tab-runs', panelId: 'upstream-page' }]}/>
      </div>

      {tab === 'pending'
        ? <ItemsSection call={call} t={t} version={version} interval={interval} pluginId={pluginId} plugins={plugins}
            selected={selected} busy={busy !== ''} onToggle={toggle} onMark={mark} onAbsorb={absorb}
            onClearPlugin={() => setPluginId('')}/>
        : <RunsSection call={call} t={t} version={version} interval={interval} pluginId={pluginId}/>}
    </div>

    {settings !== undefined && <UpstreamSettingsSheet key={`${settings.plugin.id}:${settings.sourceId ?? '*'}`} call={call} t={t}
      plugin={settings.plugin} sourceId={settings.sourceId} busy={busy !== ''} onClose={() => setSettings(undefined)}
      onSaved={() => { setSettings(undefined); setVersion(value => value + 1); void reload() }}
      onScan={sourceId => void scan(settings.plugin.id, sourceId)}
      onMatch={sourceId => void matchBaseline(settings.plugin.id, sourceId)}
      onError={message => setFailure(message)}/>}
  </div>
}

/** 待吸收清单：筛选、按目录分组、批量标记、草稿吸收任务。 */
function ItemsSection({ call, t, version, interval, pluginId, plugins, selected, busy, onToggle, onMark, onAbsorb, onClearPlugin }: {
  call: Call; t: T; version: number; interval: number; pluginId: string; plugins: PluginView[]
  selected: Set<string>; busy: boolean; onToggle: (id: string) => void
  onMark: (ids: string[], status: ItemStatus) => void; onAbsorb: (ids: string[], copyOnly: boolean) => void
  onClearPlugin: () => void
}) {
  const [filter, setFilter] = useState<Filter>('open')
  const [text, setText] = useState(''), [search, setSearch] = useState('')
  const [group, setGroup] = useState('')
  const [limit, setLimit] = useState(100)
  useEffect(() => { const timer = setTimeout(() => setSearch(text), 200); return () => clearTimeout(timer) }, [text])
  // 换筛选条件时退回第一页的量，避免沿用上一次的展开状态。
  useEffect(() => { setLimit(100) }, [filter, search, pluginId])
  const query = `upstream/items?status=${filter}&q=${encodeURIComponent(search)}&limit=${limit}&pluginId=${encodeURIComponent(pluginId)}`
  const { data, error } = usePoll(() => call<ItemsView>('GET', query), [call, version, query], interval)
  const items = (data?.items ?? []).filter(item => group === '' || (item.paths[0]?.split('/')[0] ?? '—') === group)
  const groups = data?.groups ?? []
  const ids = [...selected]
  const pluginName = (id: string) => plugins.find(plugin => plugin.id === id)?.name ?? id
  const sourceName = (plugin: string, sourceId: string) =>
    plugins.find(item => item.id === plugin)?.sources.find(source => source.id === sourceId)?.label || sourceId
  const pluginSourceCount = (plugin: string) => plugins.find(item => item.id === plugin)?.sources.length ?? 0
  const allSelected = items.length > 0 && items.every(item => selected.has(item.id))
  return <div className="dt-upstream-section">
    <div className="dt-upstream-filters">
      {FILTERS.map(value => <Pill key={value} active={filter === value} onClick={() => setFilter(value)}>{filterLabel(t, value)}</Pill>)}
      <Input placeholder={t('upstream.search')} value={text} onChange={event => setText(event.target.value)}/>
      {pluginId !== '' && <Button size="sm" onClick={onClearPlugin}>{t('upstream.allPlugins')}</Button>}
    </div>
    {groups.length > 1 && <div className="dt-upstream-groups">
      <Pill active={group === ''} onClick={() => setGroup('')}>{t('upstream.groupAll', { count: data?.total ?? 0 })}</Pill>
      {groups.map(entry => <Pill key={entry.key} active={group === entry.key}
        onClick={() => setGroup(group === entry.key ? '' : entry.key)}>{entry.key} · {entry.count}</Pill>)}
    </div>}
    {ids.length > 0 && <div className="dt-upstream-bulk">
      <span className="dt-row-meta">{t('upstream.selected', { count: ids.length })}</span>
      <Button size="sm" disabled={busy} onClick={() => onMark(ids, 'adopted')}>{t('upstream.adopt')}</Button>
      <Button size="sm" disabled={busy} onClick={() => onMark(ids, 'ignored')}>{t('upstream.ignore')}</Button>
      <Button size="sm" disabled={busy} onClick={() => onMark(ids, 'open')}>{t('upstream.restore')}</Button>
      <Button size="sm" variant="primary" disabled={busy} onClick={() => onAbsorb(ids, false)}>{t('upstream.absorb')}</Button>
      <Button size="sm" icon={<Icon name="copy" size={13}/>} disabled={busy} onClick={() => onAbsorb(ids, true)}>{t('upstream.copyPrompt')}</Button>
    </div>}
    {error && <p role="alert" className="dt-error">{error.message}</p>}
    {items.length === 0 && !error && <div className="dt-empty">
      <Icon name="inbox" size={24}/>
      <p className="dt-empty-title">{t('upstream.empty')}</p>
      <p className="dt-hint">{t('upstream.emptyHint')}</p>
    </div>}
    {items.length > 0 && <ul className="dt-upstream-items">
      <li className="dt-upstream-item dt-upstream-selectall">
        <label className="dt-upstream-check"><input type="checkbox" aria-label={t('upstream.selectAll')} checked={allSelected}
          onChange={() => items.forEach(item => { if (allSelected === selected.has(item.id)) onToggle(item.id) })}/></label>
        <span className="dt-row-meta">{t('upstream.selectAll')}</span>
      </li>
      {items.map(item => <li key={item.id} className="dt-upstream-item" data-status={item.status}>
        <label className="dt-upstream-check"><input type="checkbox" aria-label={item.title}
          checked={selected.has(item.id)} onChange={() => onToggle(item.id)}/></label>
        <div className="dt-upstream-item-main">
          <div className="dt-upstream-item-head">
            <span className="dt-upstream-item-title">{item.title}</span>
            <Tag tone={item.verdict === 'protected' ? 'warning' : 'success'}>{verdictLabel(t, item)}</Tag>
            <Tag tone="neutral">{presenceLabel(t, item)}</Tag>
            <Tag tone="quiet">{confidenceLabel(t, item)}</Tag>
            <Tag tone={item.status === 'adopted' ? 'success' : item.status === 'ignored' ? 'quiet' : 'info'}>{itemStatusLabel(t, item)}</Tag>
            <span className="dt-row-meta">{plugins.length > 1 || pluginSourceCount(item.pluginId) > 1
              ? `${pluginName(item.pluginId)} · ${sourceName(item.pluginId, item.sourceId)}` : ''}</span>
          </div>
          <div className="dt-row-meta dt-upstream-paths" title={item.paths.join('\n')}>
            {t('upstream.itemPaths', { paths: item.paths.length === 0 ? '—'
              : item.paths.slice(0, 3).join(', ') + (item.paths.length > 3 ? ` +${item.paths.length - 3}` : '') })}</div>
          <div className="dt-row-meta">{t('upstream.itemCommits', { shas: item.commitShas.map(brief).join(', ') })}</div>
          <div className="dt-row-meta">{reasonLabel(t, item)} · {timeOf(item.firstCommitAt)}
            {item.taskId !== '' ? ` · ${t('upstream.taskLinked', { id: item.taskId.slice(0, 8) })}` : ''}</div>
        </div>
        <div className="dt-upstream-item-actions">
          {item.status !== 'adopted' && <Button size="sm" disabled={busy} onClick={() => onMark([item.id], 'adopted')}>{t('upstream.adopt')}</Button>}
          {item.status !== 'ignored' && <Button size="sm" disabled={busy} onClick={() => onMark([item.id], 'ignored')}>{t('upstream.ignore')}</Button>}
          {item.status !== 'open' && <Button size="sm" disabled={busy} onClick={() => onMark([item.id], 'open')}>{t('upstream.restore')}</Button>}
        </div>
      </li>)}
    </ul>}
    {(data?.total ?? 0) > items.length && <div className="dt-upstream-more">
      <span className="dt-row-meta">{t('upstream.showingOf', { shown: items.length, total: data?.total ?? 0 })}</span>
      <Button size="sm" disabled={limit >= 200 || busy || items.length >= (data?.total ?? 0)} onClick={() => setLimit(Math.min(200, limit + 100))}>
        {t('upstream.showMore')}</Button>
    </div>}
  </div>
}

/** 同步记录：批次模式、提交数、失败原因。 */
function RunsSection({ call, t, version, interval, pluginId }: {
  call: Call; t: T; version: number; interval: number; pluginId: string
}) {
  const query = `upstream/runs?limit=50&pluginId=${encodeURIComponent(pluginId)}`
  const { data, error } = usePoll(() => call<RunsView>('GET', query), [call, version, query], interval)
  const runs = data?.runs ?? []
  return <div className="dt-upstream-section">
    {error && <p role="alert" className="dt-error">{error.message}</p>}
    {runs.length === 0 && !error && <div className="dt-empty"><Icon name="history" size={24}/>
      <p className="dt-empty-title">{t('upstream.runsEmpty')}</p></div>}
    {runs.length > 0 && <ul className="dt-upstream-runs">{runs.map(run => <li key={run.id} className="dt-upstream-run" data-status={run.status}>
      <div className="dt-upstream-run-head">
        <span className="dt-upstream-item-title">{run.pluginId} · {run.sourceId}</span>
        <Tag tone={run.status === 'failed' ? 'danger' : run.status === 'completed' ? 'success' : 'info'}>{runStatusLabel(t, run)}</Tag>
        <Tag tone="neutral">{runModeLabel(t, run)}</Tag>
        <Tag tone="quiet">{run.trigger === 'schedule' ? t('upstream.trigger.schedule') : t('upstream.trigger.manual')}</Tag>
        <span className="dt-row-meta">{timeOf(run.startedAt)}</span>
      </div>
      <div className="dt-row-meta">{t('upstream.runSummary', { scanned: run.scannedCommits, items: run.itemCount,
        more: run.hasMore ? t('upstream.hasMore') : t('upstream.noMore') })}</div>
      <div className="dt-row-meta">{t('upstream.cursor', { sha: brief(run.cursorSha) })}</div>
      {run.error !== '' && <p className="dt-error">{t('upstream.runError', { error: run.error })}</p>}
    </li>)}</ul>}
  </div>
}

/** 设置抽屉：插件的上游列表、扫描、自动匹配基线与启用状态。 */
function UpstreamSettingsSheet({ call, t, plugin, sourceId, busy, onClose, onSaved, onScan, onMatch, onError }: {
  call: Call; t: T; plugin: PluginView; sourceId?: string; busy: boolean; onClose: () => void
  onSaved: () => void; onScan: (sourceId?: string) => void; onMatch: (sourceId: string) => void
  onError: (message: string) => void
}) {
  const [name, setName] = useState(plugin.name)
  const [note, setNote] = useState(plugin.note)
  const [enabled, setEnabled] = useState(plugin.enabled)
  const [protectedText, setProtectedText] = useState(plugin.protectedPaths.join(', '))
  const [rows, setRows] = useState(plugin.sources.map(source => ({
    id: source.id, label: source.label, url: source.url, branch: source.branch, subdir: source.subdir,
    baselineSha: source.baselineSha, protectedPaths: source.protectedPaths.join(', '),
  })))
  const [saving, setSaving] = useState(false)
  const update = (index: number, key: string, value: string) =>
    setRows(previous => previous.map((row, order) => order === index ? { ...row, [key]: value } : row))
  const split = (text: string): string[] => text.split(',').map(value => value.trim()).filter(Boolean)
  const save = async () => {
    setSaving(true)
    try {
      await call('PUT', 'upstream/config', { pluginId: plugin.id, name, note, enabled,
        protectedPaths: split(protectedText),
        upstreams: rows.map((row, order) => ({ id: row.id === '' ? `s${order + 1}` : row.id, label: row.label,
          url: row.url, branch: row.branch, subdir: row.subdir, baselineSha: row.baselineSha,
          protectedPaths: split(row.protectedPaths) })) })
      onSaved()
    } catch (problem) { onError(problem instanceof Error ? problem.message : String(problem)) }
    finally { setSaving(false) }
  }
  const field = (value: string, label: string, onChange: (next: string) => void, placeholder = '') => <label className="dt-field">
    <span className="dt-field-head">{label}</span>
    <span className="dt-input"><input value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)}/></span>
  </label>
  return <Sheet title={t('upstream.settings.title')} description={t('upstream.settings.desc')} onClose={onClose} width={720}
    footer={<>
      <Button variant="outline" disabled={busy || saving} onClick={onClose}>{t('upstream.cancel')}</Button>
      <Button variant="primary" disabled={busy || saving} onClick={() => void save()}>{t('upstream.save')}</Button>
    </>}>
    <div className="dt-fieldset">
      {field(name, t('upstream.field.name'), setName)}
      {field(note, t('upstream.field.note'), setNote)}
      {field(protectedText, t('upstream.field.protected'), setProtectedText, 'package.json, cordis.patch.yml')}
      <label className="dt-field"><span className="dt-field-head">
        <input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)}/>
        {t('upstream.field.enabled')}</span></label>
      <p className="dt-hint">{plugin.localDirectory}</p>
      <div className="dt-upstream-sheet-head"><h4 className="dt-card-title">{t('upstream.field.upstreams')}</h4>
        <Button size="sm" icon={<Icon name="plus" size={13}/>} disabled={busy || rows.length >= 10}
          onClick={() => setRows(previous => [...previous, { id: `s${previous.length + 1}`, label: '', url: '',
            branch: 'main', subdir: '', baselineSha: '', protectedPaths: '' }])}>{t('upstream.addSource')}</Button></div>
      {rows.length === 0 && <p className="dt-hint">{t('upstream.noUpstream')}</p>}
      {rows.map((row, index) => <fieldset key={row.id} className="dt-upstream-sheet-source"
        data-focused={sourceId !== undefined && row.id === sourceId}>
        <legend>{row.label || row.id}</legend>
        {field(row.id, t('upstream.field.sourceId'), next => update(index, 'id', next))}
        {field(row.label, t('upstream.field.sourceLabel'), next => update(index, 'label', next))}
        {field(row.url, t('upstream.field.url'), next => update(index, 'url', next), 'https://github.com/owner/repo')}
        {field(row.branch, t('upstream.field.branch'), next => update(index, 'branch', next), 'main')}
        {field(row.subdir, t('upstream.field.subdir'), next => update(index, 'subdir', next), 'packages/my-plugin')}
        {field(row.baselineSha, t('upstream.field.baseline'), next => update(index, 'baselineSha', next), '40 或 64 位提交号')}
        {field(row.protectedPaths, t('upstream.field.sourceProtected'), next => update(index, 'protectedPaths', next))}
        <div className="dt-upstream-sheet-actions">
          <Button size="sm" icon={<Icon name="refresh" size={13}/>} disabled={busy || row.url === ''}
            onClick={() => onScan(row.id)}>{t('upstream.scan')}</Button>
          <Button size="sm" icon={<Icon name="pull" size={13}/>} disabled={busy || row.url === ''}
            onClick={() => onMatch(row.id)}>{t('upstream.matchBaseline')}</Button>
          <Button size="sm" variant="ghost" icon={<Icon name="close" size={13}/>} disabled={busy}
            onClick={() => setRows(previous => previous.filter((_, order) => order !== index))}>{t('upstream.removeSource')}</Button>
        </div>
      </fieldset>)}
    </div>
  </Sheet>
}
