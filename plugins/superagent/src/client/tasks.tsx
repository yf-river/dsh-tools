/** 任务看板、创建表单和详情；完整执行过程由 DSH 会话呈现。 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'

import type { TaskAsset, TaskBucket, TaskCreate, TaskDetail, TaskLabel, TaskList, TaskStrategy, TaskView } from '../app/task-model.ts'
import { TASK_BUCKETS } from '../app/task-model.ts'
import { Button, Dot, Field, Icon, Input, MarkdownEditor, Menu, Modal, SegmentedTabs, Select, Sheet, Tag, type DotState,
  type IconName, type MenuItem } from './controls.tsx'
import { usePoll } from './api.ts'
import type { T } from './text.ts'
import { taskCaller, type ApiTransport, type TaskCall } from './task-api.ts'
import { Hint, KeyValues, LabelValue, Section, StageMark } from './widgets.tsx'

const taskHash = () => window.location.hash.match(/^#superagent\/tasks\/([a-f0-9-]{36})$/)?.[1]
const date = (value: string) => new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
/** 三段的中文/英文名。 */
const bucketOf = (t: T, bucket: TaskBucket) => t(`task.bucket.${bucket}`)
/** 桶内短语，说明此刻在干什么。 */
const labelOf = (t: T, label: TaskLabel) => t(`task.label.${label}`)
/** 每个短语配一个状态点与图标；不再使用 Multica 的专属图形。 */
const MARKS: Record<TaskLabel, { state: DotState; icon: IconName }> = {
  queued: { state: 'idle', icon: 'queue' },
  running: { state: 'ongoing', icon: 'running' },
  background: { state: 'ongoing', icon: 'clock' },
  'needs-you': { state: 'warning', icon: 'question' },
  done: { state: 'done', icon: 'decision' },
  preparing: { state: 'ongoing', icon: 'refresh' },
  'prepare-failed': { state: 'error', icon: 'alert' },
  idle: { state: 'idle', icon: 'inbox' },
  cancelled: { state: 'idle', icon: 'close' },
}
/** 已跑多久，用于卡片与详情页。 */
const elapsed = (from: string) => {
  const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(from)) / 1000))
  if (seconds < 60) return `${seconds} 秒`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
  return `${Math.floor(seconds / 3600)} 时 ${Math.floor((seconds % 3600) / 60)} 分`
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
/** 摘要里的 UUID 只留前 8 位：列表上看不出信息，详情页才是查 ID 的地方。 */
const brief = (text: string) => text.replace(/[#*`>]/g, '')
  .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, match => match.slice(0, 8))
const folderName = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || path
interface Directory { id: string; path: string; title: string }
type Mutable = Pick<TaskView, 'id' | 'revision'>
interface Preferences { bucket: TaskBucket | 'all'; q: string; directory: string; summaries: boolean }
function readPreferences(): Preferences {
  try { const value = JSON.parse(sessionStorage.getItem('superagent/tasks') ?? '{}')
    return { bucket: TASK_BUCKETS.includes(value.bucket) || value.bucket === 'all' ? value.bucket : 'all',
      q: value.q ?? '', directory: value.directory ?? '', summaries: value.summaries ?? true } }
  catch (error) { void error; return { bucket: 'all', q: '', directory: '', summaries: true } }
}
async function encoded(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ''
  for (let at = 0; at < bytes.length; at += 32768) binary += String.fromCharCode(...bytes.subarray(at, at + 32768))
  return btoa(binary)
}

/** 附件区：选文件上传，已传的显示成可移除的标签。 */
function Uploads({ t, call, assets, onChange, onBusy, incoming, disabled = false }: {
  t: T; call: TaskCall; assets: TaskAsset[]; onChange: (assets: TaskAsset[]) => void; onBusy: (busy: boolean) => void
  incoming?: File[]; disabled?: boolean
}) {
  const [error, setError] = useState(''), [uploading, setUploading] = useState(false), input = useRef<HTMLInputElement>(null)
  const upload = async (files: FileList | File[] | null) => {
    if (!files?.length) return
    setError(''); setUploading(true); onBusy(true)
    const added: TaskAsset[] = []
    try { for (const file of Array.from(files)) added.push(await call<TaskAsset>('POST', 'task-assets', { name: file.name, mediaType: file.type, data: await encoded(file) })) }
    catch (failure) { setError(message(failure)) }
    finally { onChange([...assets, ...added]); setUploading(false); onBusy(false) }
  }
  useEffect(() => { if (incoming?.length) void upload(incoming) }, [incoming])
  return <div className="dt-actions">
    <Button variant="outline" size="sm" icon={<Icon name="plus" size={14} />} disabled={disabled || uploading}
      onClick={() => input.current?.click()}>{uploading ? t('task.uploading') : t('task.attach')}</Button>
    <input ref={input} hidden type="file" multiple aria-label={t('task.attach')} disabled={disabled || uploading}
      onChange={event => { void upload(event.target.files); event.target.value = '' }} />
    {assets.map(asset => <Tag key={asset.id} tone="neutral" title={asset.ref.name ?? asset.id}>{asset.ref.name ?? asset.id}
      <button type="button" className="dt-textlink" aria-label={t('task.removeAttachment', { name: asset.ref.name ?? asset.id })}
        disabled={disabled || uploading} onClick={() => onChange(assets.filter(item => item.id !== asset.id))}>
        <Icon name="close" size={11} /></button>
    </Tag>)}
    {error && <span className="dt-error" role="alert">{error}</span>}
  </div>
}

/** 新建/编辑：从右侧抽屉滑出，底部固定保存，Esc 由 `Sheet` 负责。 */
function TaskForm({ t, call, directories, initial, defaults, onClose, onSaved }: {
  t: T; call: TaskCall; directories: Directory[]; initial?: TaskDetail; defaults: { directory: string }
  /** `dispatched` 表示这次保存后已经请求开始执行，调用方要接着把用户带进会话。 */
  onClose: () => void; onSaved: (id: string, dispatched?: boolean) => void
}) {
  const [title, setTitle] = useState(initial?.title ?? ''), [description, setDescription] = useState(initial?.description ?? '')
  const [directory, setDirectory] = useState(initial?.directory ?? defaults.directory)
  const [strategy, setStrategy] = useState<TaskStrategy>(initial?.strategy ?? 'auto')
  const [assets, setAssets] = useState<TaskAsset[]>(initial?.attachments.filter(asset => initial.assets.includes(asset.id)) ?? [])
  const [files, setFiles] = useState<File[]>()
  const [busy, setBusy] = useState(false), [uploading, setUploading] = useState(false), [error, setError] = useState(''), [advanced, setAdvanced] = useState(false)
  const requestId = useRef(crypto.randomUUID()), submitted = useRef(false)
  // 抽屉可能有两个（面板新建 + 会话内编辑同时存在），id 必须唯一。
  const prefix = useId(), formId = `${prefix}-form`, directoriesId = `${prefix}-directories`
  const changed = () => { requestId.current = crypto.randomUUID() }
  // 会话一旦存在或已开始准备，目录与执行方式就定了，不再允许改。
  const locked = !!initial?.sessionId || !!initial?.preparation?.execution || (!!initial?.preparation && initial.preparation.state !== 'error')
  /**
   * 保存草稿；`dispatch` 为真时继续准备目录并开始执行。
   *
   * 原来是「保存到待办 → 点标题进详情 → 开始执行 → 看会话」四步加一个等待弹窗。
   * 这三件事服务端本来就能一次做完（create 之后 start 会顺带 prepare），
   * 所以抽屉底部直接给「派活」，省掉中间的跳转。
   */
  const submit = async (dispatch: boolean) => {
    if (submitted.current || uploading) return
    if (!title.trim() || !description.trim() || !directory.trim()) { setError(t('task.requiredFields')); return }
    submitted.current = true; setBusy(true); setError('')
    const body: TaskCreate = { requestId: requestId.current, title, description, directory, strategy, assets: assets.map(asset => asset.id) }
    try {
      const value = await call<TaskDetail>(initial ? 'PUT' : 'POST', initial ? `tasks/${initial.id}` : 'tasks',
        initial ? { ...body, revision: initial.revision } : body)
      if (dispatch) await call<TaskDetail>('POST', `tasks/${value.id}/start`,
        { requestId: crypto.randomUUID(), revision: value.revision })
      onSaved(value.id, dispatch)
    } catch (failure) { setError(message(failure)) }
    finally { submitted.current = false; setBusy(false) }
  }
  const close = () => { if (!busy && !uploading) onClose() }
  return <Sheet title={initial ? t('task.edit') : t('task.create')} description={t(initial ? 'task.editHint' : 'task.createHint')} onClose={close}
    disabled={busy || uploading}
    footer={<>
      <span className="dt-sheet-foot-lead">{initial ? undefined : <span className="dt-hint">{t('task.dispatchHint')}</span>}</span>
      <Button variant="ghost" size="sm" disabled={busy || uploading} onClick={close}>{t('cancel')}</Button>
      <Button variant="outline" size="sm" disabled={busy || uploading} onClick={() => { void submit(false) }}>
        {initial ? t('task.saveDraft') : t('task.saveOnly')}</Button>
      {initial
        ? <Button variant="primary" size="sm" type="submit" form={formId} disabled={busy || uploading}>
            {busy ? t('task.saving') : t('task.save')}</Button>
        : <Button variant="primary" size="sm" disabled={busy || uploading} onClick={() => { void submit(true) }}>
            {busy ? t('task.dispatching') : t('task.dispatch')}</Button>}
    </>}>
    <form id={formId} className="dt-form" onSubmit={event => { event.preventDefault() }}
      onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); void submit(true) } }}>
      <fieldset className="dt-fieldset" disabled={busy}>
        <Field label={t('task.title')}>
          <Input required maxLength={200} spellCheck={false} placeholder={t('task.titlePlaceholder')} value={title}
            onChange={event => { setTitle(event.target.value); changed() }} />
        </Field>
        <Field label={t('task.description')}>
          {/* 富文本编辑，提交的是 Markdown；贴进来或拖进来的文件转成附件。 */}
          <MarkdownEditor t={t} value={description} label={t('task.description')}
            placeholder={t('task.descriptionPlaceholder')}
            onChange={next => { setDescription(next); changed() }}
            onFiles={picked => setFiles(picked)} />
        </Field>
        <Field label={t('task.projectDirectory')}>
          <Input className="dt-mono" spellCheck={false} list={directoriesId} required disabled={locked} value={directory}
            placeholder={t('task.projectDirectory')} onChange={event => { setDirectory(event.target.value); changed() }} />
        </Field>
        <datalist id={directoriesId}>{directories.map(item => <option value={item.path} key={item.id}>{item.title}</option>)}</datalist>
        {advanced && <Field label={t('task.executionMode')}>
          <Select label={t('task.executionMode')} value={strategy} disabled={locked}
            options={(['auto', 'shared', 'worktree'] as const).map(value => ({ value, label: t(`task.strategy.${value}`) }))}
            onChange={value => { setStrategy(value); changed() }} />
        </Field>}
        <div className="dt-actions">
          <Uploads t={t} call={call} assets={assets} incoming={files} disabled={busy}
            onChange={next => { setAssets(next); changed() }} onBusy={setUploading} />
          <Button variant="ghost" size="sm" icon={<Icon name="more" size={14} />} aria-expanded={advanced}
            onClick={() => setAdvanced(!advanced)}>{t('task.advanced')}</Button>
        </div>
        {error && <p className="dt-error" role="alert">{error}</p>}
      </fieldset>
    </form>
  </Sheet>
}

/** 逐页读取，直到拿到 `wanted` 条或服务端没有下一页。 */
async function taskPage(call: TaskCall, query: URLSearchParams, wanted: number): Promise<TaskList> {
  const result: TaskView[] = []; let offset = 0; let page: TaskList
  do {
    const params = new URLSearchParams(query); params.set('offset', String(offset)); params.set('limit', String(Math.min(200, wanted - result.length)))
    page = await call<TaskList>('GET', `tasks?${params}`); result.push(...page.items)
    if (page.nextOffset === undefined) break
    offset = page.nextOffset
  } while (result.length < wanted)
  return { ...page!, items: result }
}

/** 槽位快照，顶部面板显示“谁在跑、还剩几个位置”。 */
interface Slots { max: number; used: number; running: { ticketId: string; taskId?: string; title?: string }[]; queued: { ticketId: string; taskId?: string; title?: string }[] }

/** 一条任务：短语在左栏，标题与摘要跟在后面，需要人时把问题直接摊开。 */
function TaskRow({ task, t, summaries = true, busy, onOpen, onAction }: {
  task: TaskView; t: T; summaries?: boolean; busy: boolean; onOpen: () => void; onAction: (task: TaskView, action: string) => void
}) {
  const mark = MARKS[task.label]
  const needs = task.label === 'needs-you'
  const summary = summaries ? brief(task.question || task.summary) : ''
  const state = needs ? 'warning' : task.label === 'prepare-failed' ? 'error' : undefined
  return <li className="dt-row dt-link dt-ticket" data-state={state}>
    <div className="dt-ticket-stage"><StageMark state={mark.state} icon={mark.icon} label={labelOf(t, task.label)} /></div>
    <div className="dt-ticket-body">
      <div className="dt-row-title"><button type="button" className="dt-open" title={task.title} onClick={onOpen}>{task.title}</button></div>
      <div className="dt-row-meta dt-line">
        <span className="dt-icon-link dt-mono" title={task.directory}><Icon name="folder" size={12} />{folderName(task.directory)}</span>
        {task.execution?.branch && <span className="dt-line-text dt-mono" title={task.execution.branch}>{task.execution.branch}</span>}
        {mark.state === 'ongoing' ? <span className="dt-lv-value">{elapsed(task.updatedAt)}</span>
          : <time dateTime={task.updatedAt}>{date(task.updatedAt)}</time>}
      </div>
      {summary && <p className="dt-row-quote">{summary}</p>}
      {needs && task.question && <p className="dt-banner"><span className="dt-banner-label">{t('task.label.needs-you')}</span>{task.question}</p>}
      {task.label === 'prepare-failed' && task.summary && <p className="dt-error">{task.summary}</p>}
      {(needs || task.label === 'done') && <div className="dt-row-meta dt-row-buttons">
        {needs && task.bucket === 'todo' && <Button variant="outline" size="sm" disabled={busy}
          onClick={() => onAction(task, 'start')}>{t('task.start')}</Button>}
        {task.label === 'done' && task.bucket === 'active' && <Button variant="outline" size="sm" disabled={busy}
          onClick={() => onAction(task, 'confirm')}>{t('task.confirmDone')}</Button>}
      </div>}
    </div>
  </li>
}

/** 槽位面板：一格一个位置，与助理落地页同一套卡片，跑着的亮起并显示任务名。 */
function SlotBoard({ slots, t }: { slots?: Slots; t: T }) {
  if (!slots || slots.max === 0) return null
  const count = Math.max(slots.max, slots.running.length)
  return <Section title={t('task.slots')} count={t('task.slotsUsed', { used: slots.running.length, max: slots.max })}
    action={slots.queued.length > 0 ? <span className="dt-hint">{t('task.queueCount', { count: slots.queued.length })}</span> : undefined}>
    <div className="dt-slots">{Array.from({ length: count }, (_, index) => {
      const item = slots.running[index]
      return <div key={item?.ticketId ?? `free-${index}`} className="dt-slot" data-busy={item ? '1' : undefined}>
        <span className="dt-slot-head"><Dot state={item ? 'ongoing' : 'idle'} />{t('panel.slotNo', { index: index + 1 })}</span>
        <span className="dt-slot-name" title={item?.title ?? item?.ticketId}>
          {item ? (item.title || item.ticketId.slice(0, 8)) : t('task.slotsFree')}</span>
        <span className="dt-slot-note">{item ? t('panel.slotBusy') : t('panel.slotIdle')}</span>
      </div>
    })}</div>
  </Section>
}

/** 一段任务（进行中 / 待办 / 归档）。 */
function TaskSection({ bucket, t, tasks, busy, onOpen, onAction, onCreate }: {
  bucket: TaskBucket; t: T; tasks: TaskView[]; busy: boolean; onOpen: (task: TaskView) => void
  onAction: (task: TaskView, action: string) => void; onCreate: () => void
}) {
  const empty = bucket === 'todo' ? t('task.emptyTodo') : bucket === 'active' ? t('task.emptyActive') : ''
  return <Section title={bucketOf(t, bucket)} count={tasks.length} action={bucket === 'todo' ? <Button variant="ghost" size="sm"
    icon={<Icon name="plus" size={14} />} aria-label={t('task.create')} title={t('task.create')} onClick={onCreate} /> : undefined}>
    {tasks.length ? <ul className="dt-list">{tasks.map(task => <TaskRow key={task.id} task={task} t={t} busy={busy}
      onOpen={() => onOpen(task)} onAction={onAction} />)}</ul> : empty ? <Hint>{empty}</Hint> : null}
  </Section>
}

/** 会话还没准备好的那几秒：等绑定，失败可重试。 */
function Opening({ id, t, call, openSession, onClose }: {
  id: string; t: T; call: TaskCall; openSession: (id: string) => Promise<void>; onClose: () => void
}) {
  const { data, error, reload } = usePoll(() => call<TaskDetail>('GET', `tasks/${id}`), [call, id])
  const [failure, setFailure] = useState(''), opened = useRef(false)
  useEffect(() => { if (data?.sessionId && !opened.current) { opened.current = true; void openSession(data.sessionId).then(onClose).catch(error => { opened.current = false; setFailure(message(error)) }) } }, [data?.sessionId, openSession, onClose])
  const retry = async () => { if (!data) return; setFailure(''); try { await call('POST', `tasks/${id}/prepare`, { requestId: crypto.randomUUID(), revision: data.revision }); await reload() } catch (error) { setFailure(message(error)) } }
  const failed = data?.preparation?.state === 'error'
  return <Modal open onClose={onClose} title={t('task.openConversation')} closeLabel={t('close')}
    footer={failed ? <Button variant="outline" onClick={() => { void retry() }}>{t('task.retry')}</Button> : undefined}>
    <p className="dt-hint" role="status">{failed ? data.preparation!.error : t('task.preparing')}</p>
    {(error || failure) && <p className="dt-error" role="alert">{failure || error?.message}</p>}
  </Modal>
}

/**
 * 任务详情：worker、目录、分支、已跑时长，加一条过程时间线。
 *
 * 点卡片先进这里，而不是直接跳到会话——用户想知道「它在干什么」，不一定想立刻聊天。
 * 想聊再点「看会话」。
 */
function TaskDetailView({ id, t, call, busy, onBack, onOpenSession, onAction }: {
  id: string; t: T; call: TaskCall; busy: boolean
  onBack: () => void; onOpenSession: (sessionId: string) => Promise<void>; onAction: (task: TaskDetail, action: string) => void
}) {
  const { data, error, reload } = usePoll(() => call<TaskDetail>('GET', `tasks/${id}?limit=50`), [call, id])
  if (error) return <><p className="dt-error" role="alert">{error.message}</p>
    <div className="dt-actions"><Button variant="outline" size="sm" icon={<Icon name="chevron-left" size={14} />}
      onClick={onBack}>{t('task.backToTasks')}</Button><Button variant="outline" size="sm"
      icon={<Icon name="refresh" size={14} />} onClick={() => { void reload() }}>{t('task.refresh')}</Button></div></>
  if (!data) return <Hint>{t('loading')}</Hint>
  const mark = MARKS[data.label]
  const running = data.label === 'running' || data.label === 'background'
  const execution = data.execution
  const rows: [string, ReactNode][] = [
    [t('task.detail.worker'), data.sessionId ? <span className="dt-mono">{data.sessionId}</span> : t('empty')],
    [t('task.detail.directory'), <span className="dt-mono">{execution?.directory ?? data.directory}</span>],
    ...execution?.branch ? [[t('task.detail.branch'), <span className="dt-mono">{execution.branch}</span>] as [string, ReactNode]] : [],
    ...running ? [[t('task.detail.elapsed'), elapsed(data.updatedAt)] as [string, ReactNode]] : [],
    ...data.summary ? [[t('task.detail.current'), data.summary] as [string, ReactNode]] : [],
  ]
  return <>
    <div className="dt-page-head">
      <Button variant="ghost" size="sm" icon={<Icon name="chevron-left" />} onClick={onBack}>{t('task.backToTasks')}</Button>
      <div className="dt-page-title"><h2>{data.title}</h2><span className="dt-actions">
        {data.bucket === 'todo' && <Button variant="primary" size="sm" disabled={busy}
          onClick={() => onAction(data, 'start')}>{t('task.start')}</Button>}
        {data.label === 'done' && data.bucket === 'active' && <Button variant="primary" size="sm" disabled={busy}
          onClick={() => onAction(data, 'confirm')}>{t('task.confirmDone')}</Button>}
        {data.retryable && <Button variant="outline" size="sm" disabled={busy} icon={<Icon name="refresh" size={14} />}
          onClick={() => onAction(data, 'retry')}>{t('task.retry')}</Button>}
        {data.bucket === 'archived' ? <Button variant="outline" size="sm" disabled={busy}
          onClick={() => onAction(data, 'reopen')}>{t('task.reopen')}</Button>
          : <Button variant="outline" size="sm" disabled={busy} icon={<Icon name="stop" size={14} />}
            onClick={() => onAction(data, 'cancel')}>{t('task.cancelTask')}</Button>}
      </span></div>
    </div>
    <div className="dt-row-meta dt-status-line">
      <StageMark state={mark.state} icon={mark.icon} label={labelOf(t, data.label)} />
      {running && <LabelValue label={t('task.detail.elapsed')} value={elapsed(data.updatedAt)} />}
      <LabelValue label={t('task.detail.directory')} value={folderName(execution?.directory ?? data.directory)} />
    </div>
    {data.question && <p className="dt-banner"><span className="dt-banner-label">{t('task.label.needs-you')}</span>{data.question}</p>}
    <Section title={t('task.detail.execution')}>
      <KeyValues rows={rows} />
      {data.sessionId && <div className="dt-actions"><Button variant="outline" size="sm" icon={<Icon name="session" size={14} />}
        onClick={() => { void onOpenSession(data.sessionId!) }}>{t('task.detail.session')}</Button></div>}
    </Section>
    <Section title={t('task.detail.timeline')} count={data.events.length}>
      {data.events.length ? <ol className="dt-timeline">{data.events.map(event => <li key={event.id} className="dt-event">
        <div className="dt-event-foot"><time dateTime={event.at}>{date(event.at)}</time></div>
        <p className="dt-event-text">{event.text || event.kind}</p>
      </li>)}</ol> : <Hint>{t('empty')}</Hint>}
    </Section>
    <Section title={t('task.detail.request')}>
      <p className="dt-event-text">{data.description}</p>
    </Section>
  </>
}

export function TaskPanel({ t, transport, openSession, onSettings, switcher }: {
  t: T; transport: ApiTransport; openSession: (id: string) => Promise<void>; onSettings: () => void
  /** 顶部的主视图切换条，由入口注入，以便落在同一套样式里。 */ switcher?: ReactNode
}) {
  const call = useMemo(() => taskCaller(transport), [transport])
  const [prefs, setPrefs] = useState(readPreferences), [version, setVersion] = useState(0)
  const [creating, setCreating] = useState(false), [opening, setOpening] = useState<string>(), [busy, setBusy] = useState(false), [failure, setFailure] = useState('')
  const [debounced, setDebounced] = useState(prefs.q)
  /** 正在看详情页的任务；为空时显示列表。 */
  const [detailId, setDetailId] = useState<string>()
  const running = useRef(false)
  useEffect(() => { const timer = setTimeout(() => setDebounced(prefs.q), 250); return () => clearTimeout(timer) }, [prefs.q])
  useEffect(() => { sessionStorage.setItem('superagent/tasks', JSON.stringify(prefs)) }, [prefs])
  // 一次取回三段（含归档）：页签切换在本地完成，不再为归档单独请求。
  const { data, error, reload } = usePoll(() => taskPage(call, new URLSearchParams({ q: debounced, directory: prefs.directory, includeArchived: '1' }), 200), [call, debounced, prefs.directory, version])
  const { data: slots } = usePoll(() => call<Slots>('GET', 'task-slots'), [call, version])
  const { data: directories } = usePoll(() => call<Directory[]>('GET', 'task-directories'), [call])
  const changed = async () => { setVersion(value => value + 1); await reload() }
  /** 点卡片先进详情：看到 worker 与过程，再决定要不要进会话。 */
  const open = (task: TaskView) => setDetailId(task.id)
  /** 进会话：还没准备的先请求准备，再等待绑定。 */
  const openConversation = async (task: TaskView) => {
    if (running.current) return; running.current = true; setBusy(true); setFailure('')
    try {
      if (task.sessionId) await openSession(task.sessionId)
      else { await call('POST', `tasks/${task.id}/prepare`, { requestId: crypto.randomUUID(), revision: task.revision }); setOpening(task.id) }
    } catch (error) { setFailure(message(error)) } finally { running.current = false; setBusy(false) }
  }
  useEffect(() => { const id = taskHash(); if (id) { setDetailId(id); history.replaceState(history.state, '', location.pathname + location.search + '#superagent') } }, [])
  const mutate = async (task: Mutable, action: string) => {
    if (running.current) return; running.current = true; setBusy(true); setFailure('')
    try { await call('POST', `tasks/${task.id}/${action}`, { requestId: crypto.randomUUID(), revision: task.revision }); await changed() }
    catch (error) { setFailure(message(error)); await changed() } finally { running.current = false; setBusy(false) }
  }
  const items = data?.items ?? []
  // 页签上的数字跟当前取回的这一批走：服务端的 `counts` 不受目录与搜索过滤影响，两者混用会自相矛盾。
  const count = (bucket: TaskBucket) => items.filter(task => task.bucket === bucket).length
  // 只按顶部页签过滤；归档是页签之一，不再另设开关。
  const visible = items.filter(task => prefs.bucket === 'all' || task.bucket === prefs.bucket)
  // 「全部」= 进行中 + 待办；归档有 180 多条历史，只在选「归档」页签时列出，
  // 否则正常视图会被历史淹没。
  const groups = (prefs.bucket === 'archived' ? (['archived'] as const) : (['active', 'todo'] as const))
    .map(bucket => ({ bucket, tasks: visible.filter(task => task.bucket === bucket) }))
  const clear = prefs.q || prefs.directory || prefs.bucket !== 'all'
  return <>
    <div className="dt-page">
      <div className="dt-column">
        {switcher && <div className="dt-headrow">{switcher}</div>}
        <header className="dt-head">
          <h1 className="dt-title">{t('task.heading')}</h1>
          <div className="dt-toolbar">
            <div className="dt-search"><Input type="search" icon={<Icon name="search" />} value={prefs.q}
              placeholder={t('task.search')} aria-label={t('task.search')}
              onChange={event => setPrefs({ ...prefs, q: event.target.value })} /></div>
            <Button variant="ghost" size="sm" icon={<Icon name="settings" size={14} />} onClick={onSettings}>{t('task.settings')}</Button>
            <Button variant="primary" size="sm" icon={<Icon name="plus" size={14} />}
              onClick={() => setCreating(true)}>{t('task.create')}</Button>
          </div>
        </header>
        {/* 页签与目录筛选同处一行：两排控件各占一行只会让表格往下沉。 */}
        <div className="dt-filters">
          <SegmentedTabs className="dt-tabs-inline" label={t('task.heading')} value={prefs.bucket}
            onChange={bucket => setPrefs({ ...prefs, bucket })}
            items={(['all', ...TASK_BUCKETS] as const).map(value => ({ value, id: `dt-task-tab-${value}`, panelId: 'dt-task-list',
              label: value === 'all' ? t('task.viewAll') : `${bucketOf(t, value)} ${count(value)}` }))} />
          <Select className="dt-inline-select" label={t('task.directoryFilter')} value={prefs.directory}
            options={[{ value: '', label: t('task.allDirectories') },
              ...(directories ?? []).map(item => ({ value: item.path, label: item.title }))]}
            onChange={directory => setPrefs({ ...prefs, directory })} />
          {clear && <button type="button" className="dt-textlink" onClick={() => setPrefs({ ...prefs, q: '', directory: '', bucket: 'all' })}>
            {t('task.clearFilters')}</button>}
          <span className="dt-filter-gap" />
          {data && <span className="dt-hint">{groups.reduce((sum, group) => sum + group.tasks.length, 0)}</span>}
        </div>
        <SlotBoard slots={slots} t={t} />
        {failure && <p className="dt-error" role="alert">{failure}</p>}
        {error && <p className="dt-error" role="alert">{error.message}
          <Button variant="ghost" size="sm" icon={<Icon name="refresh" size={14} />} onClick={() => { void reload() }}>{t('task.refresh')}</Button></p>}
        {!data && !error && <Hint>{t('loading')}</Hint>}
        <main id="dt-task-list" role="tabpanel" aria-labelledby={`dt-task-tab-${prefs.bucket}`} className="dt-main">
          {detailId ? <TaskDetailView id={detailId} t={t} call={call} busy={busy} onBack={() => setDetailId(undefined)}
            onOpenSession={async sessionId => { const task = (data?.items ?? []).find(item => item.id === detailId)
              if (task) await openConversation(task); else await openSession(sessionId) }}
            onAction={(task, action) => { void mutate(task, action) }} />
            : groups.map(group => <TaskSection key={group.bucket} bucket={group.bucket} t={t} tasks={group.tasks} busy={busy}
              onOpen={open} onAction={(task, action) => { void mutate(task, action) }} onCreate={() => setCreating(true)} />)}
        </main>
      </div>
    </div>
    {creating && <TaskForm t={t} call={call} directories={directories ?? []} defaults={{ directory: prefs.directory }}
      onClose={() => setCreating(false)}
      onSaved={(id, dispatched) => { setCreating(false); void changed(); if (!dispatched) setDetailId(id); else setOpening(id) }} />}
    {opening && <Opening id={opening} t={t} call={call} openSession={openSession} onClose={() => setOpening(undefined)} />}
  </>
}

/** 关联任务的普通 DSH 会话操作；聊天正文使用原生会话界面。 */
export function TaskConversation({ sessionId, t, transport, back, placement = 'header' }: {
  sessionId?: string; t: T; transport: ApiTransport; back: () => void; placement?: 'hero' | 'header'
}) {
  const call = useMemo(() => taskCaller(transport), [transport])
  const { data, reload } = usePoll(() => sessionId ? call<TaskDetail | null>('GET', `task-session/${encodeURIComponent(sessionId)}`) : Promise.resolve(null), [call, sessionId])
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState(''), [editing, setEditing] = useState(false)
  const request = useRef(false)
  if (!data) return null
  const mark = MARKS[data.label]
  const run = async (action: string) => { if (request.current) return; request.current = true; setBusy(true); setFailure('')
    try { await call('POST', `tasks/${data.id}/${action}`, { requestId: crypto.randomUUID(), revision: data.revision }); await reload() }
    catch (error) { setFailure(message(error)); await reload() } finally { request.current = false; setBusy(false) } }
  // 会话头是共享空间：DSH 宿主和别的插件都在往里注册，常驻按钮只留一个主操作。
  // 编辑、重试、取消都是低频或不可逆的，统一收进「⋯」。
  const more: MenuItem[] = [
    ...data.bucket === 'todo' ? [{ id: 'edit', label: t('task.edit'), disabled: busy, onSelect: () => setEditing(true) }] : [],
    ...data.retryable ? [{ id: 'retry', label: t('task.retry'), disabled: busy, onSelect: () => { void run('retry') } }] : [],
    { id: 'detail', label: t('task.openDetail'), onSelect: back },
    ...data.bucket === 'archived'
      ? [{ id: 'reopen', label: t('task.reopen'), disabled: busy, onSelect: () => { void run('reopen') } }]
      : [{ id: 'cancel', label: t('task.cancelTask'), danger: true, disabled: busy, onSelect: () => { void run('cancel') } }],
  ]
  return <>
    <div className="dt-actions">
      <Button variant="ghost" size="sm" icon={<Icon name="chevron-left" size={14} />} onClick={back}>{t('task.backToTasks')}</Button>
      {placement === 'hero' && <span className="dt-hint dt-ellipsis" title={data.title}>{data.title}</span>}
      <StageMark state={mark.state} icon={mark.icon} label={labelOf(t, data.label)} />
      {data.bucket === 'todo' && <Button variant="primary" size="sm" disabled={busy}
        onClick={() => { void run('start') }}>{t('task.start')}</Button>}
      {data.label === 'done' && data.bucket === 'active' && <Button variant="primary" size="sm" disabled={busy}
        onClick={() => { void run('confirm') }}>{t('task.confirmDone')}</Button>}
      <Menu label={t('task.moreActions')} items={more} />
      {failure && <span className="dt-error" role="alert">{failure}</span>}
    </div>
    {editing && <TaskForm t={t} call={call} initial={data} directories={[]} defaults={{ directory: data.directory }}
      onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void reload() }} />}
  </>
}
