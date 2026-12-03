/**
 * 上游同步页：状态头 + 插件卡片 + 待吸收/同步记录双页签 + 设置抽屉。
 *
 * 页面只读台账；扫描、标记、设置都走 Gateway 的 superagentTasks/request。
 * 「创建吸收任务」只建草稿，不派活；「复制提示词」完全无写入。
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button, Icon, Input, Pill, SegmentedTabs, Sheet, Tag } from './controls.tsx'
import { usePoll } from './api.ts'
import type { T } from './text.ts'
import { taskCaller, type ApiTransport } from './task-api.ts'
import type { ItemStatus, ItemsView, PluginView, Registry, RunsView,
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

function stateLabel(t: T, plugin: PluginView): string {
  switch (plugin.status) {
    case 'unconfigured': return t('upstream.state.unconfigured')
    case 'current': return t('upstream.state.current')
    case 'scanning': return t('upstream.state.scanning')
    case 'error': return t('upstream.state.error')
    case 'pending': return t('upstream.state.pending', { count: plugin.pending })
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
  const [settingsFor, setSettingsFor] = useState<PluginView | undefined>()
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
  const scan = (id: string) => act(async () => {
    await call<UpstreamRun>('POST', 'upstream/scan', { pluginId: id })
    show(t('upstream.scanning'))
  })
  const matchBaseline = (id: string) => act(async () => {
    const result = await call<{ baselineSha: string; score: number }>('POST', 'upstream/match-baseline', { pluginId: id })
    show(t('upstream.matched', { sha: brief(result.baselineSha), score: Math.round(result.score * 100) }))
  })
  const mark = (ids: string[], status: ItemStatus) => act(async () => {
    await call('POST', 'upstream/items/mark', { ids, status })
    setSelected(new Set())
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
          <Button size="sm" icon={<Icon name="settings" size={14}/>} onClick={() => setSettingsFor(plugins[0])} disabled={plugins.length === 0}>{t('upstream.settings')}</Button>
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
        <span className="dt-row-meta">{snapshot?.repoRoot ?? ''}</span>
      </div>

      <section className="dt-card">
        <div className="dt-card-head"><h3 className="dt-card-title">{t('upstream.plugins')}</h3>
          <span className="dt-card-count">{plugins.length}</span></div>
        {plugins.length === 0 ? <p className="dt-hint">{t('upstream.noPlugins')}</p>
          : <ul className="dt-upstream-plugins">{plugins.map(plugin => {
            const unconfigured = plugin.upstreamUrl === '' || plugin.baselineSha === ''
            return <li key={plugin.id} className="dt-upstream-plugin" data-status={plugin.status}>
              <div className="dt-upstream-plugin-main">
                <div className="dt-upstream-plugin-head">
                  <button type="button" className="dt-upstream-plugin-name" onClick={() => setPluginId(pluginId === plugin.id ? '' : plugin.id)}>{plugin.name}</button>
                  <Tag tone={plugin.status === 'error' ? 'danger' : plugin.status === 'pending' ? 'warning' : 'neutral'}>{stateLabel(t, plugin)}</Tag>
                  <span className="dt-row-meta">{plugin.id}</span>
                </div>
                <div className="dt-row-meta">{plugin.upstreamUrl === ''
                  ? t('upstream.noUpstream')
                  : t('upstream.repoAt', { repo: plugin.upstreamUrl.replace(/^https?:\/\//, '').replace(/\.git$/, ''), branch: plugin.upstreamBranch })}</div>
                <div className="dt-row-meta">{plugin.baselineSha ? t('upstream.baseline', { sha: brief(plugin.baselineSha) }) : ''}
                  {plugin.cursorSha ? ` · ${t('upstream.cursor', { sha: brief(plugin.cursorSha) })}` : ''}
                  {` · ${t('upstream.pending', { count: plugin.pending })} / ${t('upstream.adoptedCount', { count: plugin.adopted })} / ${t('upstream.ignoredCount', { count: plugin.ignored })}`}</div>
                {plugin.error !== '' && <p className="dt-error">{plugin.error}</p>}
              </div>
              <div className="dt-upstream-plugin-actions">
                <Button size="sm" variant="outline" icon={<Icon name="refresh" size={13}/>} disabled={busy !== '' || unconfigured}
                  onClick={() => void scan(plugin.id)}>{t('upstream.scan')}</Button>
                <Button size="sm" onClick={() => setSettingsFor(plugin)}>{t('upstream.settings')}</Button>
              </div>
            </li>
          })}</ul>}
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

    {settingsFor !== undefined && <UpstreamSettingsSheet key={settingsFor.id} call={call} t={t} plugin={settingsFor}
      busy={busy !== ''} onClose={() => setSettingsFor(undefined)} onSaved={() => { setSettingsFor(undefined); setVersion(value => value + 1); void reload() }}
      onScan={() => void scan(settingsFor.id)} onMatch={() => void matchBaseline(settingsFor.id)} onError={message => setFailure(message)}/>}
  </div>
}

/** 待吸收清单：筛选、批量标记、草稿吸收任务。 */
function ItemsSection({ call, t, version, interval, pluginId, plugins, selected, busy, onToggle, onMark, onAbsorb, onClearPlugin }: {
  call: Call; t: T; version: number; interval: number; pluginId: string; plugins: PluginView[]
  selected: Set<string>; busy: boolean; onToggle: (id: string) => void
  onMark: (ids: string[], status: ItemStatus) => void; onAbsorb: (ids: string[], copyOnly: boolean) => void
  onClearPlugin: () => void
}) {
  const [filter, setFilter] = useState<Filter>('open')
  const [text, setText] = useState(''), [search, setSearch] = useState('')
  useEffect(() => { const timer = setTimeout(() => setSearch(text), 300); return () => clearTimeout(timer) }, [text])
  const query = `upstream/items?status=${filter}&q=${encodeURIComponent(search)}&limit=100&pluginId=${encodeURIComponent(pluginId)}`
  const { data, error } = usePoll(() => call<ItemsView>('GET', query), [call, version, query], interval)
  const items = data?.items ?? []
  const ids = [...selected]
  const pluginName = (id: string) => plugins.find(plugin => plugin.id === id)?.name ?? id
  return <div className="dt-upstream-section">
    <div className="dt-upstream-filters">
      {FILTERS.map(value => <Pill key={value} active={filter === value} onClick={() => setFilter(value)}>{filterLabel(t, value)}</Pill>)}
      <Input placeholder={t('upstream.search')} value={text} onChange={event => setText(event.target.value)}/>
      {pluginId !== '' && <Button size="sm" onClick={onClearPlugin}>{t('upstream.allPlugins')}</Button>}
    </div>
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
    {items.length > 0 && <ul className="dt-upstream-items">{items.map(item => <li key={item.id} className="dt-upstream-item" data-status={item.status}>
      <label className="dt-upstream-check"><input type="checkbox" aria-label={item.title} checked={selected.has(item.id)} onChange={() => onToggle(item.id)}/></label>
      <div className="dt-upstream-item-main">
        <div className="dt-upstream-item-head">
          <span className="dt-upstream-item-title">{item.title}</span>
          <Tag tone={item.verdict === 'protected' ? 'warning' : 'success'}>{verdictLabel(t, item)}</Tag>
          <Tag tone="neutral">{presenceLabel(t, item)}</Tag>
          <Tag tone="quiet">{confidenceLabel(t, item)}</Tag>
          <Tag tone={item.status === 'adopted' ? 'success' : item.status === 'ignored' ? 'quiet' : 'info'}>{itemStatusLabel(t, item)}</Tag>
          <span className="dt-row-meta">{pluginName(item.pluginId)}</span>
        </div>
        <div className="dt-row-meta">{t('upstream.itemPaths', { paths: item.paths.join(', ') || '—' })}</div>
        <div className="dt-row-meta">{t('upstream.itemCommits', { shas: item.commitShas.map(brief).join(', ') })}</div>
        <div className="dt-row-meta">{reasonLabel(t, item)} · {timeOf(item.firstCommitAt)}</div>
      </div>
      <div className="dt-upstream-item-actions">
        {item.status !== 'adopted' && <Button size="sm" disabled={busy} onClick={() => onMark([item.id], 'adopted')}>{t('upstream.adopt')}</Button>}
        {item.status !== 'ignored' && <Button size="sm" disabled={busy} onClick={() => onMark([item.id], 'ignored')}>{t('upstream.ignore')}</Button>}
        {item.status !== 'open' && <Button size="sm" disabled={busy} onClick={() => onMark([item.id], 'open')}>{t('upstream.restore')}</Button>}
      </div>
    </li>)}</ul>}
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
        <span className="dt-upstream-item-title">{run.pluginId}</span>
        <Tag tone={run.status === 'failed' ? 'danger' : run.status === 'completed' ? 'success' : 'info'}>{runStatusLabel(t, run)}</Tag>
        <Tag tone="neutral">{runModeLabel(t, run)}</Tag>
        <span className="dt-row-meta">{timeOf(run.startedAt)}</span>
      </div>
      <div className="dt-row-meta">{t('upstream.runSummary', { scanned: run.scannedCommits, items: run.itemCount,
        more: run.hasMore ? t('upstream.hasMore') : t('upstream.noMore') })}</div>
      <div className="dt-row-meta">{t('upstream.cursor', { sha: brief(run.cursorSha) })}</div>
      {run.error !== '' && <p className="dt-error">{t('upstream.runError', { error: run.error })}</p>}
    </li>)}</ul>}
  </div>
}

/** 设置抽屉：注册表字段、立即扫描与自动匹配基线。 */
function UpstreamSettingsSheet({ call, t, plugin, busy, onClose, onSaved, onScan, onMatch, onError }: {
  call: Call; t: T; plugin: PluginView; busy: boolean; onClose: () => void; onSaved: () => void
  onScan: () => void; onMatch: () => void; onError: (message: string) => void
}) {
  const [form, setForm] = useState({
    name: plugin.name, upstreamUrl: plugin.upstreamUrl, upstreamBranch: plugin.upstreamBranch,
    upstreamSubdir: plugin.upstreamSubdir, baselineSha: plugin.baselineSha,
    protectedPaths: plugin.protectedPaths.join(', '), enabled: plugin.enabled, note: plugin.note,
  })
  const [saving, setSaving] = useState(false)
  const set = (key: keyof typeof form, value: string | boolean) =>
    setForm(previous => ({ ...previous, [key]: value }) as typeof form)
  const save = async () => {
    setSaving(true)
    try {
      await call('PUT', 'upstream/config', {
        pluginId: plugin.id, name: form.name, upstreamUrl: form.upstreamUrl, upstreamBranch: form.upstreamBranch,
        upstreamSubdir: form.upstreamSubdir, baselineSha: form.baselineSha,
        protectedPaths: form.protectedPaths.split(',').map(value => value.trim()).filter(Boolean),
        enabled: form.enabled, note: form.note,
      })
      onSaved()
    } catch (problem) { onError(problem instanceof Error ? problem.message : String(problem)) }
    finally { setSaving(false) }
  }
  const field = (key: keyof typeof form, label: string, placeholder = '') => <label className="dt-field">
    <span className="dt-field-head">{label}</span>
    <span className="dt-input"><input value={String(form[key])} placeholder={placeholder}
      onChange={event => set(key, event.target.value)}/></span>
  </label>
  return <Sheet title={t('upstream.settings.title')} description={t('upstream.settings.desc')} onClose={onClose} width={640}
    footer={<>
      <Button variant="outline" disabled={busy || saving} onClick={onClose}>{t('upstream.cancel')}</Button>
      <Button variant="primary" disabled={busy || saving} onClick={() => void save()}>{t('upstream.save')}</Button>
    </>}>
    <div className="dt-fieldset">
      {field('name', t('upstream.field.name'))}
      {field('upstreamUrl', t('upstream.field.url'), 'https://github.com/owner/repo')}
      {field('upstreamBranch', t('upstream.field.branch'), 'main')}
      {field('upstreamSubdir', t('upstream.field.subdir'), 'packages/my-plugin')}
      {field('baselineSha', t('upstream.field.baseline'), '40 或 64 位提交号')}
      {field('protectedPaths', t('upstream.field.protected'), 'package.json, cordis.patch.yml')}
      {field('note', t('upstream.field.note'))}
      <label className="dt-field"><span className="dt-field-head">
        <input type="checkbox" checked={form.enabled} onChange={event => set('enabled', event.target.checked)}/>
        {t('upstream.field.enabled')}</span></label>
      <div className="dt-upstream-sheet-actions">
        <Button size="sm" icon={<Icon name="refresh" size={13}/>} disabled={busy} onClick={onScan}>{t('upstream.scan')}</Button>
        <Button size="sm" icon={<Icon name="pull" size={13}/>} disabled={busy} onClick={onMatch}>{t('upstream.matchBaseline')}</Button>
      </div>
      <p className="dt-hint">{plugin.localDirectory}</p>
    </div>
  </Sheet>
}
