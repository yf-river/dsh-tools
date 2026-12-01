/**
 * 深度研究：一个主题列表、一条新建入口、一个报告详情。
 *
 * 这个页面取代了原先的 `/research` 斜杠命令。命令的问题不在能力，而在反馈：
 * 它只有一行返回值，之后两三分钟里会话静默，用户无法判断是在跑还是卡住了。
 * 这里把状态直接铺成列表——进行中的任务显示阶段与已查条数，完成的显示耗时与字数。
 *
 * 报告在详情里按 Markdown 渲染。列表每 3 秒轮询一次；有任务在跑时轮询更快，
 * 因为那时用户正在盯着看进度。
 */
import { useMemo, useState, type ReactNode } from 'react'
import { CookingMarkdown } from './cooking-markdown.tsx'
import { Button, Icon, Input, Sheet, Tag } from './controls.tsx'
import { usePoll } from './api.ts'
import type { T } from './text.ts'
import { taskCaller, type ApiTransport } from './task-api.ts'
import type { ResearchDetail, ResearchRow } from '../app/research/model.ts'

/** 阶段名称的人话对照。 */
const PHASE_LABEL: Record<string, string> = {
  planning: '规划子问题',
  searching: '多路检索',
  fetching: '读取正文',
  writing: '撰写报告',
  done: '已结束',
}

/** 耗时显示：`1分23秒` / `12秒`。 */
function duration(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}秒`
  return `${Math.floor(seconds / 60)}分${seconds % 60}秒`
}

/** 状态标签：进行中带阶段，已完成带耗时与字数，失败带原因。重复标题靠这一行区分。 */
function StatusTag({ row, t }: { row: ResearchRow; t: T }) {
  if (row.status === 'running') return <Tag tone="info">{t('research.statusRunning')} · {PHASE_LABEL[row.phase] ?? row.phase}</Tag>
  if (row.status === 'completed') return <Tag tone="success">{t('research.statusDone')}</Tag>
  return <Tag tone="danger">{t('research.statusFailed')}</Tag>
}

/** 同一主题常被反复跑：列表里光看标题分不出是哪一次，补一行区别信息。 */
function whenRun(row: ResearchRow): string {
  const at = new Date(row.createdAt)
  if (Number.isNaN(at.getTime())) return ''
  return at.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/**
 * 报告正文。
 *
 * 复用菜谱那套 `CookingMarkdown`：它已经处理标题分级、列表、围栏代码与行内
 * 加粗/代码/链接，正是研究报告需要的；自写一份只会漏掉其中几项（表格与行内
 * 样式就是这么丢的）。
 */
function ReportBody({ text }: { text: string }) {
  return <div className="dt-report"><CookingMarkdown text={text}/></div>
}

/** 深度研究页面。 */
export function ResearchPage({ t, transport, switcher }: { t: T; transport: ApiTransport; switcher?: ReactNode }) {
  // 这个页面挂在 Mounted 下、不在 PanelProvider 里，所以用 taskCaller 自己构造。
  const call = useMemo(() => taskCaller(transport), [transport])
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [opened, setOpened] = useState<string>()

  const { data: rows, error, reload } = usePoll(() => call<ResearchRow[]>('GET', 'research'), [], 3000)
  const list = rows ?? []
  const running = list.some(row => row.status === 'running')

  const start = async () => {
    const value = topic.trim()
    if (value === '') return
    setBusy(true); setFailure('')
    try {
      await call<ResearchRow>('POST', 'research', { topic: value })
      setTopic('')
      await reload()
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error))
    } finally { setBusy(false) }
  }

  return <div className="dt-page">
    <div className="dt-column">
      {switcher}
      <div className="dt-headrow">
        <div className="dt-headrow-titles">
          <h2 className="dt-status-title">{t('research.title')}</h2>
          <p className="dt-hint">{running ? t('research.running') : t('research.hint')}</p>
        </div>
      </div>

      {/* 新建：一个输入框加一个按钮，回车也能提交。 */}
      <div className="dt-research-new">
        <Input placeholder={t('research.placeholder')} value={topic} disabled={busy || running}
          onChange={event => setTopic(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') void start() }}/>
        <Button variant="primary" icon={<Icon name="plus" size={14}/>} disabled={busy || running || topic.trim() === ''}
          onClick={() => void start()}>{running ? t('research.busy') : t('research.start')}</Button>
      </div>

      {failure !== '' && <p role="alert" className="dt-banner dt-danger">{failure}</p>}
      {error && <p role="alert" className="dt-error">{error.message}</p>}

      {list.length === 0 && !error && <div className="dt-empty">
        <Icon name="search" size={24}/>
        <p className="dt-empty-title">{t('research.emptyTitle')}</p>
        <p className="dt-hint">{t('research.emptyHint')}</p>
      </div>}

      {list.length > 0 && <ul className="dt-research-list">
        {list.map(row => <li key={row.id}>
          <button type="button" className="dt-research-row" data-status={row.status} onClick={() => setOpened(row.id)}>
            <span className="dt-research-row-head">
              <span className="dt-research-topic">{row.topic}</span>
              <StatusTag row={row} t={t}/>
            </span>
            {row.status === 'running'
              ? <span className="dt-research-detail">{row.detail}</span>
              : row.status === 'failed'
                ? <span className="dt-research-detail dt-danger-text">{row.error || t('research.failed')}</span>
                : <span className="dt-research-detail">{t('research.reportReady', { chars: row.reportChars })}</span>}
            <span className="dt-research-foot">
              <span className="dt-row-meta">{t('research.runAt', { at: whenRun(row) })}</span>
              <span className="dt-row-meta">{duration(row.elapsedMs)}</span>
              {row.status === 'completed' && <>
                <span className="dt-row-meta">{t('research.queried', { count: row.searches })}</span>
                {/* 检索默认用搜索结果自带的摘要，只有需要精读时才逐篇抓正文；
                    0 篇是正常路径，显示出来只会让人以为抓取失败。 */}
                {row.sources > 0 && <span className="dt-row-meta">{t('research.pageCount', { count: row.sources })}</span>}
              </>}
            </span>
          </button>
        </li>)}
      </ul>}
    </div>

    {opened !== undefined && <ResearchDetailSheet id={opened} call={call} onClose={() => setOpened(undefined)} t={t}/>}
  </div>
}

/** 报告详情抽屉。打开时才拉正文：列表里不带几万字符的报告。 */
function ResearchDetailSheet({ id, call, onClose, t }: {
  id: string
  call: ReturnType<typeof taskCaller>
  onClose: () => void
  t: T
}) {
  const { data, error } = usePoll(() => call<ResearchDetail>('GET', `research/${id}`), [id, call], 5000)
  return <Sheet title={data?.topic ?? t('research.detail')} onClose={onClose} width={1180} resizable
    footer={<Button variant="outline" onClick={onClose}>{t('meals.close')}</Button>}
    description={data ? t('research.metrics', { searches: data.searches, sources: data.sources, chars: data.reportChars }) : undefined}>
    {error && <p role="alert" className="dt-error">{error.message}</p>}
    {!data && !error && <p className="dt-hint">{t('research.loading')}</p>}
    {data && data.report === '' && <p className="dt-hint">{t('research.noReport')}</p>}
    {data && data.report !== '' && <ReportBody text={data.report}/>}
  </Sheet>
}
