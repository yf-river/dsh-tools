/** 助理会话入口与对话旁的状态栏，复用同一个原生 DSH 会话与任务数据。 */
import { useEffect, useMemo, useState } from 'react'
import { usePoll } from './api.ts'
import { taskCaller, type ApiTransport } from './task-api.ts'
import type { TaskList, TaskView } from '../app/task-model.ts'
import type { T } from './text.ts'

export const ASSISTANT_ENTRY_ID = 'dsh-superagent-assistant'
export const STATUS_TAB_ID = 'dsh-superagent-status'
export const STATUS_KIND = 'superagent-status'

type TaskCall = ReturnType<typeof taskCaller>

/** 侧栏“助理会话”入口的承载面板：打开已有助理会话后由宿主切回对话；会话尚未列出时提供重试。 */
export function AssistantEntryPanel({ t, call, openAssistant }: { t: T; call: TaskCall; openAssistant: () => Promise<void> }) {
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(true)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let cancelled = false
    setBusy(true); setFailure('')
    void (async () => {
      try {
        await openAssistant()
      } catch (error) {
        if (!cancelled) setFailure(error instanceof Error ? error.message : String(error))
      } finally {
        if (!cancelled) setBusy(false)
      }
    })()
    return () => { cancelled = true }
  }, [call, openAssistant, version])
  return <div className="dt-assistant-entry" role="status">
    {busy && <p className="dt-hint">{t('assistantEntry.loading')}</p>}
    {failure && <>
      <p className="dt-error" role="alert">{failure}</p>
      <button type="button" className="dt-textlink" onClick={() => setVersion(value => value + 1)}>{t('assistantEntry.retry')}</button>
    </>}
  </div>
}

/** 把任务按“进行中 / 需要你 / 最近完成”分组；数据与任务页同源。 */
export function groupTasks(items: readonly TaskView[]) {
  const running = items.filter(task => task.bucket === 'active' && task.label !== 'needs-you' && task.label !== 'done')
  const needsYou = items.filter(task => task.label === 'needs-you' || (task.label === 'done' && task.bucket === 'active'))
  const recent = items.filter(task => task.bucket === 'archived').slice(0, 5)
  return { running, needsYou, recent }
}

/** 助理会话右侧的轻量状态栏：只展示分组与跳转，编辑和筛选留在工作台。 */
export function StatusPanel({ t, call, sessionId, openTask, openAll }: {
  t: T; call: TaskCall; sessionId: string
  openTask: (task: TaskView) => void; openAll: () => void
}) {
  const { data, error, reload } = usePoll(() => call<TaskList>('GET', 'tasks?includeArchived=1&limit=200'), [call, sessionId])
  const groups = useMemo(() => groupTasks(data?.items ?? []), [data])
  const rows = [
    { key: 'running', label: t('assistantStatus.running'), tasks: groups.running },
    { key: 'needs-you', label: t('assistantStatus.needsYou'), tasks: groups.needsYou },
    { key: 'recent', label: t('assistantStatus.recent'), tasks: groups.recent },
  ] as const
  const total = rows.reduce((sum, group) => sum + group.tasks.length, 0)
  return <div className="dt-sastatus" data-superagent-status="">
    <div className="dt-sastatus-head">
      <span className="dt-sastatus-heading">{t('assistantStatus.tab')}</span>
      <button type="button" className="dt-textlink" onClick={openAll}>{t('assistantStatus.all')}</button>
    </div>
    {error && <p className="dt-error" role="alert">{error.message}
      <button type="button" className="dt-textlink" onClick={() => { void reload() }}>{t('task.refresh')}</button></p>}
    {!data && !error && <p className="dt-hint">{t('loading')}</p>}
    {data && total === 0 && <p className="dt-hint">{t('assistantStatus.empty')}</p>}
    {rows.map(group => group.tasks.length === 0 ? null : <section className="dt-sastatus-group" key={group.key} aria-label={group.label}>
      <h3 className="dt-sastatus-grouptitle">{group.label}<span className="dt-sastatus-count">{group.tasks.length}</span></h3>
      <ul className="dt-sastatus-list">
        {group.tasks.map(task => <li key={task.id}>
          <button type="button" className="dt-sastatus-row" onClick={() => openTask(task)} title={task.title}>
            <span className="dt-sastatus-title">{task.title}</span>
            <span className="dt-sastatus-detail">{task.question || task.summary || t(`task.label.${task.label}`)}</span>
          </button>
        </li>)}
      </ul>
    </section>)}
  </div>
}

/** 右侧栏标签页主体：props 由 sidebar.right.pane.tab 注入。 */
export function StatusTab(props: { t: T; call: TaskCall; sid?: string; sessionId?: string; openTask: (task: TaskView) => void; openAll: () => void }) {
  return <StatusPanel t={props.t} call={props.call} sessionId={props.sid || props.sessionId || ''} openTask={props.openTask} openAll={props.openAll} />
}

export type { ApiTransport }
