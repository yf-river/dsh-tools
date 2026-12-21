import { TaskPanel, TaskConversation } from './tasks.tsx'
import { UpstreamPage } from './upstream.tsx'
import { MealsPage } from './meals.tsx'
import { CookingPage } from './cooking.tsx'
import { HealthPage } from './health.tsx'
import { ResearchPage } from './research.tsx'
import { Button, Dot, Icon, SegmentedTabs, Tag } from './controls.tsx'
import { Hint } from './widgets.tsx'
import { usePoll } from './api.ts'
import { connectionTransport, taskCaller, type ApiTransport } from './task-api.ts'
import type { TaskList, TaskView } from '../app/task-model.ts'
import { localDate, weekOf, type MealsData } from '../app/meals/model.ts'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
/** Browser plugin entry point registering the sidebar icon, main management panel, and Plugin Manager config view. */
import { useCallback, useEffect, useRef, useMemo, useState, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SidebarPanelIconOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PluginConfigViewProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { openKnownSession, SessionNavigationError } from '../navigation.ts'
import { App } from './app.tsx'
import { PluginConfig, usePageForm } from './deployment.tsx'
import { en, zh } from './locales.ts'
import type { T } from './text.ts'
import * as Chrome from './chrome.tsx'
import { installStyles } from './styles.ts'
import * as PresetVisibility from './preset-visibility.ts'
import { ASSISTANT_ENTRY_ID, STATUS_KIND, STATUS_TAB_ID, AssistantEntryPanel, StatusTab, groupTasks } from './assistant.tsx'

type ClientContext = Context & { sessions: ISessions; connection: ConnectionHandle }
const NS = 'dshSuperagent'
/**
 * 用户是否已经明确切到过工作台。
 *
 * 面板每次 `selectPanel` 都会重新挂载，组件内的 ref 会跟着重置；只有模块级状态才能记住
 * 「他已经不想再看助理会话了」，否则点「工作台」会被助理页的自动跳转立刻顶回去。
 */
let workbenchRequested = false
const PANEL_ID = 'dsh-superagent' as MainPanelId
const ASSISTANT_PANEL_ID = 'dsh-superagent-assistant' as MainPanelId
const ENTRY = 'dsh-superagent'

function HammerIcon({ size }: SidebarPanelIconOwnerProps) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M6 3.5h9l3.5 1.75v2.5L15 9.5H6a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1z" /><path d="M10 9.5v10.25a1.75 1.75 0 0 0 3.5 0V9.5" /><path d="M10 15.5h3.5" />
  </svg>
}

function AssistantEntryIcon({ size }: SidebarPanelIconOwnerProps) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M21 12a8.5 8.5 0 0 1-12.4 7.6L4 21l1.4-4.4A8.5 8.5 0 1 1 21 12z" /><path d="M8.5 11.5h7M8.5 14.5h4.5" />
  </svg>
}

/** Mounted panel wrapper; cancels any pending Session navigation when a new one starts or the panel unmounts. */
function Mounted({ ctx, t }: { ctx: ClientContext; t: T }) {
  const [advanced,setAdvanced]=useState(false)
  const [page,setPage]=useState<Page>('assistant')
  useEffect(()=>{const back=()=>setAdvanced(false);window.addEventListener('superagent:board',back);return()=>window.removeEventListener('superagent:board',back)},[])
  useEffect(()=>{const open=(event:Event)=>{const page=(event as CustomEvent<string>).detail
    if(PAGES.includes(page as Page))setPage(page as Page)
  }
  window.addEventListener('superagent:page',open);return()=>window.removeEventListener('superagent:page',open)},[])
  const transport=useMemo(()=>connectionTransport(ctx.connection.rpc),[ctx])
  const pending = useRef<AbortController>(undefined)
  useEffect(() => () => { pending.current?.abort() }, [])
  const openSession = useCallback(async (id: string) => {
    pending.current?.abort()
    const request = new AbortController(); pending.current = request
    try {
      await openKnownSession(ctx.sessions, id as SessionId, target => { ctx.uiWorkspace.openSession(target) }, request.signal)
    } catch (error) {
      if (error instanceof SessionNavigationError) throw new Error(t(error.code === 'not-ready' ? 'sessionListNotReady' : 'sessionNotListed'))
      throw error
    }
  }, [ctx, t])
  const form = usePageForm(ctx.get('configForms')?.get<Record<string, unknown>>(ENTRY))
  // 切换条交给四个页面自己渲染在页头里，助理页自带页头。
  // 页签用 SegmentedTabs，它渲染的是 .dt-tab，样式由 Mounted 注入的 client.css 提供。
  const switcher = page === 'assistant' ? undefined : <Switcher t={t} page={page} onPick={setPage}/>
  // 四个页面在 Mounted 里，不在 PanelProvider 下，所以 .dt- 样式得在这里注入一次。
  // 放在这里而不是各页面自己注入：只加载一份，页面组件不必关心样式来源。
  const body = advanced
    ? <><Button onClick={()=>setAdvanced(false)}>{t('task.backToTasks')}</Button><App t={t} openSession={openSession} deploymentForm={form} transport={transport}/></>
    : page === 'health' ? <HealthPage t={t} transport={transport} switcher={switcher}/>
    : page === 'cooking' ? <CookingPage t={t} transport={transport} switcher={switcher}/>
    : page === 'research' ? <ResearchPage t={t} transport={transport} switcher={switcher}/>
    : page === 'upstream' ? <UpstreamPage t={t} transport={transport} switcher={switcher}/>
    : page === 'meals' ? <MealsPage t={t} transport={transport} switcher={switcher}/>
    : page === 'tasks' ? <TaskPanel t={t} transport={transport} openSession={openSession} onSettings={()=>setAdvanced(true)} switcher={switcher}/>
    : <AssistantPage key={`assistant-${page}`} t={t} page={page} onPick={setPage} onOpen={openSession} transport={transport} onSettings={()=>setAdvanced(true)}/>
  return body
}

/** 面板内的主视图，顺序即切换条顺序。 */
export const PAGES = ['assistant', 'tasks', 'meals', 'cooking', 'health', 'research', 'upstream'] as const
type Page = typeof PAGES[number]
/** 主视图切换条：五个页面共用同一套原生页签，键盘左右可切换。 */
function Switcher({ t, page, onPick }: { t: T; page: Page; onPick: (page: Page) => void }) {
  return <SegmentedTabs<Page> label={t('pagesLabel')} value={page} onChange={onPick} className="dt-tabs"
    items={PAGES.map(value => ({ value, label: t(`panel.${value}`), id: `superagent-tab-${value}`, panelId: 'superagent-page' }))} />
}

/** 助理会话的 ID、执行器槽位快照、任务计数与最近任务，都是落地页一进来就要看的东西。 */
interface SlotSnapshot {
  max: number; used: number
  running: { ticketId: string; taskId?: string; title?: string }[]
  queued: { ticketId: string; taskId?: string; title?: string }[]
}
/** 备餐的自动规划计划；没配置时只有 `configured: false`。 */
interface PlanSchedule { configured: boolean; title?: string; nextAt?: string }

/** `{count} 天后` 这类相对天数；同一天显示「今天」，已过显示空。 */
function daysAhead(at: string): number | undefined {
  const when = Date.parse(at)
  if (!Number.isFinite(when)) return undefined
  const day = 24 * 60 * 60 * 1000
  return Math.round((new Date(when).setHours(12, 0, 0, 0) - new Date().setHours(12, 0, 0, 0)) / day)
}
/** 摘要里的 UUID 只留前 8 位：整串 ID 在列表上不可读，详情页才是查 ID 的地方。 */
const brief = (text: string) => text.replace(/[#*`>]/g, '')
  .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, match => match.slice(0, 8))
const timeOf = (value: string) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** 一行指标：数值在上，名字在下，三列并排。 */
function Figure({ value, label }: { value: ReactNode; label: string }) {
  return <div className="dt-home-figure"><span className="dt-home-figure-value">{value}</span><span className="dt-home-figure-label">{label}</span></div>
}

/**
 * 助理落地页：进来先看清「现在有没有在干活」，再决定去派活还是去处理待确认的结果。
 *
 * 不在这里自动跳转。宿主的 `main` 插槽一次只挂一个视图，自动跳转会立刻把面板顶掉，
 * 用户点「工作台」也回不来。让点击决定去向，是这套插槽下最稳的做法。
 */
function AssistantPage({ t, page, onPick, onOpen, transport, onSettings }: {
  t: T; page: Page; onPick: (page: Page) => void
  onOpen: (id: string) => Promise<void>; transport: ApiTransport; onSettings: () => void
}) {
  const call = useMemo(() => taskCaller(transport), [transport])
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [sessionId, setSessionId] = useState<string>()
  const [version, setVersion] = useState(0)
  useEffect(() => {
    void (async () => {
      try {
        const { sessionId: id } = await call<{ sessionId?: string }>('GET', 'assistant')
        setSessionId(id)
      } catch (error) { setFailure(error instanceof Error ? error.message : String(error)) }
    })()
  }, [call])
  // 槽位每 5 秒刷新一次，和任务面板的节奏一致：点开助理第一眼要能判断它有没有在干活。
  const { data: slots } = usePoll(() => call<SlotSnapshot>('GET', 'task-slots'), [call, version])
  const { data: tasks } = usePoll(() => call<TaskList>('GET', `tasks?limit=40`), [call, version])
  const { data: meals } = usePoll(() => call<MealsData>('GET', 'meals'), [call, version], 30_000)
  const { data: schedule } = usePoll(() => call<PlanSchedule>('GET', 'meals/schedule'), [call], 60_000)
  const running = slots?.running ?? []
  const recent = (tasks?.items ?? []).slice(0, 4)
  const week = weekOf(localDate())
  const planned = meals?.state.entries.filter(entry => weekOf(entry.date) === week).length ?? 0
  const needed = meals?.state.shopping.filter(item => item.week === week && item.status === 'needed').length ?? 0
  const ahead = schedule?.nextAt ? daysAhead(schedule.nextAt) : undefined
  /** 任务的确认/开始：和任务页同一条接口，成功后重新取一次快照。 */
  const act = async (task: TaskView, action: 'start' | 'confirm') => {
    if (busy) return
    setBusy(true); setFailure('')
    try {
      await call('POST', `tasks/${task.id}/${action}`, { requestId: crypto.randomUUID(), revision: task.revision })
      setVersion(value => value + 1)
    } catch (error) { setFailure(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  const open = (task: TaskView) => { if (task.sessionId) void onOpen(task.sessionId) }
  return <div className="dt-page">
    <div className="dt-column">
      <div className="dt-head">
        <Switcher t={t} page={page} onPick={onPick} />
        <div className="dt-toolbar"><Button variant="ghost" size="sm" icon={<Icon name="settings" size={14} />}
          onClick={onSettings}>{t('task.settings')}</Button></div>
      </div>

      <div className="dt-home">
        <header className="dt-home-head">
          <div className="dt-home-lead">
            <h1>{t('panel.assistantRole')}</h1>
            <p>{t('panel.assistantLead')}</p>
          </div>
          <div className="dt-home-actions">
            <Button variant="outline" icon={<Icon name="plus" size={14} />} onClick={() => onPick('tasks')}>{t('panel.newTask')}</Button>
            <Button variant="primary" icon={<Icon name="session" size={14} />} disabled={!sessionId}
              onClick={() => { if (sessionId) void onOpen(sessionId) }}>{t('panel.openAssistant')}</Button>
          </div>
        </header>
        {failure && <p className="dt-error" role="alert">{failure}</p>}

        <div className="dt-home-grid">
          <div className="dt-home-main">
            <section className="dt-card">
              <div className="dt-card-head">
                <h2 className="dt-card-title">{t('task.slots')}</h2>
                <span className="dt-card-count">{slots
                  ? t('task.slotsUsed', { used: running.length, max: slots.max })
                  : '—'}</span>
                <button type="button" className="dt-card-link" onClick={() => onPick('tasks')}>{t('panel.gotoTasks')} →</button>
              </div>
              {slots && slots.max > 0
                ? <div className="dt-slots">{Array.from({ length: Math.max(slots.max, running.length) }, (_, index) => {
                    const item = running[index]
                    return <div key={item?.ticketId ?? `free-${index}`} className="dt-slot" data-busy={item ? '1' : undefined}>
                      <span className="dt-slot-head"><Dot state={item ? 'ongoing' : 'idle'} />{t('panel.slotNo', { index: index + 1 })}</span>
                      <span className="dt-slot-name" title={item?.title ?? item?.ticketId}>{item ? (item.title ?? item.ticketId.slice(0, 8)) : t('task.slotsFree')}</span>
                      <span className="dt-slot-note">{item ? t('panel.slotBusy') : t('panel.slotIdle')}</span>
                    </div>
                  })}</div>
                : <Hint>{t('task.slotsOff')}</Hint>}
              <div className="dt-home-figures">
                <Figure value={tasks?.counts?.active ?? '—'} label={t('panel.countActive')} />
                <Figure value={tasks?.counts?.todo ?? '—'} label={t('panel.countTodo')} />
                <Figure value={tasks?.counts?.archived ?? '—'} label={t('task.bucket.archived')} />
              </div>
            </section>

            <section className="dt-card">
              <div className="dt-card-head">
                <h2 className="dt-card-title">{t('panel.nowRunning')}</h2>
                <span className="dt-card-count">{running.length}</span>
                {slots && slots.queued.length > 0 && <span className="dt-card-count">{t('task.queueCount', { count: slots.queued.length })}</span>}
                <button type="button" className="dt-card-link" disabled={busy} onClick={() => setVersion(value => value + 1)}>{t('panel.refresh')}</button>
              </div>
              {running.length
                ? <ul className="dt-plain-list">{running.map(item => <li key={item.ticketId} className="dt-line">
                    <span className="dt-line-text" title={item.title ?? item.ticketId}>{item.title ?? item.ticketId.slice(0, 8)}</span>
                  </li>)}</ul>
                : <div className="dt-home-empty">
                    <span className="dt-home-empty-icon"><Icon name="inbox" size={16} /></span>
                    <span className="dt-home-empty-title">{t('panel.emptyRunningTitle')}</span>
                    <p className="dt-home-empty-text">{t('panel.emptyRunningText')}</p>
                    <div className="dt-home-empty-actions">
                      <Button variant="primary" icon={<Icon name="session" size={14} />} disabled={!sessionId}
                        onClick={() => { if (sessionId) void onOpen(sessionId) }}>{t('panel.goDispatch')}</Button>
                      {tasks?.counts?.active ? <Button variant="outline" onClick={() => onPick('tasks')}>
                        {t('panel.viewActive', { count: tasks.counts.active })}</Button> : null}
                    </div>
                  </div>}
            </section>

            <section className="dt-card">
              <div className="dt-card-head">
                <h2 className="dt-card-title">{t('panel.recent')}</h2>
                <span className="dt-card-count">{recent.length}</span>
                <button type="button" className="dt-card-link" onClick={() => onPick('tasks')}>
                  {t('panel.viewAll', { count: (tasks?.counts?.active ?? 0) + (tasks?.counts?.todo ?? 0) })} →</button>
              </div>
              {recent.length ? <div>{recent.map(task => {
                const needs = task.label === 'needs-you', done = task.label === 'done'
                return <div key={task.id} className="dt-home-row">
                  <div className="dt-home-row-main">
                    <div className="dt-home-row-title">
                      {task.sessionId
                        ? <button type="button" className="dt-open" title={task.title} onClick={() => open(task)}>{task.title}</button>
                        : <span className="dt-row-label" title={task.title}>{task.title}</span>}
                    </div>
                    <div className="dt-home-row-meta"><time dateTime={task.updatedAt}>{timeOf(task.updatedAt)}</time></div>
                    {(task.question || task.summary) && <p className="dt-home-row-quote">{brief(task.question || task.summary)}</p>}
                  </div>
                  <div className="dt-home-row-side">
                    <Tag tone={needs ? 'warning' : done ? 'success' : 'neutral'}>{t(`task.label.${task.label}`)}</Tag>
                    {needs && <Button variant="outline" size="sm" disabled={busy} onClick={() => { void act(task, 'start') }}>{t('task.start')}</Button>}
                    {done && task.bucket === 'active' && <Button variant="outline" size="sm" disabled={busy}
                      onClick={() => { void act(task, 'confirm') }}>{t('task.confirmDone')}</Button>}
                  </div>
                </div>
              })}</div> : <Hint>{t('panel.noRecent')}</Hint>}
            </section>
          </div>

          <aside className="dt-home-side">
            <section className="dt-card">
              <h2 className="dt-card-title">{t('panel.nextPlan')}</h2>
              <div className="dt-next">
                <span className="dt-next-icon"><Icon name="calendar" size={15} /></span>
                <div className="dt-next-main">
                  <span className="dt-next-title">{schedule?.nextAt ? timeOf(schedule.nextAt) : t('panel.sunday')}</span>
                  <span className="dt-next-note">{schedule?.nextAt
                    ? (ahead === 0 ? t('panel.planToday') : t('panel.planInDays', { days: ahead ?? 0 }))
                    : t('panel.nextPlanHint')}</span>
                </div>
              </div>
            </section>

            <section className="dt-card">
              <div className="dt-card-head">
                <h2 className="dt-card-title">{t('panel.weekMeals')}</h2>
                <button type="button" className="dt-card-link" onClick={() => onPick('meals')}>{t('panel.gotoMeals')} →</button>
              </div>
              <div className="dt-home-figures">
                <Figure value={planned} label={t('panel.mealsPlanned')} />
                <Figure value={needed} label={t('panel.shoppingNeeded')} />
              </div>
              {planned === 0 && <p className="dt-home-empty-text">{t('panel.weekMealsEmpty')}</p>}
            </section>
          </aside>
        </div>
      </div>
    </div>
  </div>
}

export const inject = ['slots', 'locale', 'sessions', 'uiWorkspace', 'connection', 'layout', 'sidebarRight', 'sidebarRightTabs']

interface AssistantRightTab {
  mounted: { getSnapshot(): SessionId | undefined; subscribe(listener: () => void): () => void }
  openTab(kind: string): void
  isExpanded(): boolean
  toggleExpanded(): void
  openTabs: { getSnapshot(): readonly { sessionId: SessionId; kind: string }[]; subscribe(listener: () => void): () => void }
}
interface AssistantTabRegistry {
  register(definition: { id: string; kind: string; title: () => string; keepMounted?: boolean }): () => void
}
/** Registers the panel, sidebar icon, and Plugin Manager config view; `configForms` is optional (without it, machine settings are read-only). */
export function apply(ctx: ClientContext): void {
  installStyles()
  ctx.plugin(PresetVisibility)
  ctx.plugin(Chrome)
  const tHead = ctx.locale.bind(NS)
  const taskTransport = connectionTransport(ctx.connection.rpc)
  const taskConversation = (placement: 'hero' | 'header') => (props: { sessionId?: string }) => <TaskConversation placement={placement} sessionId={props.sessionId} t={ctx.locale.bind(NS)} transport={taskTransport} back={()=>{ctx.layout.selectPanel(PANEL_ID);window.dispatchEvent(new Event('superagent:board'))}}/>
  // 会话头部只挂一份：任务会话的操作由 TaskConversation 自己渲染，它里面的「返回任务」
  // 已经能回到看板。曾经还挂过一个「工作台」按钮，跳的是同一个面板、同一个页面，
  // 只是多发了条自定义事件——两个按钮做同一件事，删掉重复的那个。
  for (const name of ['conversation.session.header.actions', 'conversation.hero.options']) {
    const slots = ctx.slots as { inject(name:string, setup:()=>()=>void):()=>void; register(options:{name:string;id:string;order:number}, component:unknown):()=>void }
    const placement = name === 'conversation.hero.options' ? 'hero' : 'header'
    slots.inject(name,()=>slots.register({name,id:'superagent-task',order:-100},taskConversation(placement)))
  }
  ctx.effect(()=>{
    const open=()=>{if(/^#superagent\/tasks\/[a-f0-9-]{36}$/.test(window.location.hash)) ctx.layout.selectPanel(PANEL_ID)}
    window.addEventListener('hashchange',open)
    return ()=>window.removeEventListener('hashchange',open)
  },'superagent: task links')
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-superagent: dictionaries')
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('main', () => {
    const dispose=ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS, inject: () => ({}) },
      (props: { t: T }) => <Mounted ctx={ctx} t={props.t} />)
    if(/^#superagent\/tasks\/[a-f0-9-]{36}$/.test(window.location.hash)) ctx.layout.selectPanel(PANEL_ID)
    return dispose
  })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 10, label: () => t('panel'), locale: NS }, HammerIcon))
  const statusCall = taskCaller(taskTransport)
  let assistantSession: string | undefined
  const assistantId = async (): Promise<string | undefined> => {
    if (assistantSession === undefined) assistantSession = (await statusCall<{ sessionId?: string }>('GET', 'assistant')).sessionId ?? ''
    return assistantSession || undefined
  }
  const openAssistant = async () => {
    const sessionId = await assistantId()
    if (!sessionId) throw new Error(t('panel.assistantHint'))
    try {
      await openKnownSession(ctx.sessions, sessionId as SessionId, target => { ctx.uiWorkspace.openSession(target) }, new AbortController().signal)
    } catch (error) {
      if (error instanceof SessionNavigationError) throw new Error(t(error.code === 'not-ready' ? 'sessionListNotReady' : 'sessionNotListed'))
      throw error
    }
  }
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: ASSISTANT_ENTRY_ID, order: 11, label: () => t('panel.assistantEntry'), locale: NS }, AssistantEntryIcon))
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: ASSISTANT_PANEL_ID, locale: NS, inject: () => ({}) },
    (props: { t: T }) => <AssistantEntryPanel t={props.t} call={taskCaller(taskTransport)} openAssistant={openAssistant} />))
  const openTask = (task: TaskView) => {
    if (task.sessionId) void openKnownSession(ctx.sessions, task.sessionId as SessionId, target => { ctx.uiWorkspace.openSession(target) }, new AbortController().signal)
    else { ctx.layout.selectPanel(PANEL_ID); window.dispatchEvent(new CustomEvent('superagent:page', { detail: 'tasks' })) }
  }
  const openAll = () => { ctx.layout.selectPanel(PANEL_ID); window.dispatchEvent(new CustomEvent('superagent:page', { detail: 'tasks' })) }
  const mountedStatus = new Set<string>()
  const setupStatusTab = (scope: Context) => {
  const services = scope as unknown as { sidebarRight?: AssistantRightTab; sidebarRightTabs?: AssistantTabRegistry; get?: (name: string) => unknown }
  const right = services.sidebarRight ?? services.get?.('sidebarRight') as AssistantRightTab | undefined
  const tabs = services.sidebarRightTabs ?? services.get?.('sidebarRightTabs') as AssistantTabRegistry | undefined
  if (right && tabs) {
    scope.effect(() => tabs.register({ id: STATUS_TAB_ID, kind: STATUS_KIND, title: () => t('assistantStatus.tab'), keepMounted: true }), 'dsh-superagent: assistant status tab')
    const rightSlots = scope.slots as unknown as {
      inject(name: string, setup: () => () => void): () => void
      register(options: Record<string, unknown>, component: unknown): () => void
    }
    rightSlots.inject('sidebar.right.pane.tab', () => rightSlots.register({
      name: 'sidebar.right.pane.tab', key: STATUS_TAB_ID, locale: NS, inject: (sessionId: SessionId) => ({ sid: sessionId, t, call: statusCall, openTask, openAll }),
    }, StatusTab))
    scope.effect(() => {
      let opening = false
      let disposed = false
      let retry: ReturnType<typeof setTimeout> | undefined
      const sync = () => {
        if (opening || disposed) return
        const sid = right.mounted.getSnapshot()
        if (!sid) return
        if (assistantSession === undefined) {
          void assistantId().then(id => { if (!disposed && id && right.mounted.getSnapshot() === id) sync() }).catch(() => {})
          return
        }
        if (!assistantSession || sid !== assistantSession) return
        if (mountedStatus.has(sid)) return
        const has = right.openTabs.getSnapshot().some(tab => tab.sessionId === sid && tab.kind === STATUS_KIND)
        if (has) { mountedStatus.add(sid); return }
        opening = true
        try {
          right.openTab(STATUS_KIND)
          mountedStatus.add(sid)
        } catch {
          // The seat has not adopted this Session's store yet; retry after it commits.
          retry = setTimeout(sync, 150)
        } finally { opening = false }
      }
      const unsubscribe = right.mounted.subscribe(sync)
      const unsubscribeTabs = right.openTabs.subscribe(sync)
      void assistantId().then(() => sync()).catch(() => {})
      sync()
      return () => { disposed = true; if (retry !== undefined) clearTimeout(retry); unsubscribe(); unsubscribeTabs() }
    }, 'dsh-superagent: assistant status auto-open')
  }
  }
  setupStatusTab(ctx)
  ctx.slots.inject('plugins.row.config', () => ctx.slots.register({ name: 'plugins.row.config', key: `${ENTRY}#${ENTRY}`, locale: NS },
    (props: PluginConfigViewProps & { t: T }) => <PluginConfig t={props.t} view={props.view} form={props.form} />))
}
