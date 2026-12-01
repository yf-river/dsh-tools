/**
 * 身体数据：当前指标、体检报告、版本记录三个子页。
 *
 * 数据是一份文档（`HealthState`），指标按类别分组；日常四项（身高/体重/BMI/脉搏）
 * 单独提到顶部，其余按科室列出。报告的上传与解析依赖智能体，这里只保留入口与列表。
 *
 * 版式走 `.dt-` 类与 `--dsw-alias-*` token：日常卡片 `.dt-statcard`、趋势 `.dt-trend-*`、
 * 指标行复用 `.dt-row`。红绿一律取 state token，不写死。
 */
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, DisclosureRow, Field, Icon, Input, Select, Sheet } from './controls.tsx'
import { usePoll } from './api.ts'
import type { T } from './text.ts'
import { taskCaller, type ApiTransport } from './task-api.ts'
import {
  calculateBMI, categoryRank, currentMetrics, isAbnormal, metricKey, metricSeries,
  type HealthObservation, type HealthState, type MetricSeries,
} from '../app/health/model.ts'

const TABS = ['overview', 'reports', 'revisions'] as const
/**
 * 日常四项。导入的体检数据没有 code，所以按名称匹配；手填的数据也能对上。
 */
const DAILY = [
  { codes: ['height', '身高'], key: 'height' },
  { codes: ['weight', '体重'], key: 'weight' },
  { codes: ['bmi', 'BMI', '体重指数'], key: 'bmi' },
  { codes: ['脉搏', '心率', 'resting_heart_rate'], key: 'pulse' },
] as const

/** 日期显示：`11月16日`。 */
const dayLabel = (value: string) => value ? new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(new Date(`${value.slice(0, 10)}T12:00:00`)) : ''

/** 一行指标：名称、参考范围、上次值+变化、迷你折线、当前值。 */
function MetricRow({ item, series, t, onOpen }: { item: HealthObservation; series?: MetricSeries; t: T; onOpen: () => void }) {
  const abnormal = isAbnormal(item)
  const previous = series && series.points.length > 1 ? series.points.at(-2) : undefined
  return <button type="button" className="dt-metric" data-abnormal={abnormal || undefined} onClick={onOpen}>
    <span className="dt-metric-main">
      <span className="dt-metric-name">
        {/* 有趋势时用序列的完整名：单期记录的名字常被机构截断（「嗜酸性粒细胞百分」）。 */}
        {series?.name ?? item.name}
        {!series && item.originalName && item.originalName !== item.name && <span className="dt-hint"> {item.originalName}</span>}
      </span>
      {item.referenceRange && <span className="dt-row-meta">{t('health.reference')} {item.referenceRange}</span>}
      {previous && <span className="dt-row-meta">
        {dayLabel(previous.observedAt)} {previous.value}{previous.unit}
        {series?.delta !== undefined && series.delta !== 0 && <span className={series.delta > 0 ? 'dt-trend-up' : 'dt-trend-down'}>
          {series.delta > 0 ? '↑' : '↓'}{Math.abs(series.delta)}{series.deltaPercent !== undefined ? `（${series.deltaPercent > 0 ? '+' : ''}${series.deltaPercent}%）` : ''}
        </span>}
      </span>}
      {/* 有多期读数时给出迷你折线，趋势一眼看得出。 */}
      {series && series.points.length > 1 && <Sparkline series={series}/>}
    </span>
    <span className="dt-metric-value">
      <span className="dt-metric-number" data-abnormal={abnormal || undefined}>{item.value}{item.unit && <span className="dt-statcard-unit">{item.unit}</span>}</span>
      {abnormal && <span className="dt-metric-abnormal"><Icon name="alert" size={11}/>{item.abnormal || t('health.abnormal')}</span>}
    </span>
  </button>
}

/**
 * 趋势图：一条折线加数据点。
 *
 * 只画数值型的期数；少于两期时不画——单点连不成趋势。
 * 用 SVG 而不是引入图表库：这里最多十几个点，库的体积换不来什么。
 */
function TrendChart({ series, t }: { series: MetricSeries; t: T }) {
  const points = series.points
    .map(point => ({ ...point, number: Number(point.value) }))
    .filter(point => Number.isFinite(point.number))
  if (points.length < 2) return <p className="dt-hint">{t('health.trendNeedsTwo')}</p>

  // 留出上边距放数值标签、下边距放日期，右边也别让文字出框。
  const width = 320, height = 110, pad = 28
  const values = points.map(point => point.number)
  const min = Math.min(...values), max = Math.max(...values)
  const span = max - min || 1
  const x = (index: number) => pad + (width - pad * 2) * (points.length === 1 ? 0.5 : index / (points.length - 1))
  const y = (value: number) => height - pad - (height - pad - 14) * ((value - min) / span)
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(point.number).toFixed(1)}`).join(' ')

  return <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label={series.name}>
    <path className="dt-trend-stroke" d={path} strokeLinejoin="round"/>
    {points.map((point, index) => <g key={`${point.observedAt}-${index}`}>
      <circle cx={x(index)} cy={y(point.number)} r="3.5" className={point.abnormal ? 'dt-trend-point-abnormal' : 'dt-trend-point'}/>
      <text x={Math.min(Math.max(x(index), 18), width - 18)} y={y(point.number) - 8} textAnchor="middle"
        className="dt-trend-label">{point.value}</text>
      <text x={Math.min(Math.max(x(index), 18), width - 18)} y={height - 6} textAnchor="middle"
        className="dt-trend-label">{dayLabel(point.observedAt)}</text>
    </g>)}
  </svg>
}

/** 迷你折线：列表行里的一眼趋势，不占地方。 */
function Sparkline({ series }: { series: MetricSeries }) {
  const points = series.points.map(point => Number(point.value)).filter(value => Number.isFinite(value))
  if (points.length < 2) return null
  const min = Math.min(...points), max = Math.max(...points), span = max - min || 1
  const width = 48, height = 16
  const path = points.map((value, index) => `${index === 0 ? 'M' : 'L'}${(width * index / (points.length - 1)).toFixed(1)},${(height - 1 - (height - 2) * ((value - min) / span)).toFixed(1)}`).join(' ')
  const rising = points.at(-1)! > points[0]!
  // 上升琥珀、下降绿色：两个都是语义色，跟随主题。
  return <svg viewBox={`0 0 ${width} ${height}`} className={rising ? 'dt-spark dt-trend-up' : 'dt-spark dt-trend-down'} aria-hidden="true">
    <path d={path} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
}

/** 顶部日常卡片：一个指标一格，数字大字突出，单位小字。 */
function DailyCard({ label, value, unit, hint, onClick }: { label: string; value: string; unit: string; hint?: string; onClick?: () => void }) {
  const body = <>
    <span className="dt-statcard-label">{label}</span>
    <span className="dt-statcard-value">{value}{unit && <span className="dt-statcard-unit">{unit}</span>}</span>
    {hint && <span className="dt-statcard-hint">{hint}</span>}
  </>
  return onClick
    ? <button type="button" className="dt-statcard" onClick={onClick}>{body}</button>
    : <div className="dt-statcard">{body}</div>
}

/**
 * 身体数据页。
 *
 * `switcher` 由入口注入，与其他页签落在同一套样式里。
 */
export function HealthPage({ t, transport, switcher }: { t: T; transport: ApiTransport; switcher?: ReactNode }) {
  const call = useMemo(() => taskCaller(transport), [transport])
  const [tab, setTab] = useState<(typeof TABS)[number]>('overview')
  const [category, setCategory] = useState(''), [search, setSearch] = useState(''), [onlyAbnormal, setOnlyAbnormal] = useState(false)
  const [editing, setEditing] = useState<Partial<HealthObservation>>(), [profiling, setProfiling] = useState(false)
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState('')
  const [uploading, setUploading] = useState(false), [notice, setNotice] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const { data, error, reload } = usePoll(() => call<{ revision: number; state: HealthState }>('GET', 'health'), [call])
  /** 改编辑中的指标：函数式更新，连续填写时不会互相覆盖。 */
  const patch = (next: Partial<HealthObservation>) => setEditing(current => ({ ...current, ...next }))

  const state = data?.state
  // 写入用的 revision：连续录入时 data 还没刷新，用最近一次写入返回的版本，避免互相覆盖。
  const [latest, setLatest] = useState<number>()
  const current = () => latest ?? data?.revision
  const run = async (command: Record<string, unknown>) => {
    setBusy(true); setFailure('')
    try {
      const next = await call<{ revision: number }>('POST', 'health/actions', { ...command, revision: current() })
      setLatest(next.revision); await reload(); return true
    }
    catch (error) { setFailure(error instanceof Error ? error.message : String(error)); await reload(); return false }
    finally { setBusy(false) }
  }

  /**
   * 上传一份体检报告：读成 base64 交给服务端，解析完直接切到「体检报告」页。
   *
   * OCR 在服务端跑，页面上只显示一个进行中的提示；失败时把原因留在错误条里。
   */
  const upload = async (file: File) => {
    setUploading(true); setFailure('')
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
        reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'))
        reader.readAsDataURL(file)
      })
      const saved = await call<{ duplicate?: boolean }>('POST', 'health/report', { name: file.name, data })
      setLatest(undefined)   // 新报告会改 revision，丢掉旧缓存
      await reload()
      setTab('reports')
      // 同一份文件再传一次不算错，但要告诉用户为什么列表没变。
      setNotice(saved.duplicate ? t('health.uploadDuplicate', { name: file.name }) : t('health.uploadDone', { name: file.name }))
    } catch (error) { setFailure(error instanceof Error ? error.message : String(error)) }
    finally { setUploading(false) }
  }

  const all = state ? currentMetrics(state) : []
  // 按归一化名索引趋势：两份报告的写法不同，靠 metricKey 并到一起。
  const seriesOf = new Map<string, MetricSeries>((state ? metricSeries(state) : []).map(item => [metricKey(item.name), item]))
  const trendOf = (name: string) => seriesOf.get(metricKey(name))
  const categories = [...new Set(all.map(item => item.category))].sort((a, b) => categoryRank(a) - categoryRank(b) || a.localeCompare(b, 'zh'))
  const active = category && categories.includes(category) ? category : (categories.includes('一般检查') ? '一般检查' : categories[0] ?? '')
  const visible = all.filter(item => (!active || item.category === active)
    && (!onlyAbnormal || isAbnormal(item))
    && `${item.name} ${item.code} ${item.category}`.toLowerCase().includes(search.toLowerCase()))
  // 导入的报告没有 code，按名称兜底；否则明明有身高体重却算不出 BMI。
  const pick = (codes: string[]) => state?.observations.find(item => state.current.includes(item.id)
    && (codes.includes(item.code) || codes.includes(item.name)))
  const bmi = state ? calculateBMI(pick(['height', '身高']), pick(['weight', '体重'])) : null
  const pressure = {
    systolic: state?.observations.find(item => item.code === 'systolic_pressure' && state.current.includes(item.id)),
    diastolic: state?.observations.find(item => item.code === 'diastolic_pressure' && state.current.includes(item.id)),
  }
  const person = [state?.profile.name, state?.profile.sex].filter(Boolean).join(' · ')

  const head = (title: string, hint?: string, action?: ReactNode) => <div className="dt-headrow">
    <div className="dt-headrow-titles">
      <h2 className="dt-status-title">{title}</h2>
      {hint && <p className="dt-hint">{hint}</p>}
    </div>
    {action && <div className="dt-toolbar">{action}</div>}
  </div>

  return <div className="dt-page">
    <div className="dt-column">
      <div className="dt-headrow">
        <div className="dt-headrow-titles">{switcher}</div>
        <div className="dt-toolbar">
          <Button size="sm" variant="ghost" icon={<Icon name="settings" size={14}/>}
            onClick={() => setProfiling(true)}>{t('health.editProfile')}</Button>
          <Button size="sm" variant="primary" icon={<Icon name="plus" size={14}/>} disabled={busy}
            onClick={() => setEditing({ source: 'manual', status: 'current' })}>{t('health.record')}</Button>
        </div>
      </div>

      {/* 三个子页 */}
      <nav className="dt-subtabs" role="tablist" aria-label={t('health.title')}>
        {TABS.map(value => <button key={value} type="button" role="tab" className="dt-subtab" aria-selected={tab === value}
          onClick={() => setTab(value)}>{t(`health.tab.${value}`)}</button>)}
      </nav>

      {failure && <p role="alert" className="dt-banner dt-danger">{failure}</p>}
      {notice && <p role="status" className="dt-banner">{notice}</p>}
      {error && <p role="alert" className="dt-error">{error.message}</p>}
      {!state && !error && <p role="status" className="dt-hint">{t('health.loading')}</p>}

      {state && tab === 'overview' && <>
        {head(t('health.title'), person || t('health.profileIncomplete'))}

        {all.length === 0
          ? <div className="dt-empty">
              <Icon name="calendar" size={24}/>
              <p className="dt-empty-title">{t('health.emptyTitle')}</p>
              <p className="dt-hint">{t('health.emptyHint')}</p>
              <Button variant="primary" icon={<Icon name="plus" size={14}/>}
                onClick={() => setEditing({ source: 'manual', status: 'current' })}>{t('health.record')}</Button>
            </div>
          : <>
              {/* 日常四项：身高/体重/BMI/脉搏 加上血压。用更窄的 statgrid，一排放得下 5 个。 */}
              <section aria-label={t('health.daily')} className="dt-statgrid">
                {DAILY.map(spec => {
                  if (spec.key === 'bmi') return <DailyCard key="bmi" label={t('health.bmi')} value={bmi ? bmi.value.toFixed(1) : '—'}
                    unit={bmi ? bmi.unit : ''} hint={bmi ? undefined : t('health.bmiMissing')}/>
                  const item = all.find(entry => (spec.codes as readonly string[]).includes(entry.code)
                    || (spec.codes as readonly string[]).includes(entry.name))
                  if (!item) return null
                  return <DailyCard key={spec.key} label={t(`health.${spec.key}`)} value={item.value} unit={item.unit}
                    onClick={() => setEditing(item)}/>
                })}
                {(pressure.systolic || pressure.diastolic) && <DailyCard label={t('health.pressure')}
                  value={`${pressure.systolic?.value || '—'}/${pressure.diastolic?.value || '—'}`}
                  unit={pressure.systolic?.unit || 'mmHg'}/>}
              </section>

              <section className="dt-section">
                <div className="dt-headrow">
                  <div className="dt-headrow-titles">
                    <h3 className="dt-status-title">{active || t('health.allMetrics')}</h3>
                    <p className="dt-hint">{t('health.itemCount', { count: visible.length })}</p>
                  </div>
                  <div className="dt-filters">
                    <div className="dt-search">
                      <Input icon={<Icon name="search" size={14}/>} type="search" aria-label={t('health.search')}
                        placeholder={t('health.searchPlaceholder')} value={search}
                        onChange={event => setSearch(event.target.value)}/>
                    </div>
                    <Button variant={onlyAbnormal ? 'primary' : 'outline'} size="sm" aria-pressed={onlyAbnormal}
                      icon={<Icon name="alert" size={14}/>} onClick={() => setOnlyAbnormal(!onlyAbnormal)}>{t('health.onlyAbnormal')}</Button>
                  </div>
                </div>

                <div className="dt-settings">
                  <nav aria-label={t('health.category')} className="dt-settings-nav">
                    {['', ...categories].map(item => <button key={item || 'all'} type="button" className="dt-nav-item"
                      aria-current={active === item ? 'true' : undefined} onClick={() => setCategory(item)}>
                      <span className="dt-ellipsis">{item || t('health.allMetrics')}</span>
                      <small>{all.filter(entry => !item || entry.category === item).length}</small>
                    </button>)}
                  </nav>
                  {/* 指标行自己带下边框，所以这里不给 gap：相邻行贴在一起才像一张表。 */}
                  <div>
                    {visible.map(item => <MetricRow key={item.id} item={item}
                      series={trendOf(item.name)} t={t} onOpen={() => setEditing(item)}/>)}
                    {visible.length === 0 && <p className="dt-hint">{t('health.noMatch')}</p>}
                  </div>
                </div>
              </section>
            </>}

        {state.reports.length > 0 && <section className="dt-section">
          <div className="dt-headrow">
            <div className="dt-headrow-titles">
              <p className="dt-hint">{t('health.recentReport')}</p>
              <h3 className="dt-row-title">{state.reports.at(-1)!.filename}</h3>
            </div>
            <Button size="sm" variant="outline" onClick={() => setTab('reports')}>{t('health.readAnalysis')}</Button>
          </div>
        </section>}
      </>}

      {state && tab === 'reports' && <>
        {head(t('health.tab.reports'), t('health.reportHint'),
          <>
            {uploading && <span className="dt-hint">{t('health.uploading')}</span>}
            <Button variant="outline" disabled={uploading} icon={<Icon name="pull" size={14}/>}
              onClick={() => fileInput.current?.click()}>{t('health.upload')}</Button>
            <input ref={fileInput} type="file" accept="application/pdf,.pdf" hidden
              aria-label={t('health.upload')} onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = '' }}/>
          </>)}
        {state.reports.length === 0
          ? <p className="dt-hint">{t('health.emptyReports')}</p>
          : <div className="dt-part">{state.reports.map(report => <ReportRow key={report.id} report={report} t={t}/>)}</div>}
      </>}

      {state && tab === 'revisions' && <>
        {head(t('health.tab.revisions'), t('health.revisionHint'),
          <span className="dt-tag" data-tone="neutral">{t('health.currentRevision', { revision: String(data?.revision ?? 0) })}</span>)}
        {state.revisions.length === 0
          ? <p className="dt-hint">{t('health.emptyRevisions')}</p>
          : <div className="dt-part">{state.revisions.toReversed().map(revision => <div key={revision.revision} className="dt-event">
              <div className="dt-headrow">
                <div className="dt-headrow-titles">
                  <p className="dt-row-title">{t('health.revisionVersion', { revision: String(revision.revision) })}</p>
                  <p className="dt-row-meta">{revision.reason} · {dayLabel(revision.createdAt)} · {t('health.revisionMetrics', { count: String(revision.observations.length) })}</p>
                </div>
                <Button size="sm" variant="outline" icon={<Icon name="history" size={14}/>}
                  disabled={busy || revision.revision === data?.revision}
                  onClick={() => { void run({ action: 'restore', target: revision.revision }) }}>{t('health.restore')}</Button>
              </div>
            </div>)}</div>}
      </>}
    </div>

    {/* 指标编辑抽屉 */}
    {editing && <Sheet title={editing.id ? t('health.editMetric') : t('health.record')} width={640}
      onClose={() => setEditing(undefined)} disabled={busy}
      footer={<>
        <span className="dt-sheet-foot-lead">{editing.id && <Button variant="ghost" disabled={busy}
          icon={<Icon name="trash" size={14}/>}
          onClick={async () => { if (await run({ action: 'observation_remove', id: editing.id })) setEditing(undefined) }}>{t('health.remove')}</Button>}</span>
        <Button disabled={busy} onClick={() => setEditing(undefined)}>{t('health.cancel')}</Button>
        <Button variant="primary" disabled={busy || !(editing.name ?? '').trim() || !(editing.value ?? '').trim()}
          onClick={async () => { if (await run({ action: 'observation_save', observation: editing })) setEditing(undefined) }}>{t('health.save')}</Button>
      </>}>
      {/* 编辑已有指标时先给出趋势：改之前得知道它往哪走。 */}
      {editing.id && trendOf(editing.name ?? '') && <section className="dt-section">
        <h4 className="dt-section-title">{t('health.trend')}</h4>
        <TrendChart series={trendOf(editing.name ?? '')!} t={t}/>
      </section>}
      {failure && <p role="alert" className="dt-error">{failure}</p>}
      {/* 两列自适应：抽屉宽 640 时一列放两项，窄屏自动落成一列。 */}
      <div className="dt-autogrid">
        <Field label={t('health.metricName')}><Input value={editing.name ?? ''} onChange={event => patch({ name: event.target.value })}/></Field>
        <Field label={t('health.metricCode')} hint={t('health.optional')}><Input value={editing.code ?? ''} onChange={event => patch({ code: event.target.value })}/></Field>
        <Field label={t('health.value')}><Input value={editing.value ?? ''} onChange={event => patch({ value: event.target.value })}/></Field>
        <Field label={t('health.unit')} hint={t('health.optional')}><Input value={editing.unit ?? ''} onChange={event => patch({ unit: event.target.value })}/></Field>
        <Field label={t('health.category')}><Input value={editing.category ?? ''} onChange={event => patch({ category: event.target.value })}/></Field>
        <Field label={t('health.reference')} hint={t('health.optional')}><Input value={editing.referenceRange ?? ''} onChange={event => patch({ referenceRange: event.target.value })}/></Field>
        <Field label={t('health.abnormal')} hint={t('health.abnormalHint')}><Input value={editing.abnormal ?? ''} onChange={event => patch({ abnormal: event.target.value })}/></Field>
        <Field label={t('health.observedAt')} hint={t('health.optional')}><Input type="date" value={editing.observedAt ?? ''} onChange={event => patch({ observedAt: event.target.value })}/></Field>
      </div>
    </Sheet>}

    {/* 档案抽屉 */}
    {profiling && state && <Sheet title={t('health.profileTitle')} onClose={() => setProfiling(false)} disabled={busy}
      footer={<Button disabled={busy} onClick={() => setProfiling(false)}>{t('health.cancel')}</Button>}>
      <ProfileFields t={t} state={state} busy={busy}
        onSave={async profile => { if (await run({ action: 'profile_save', profile })) setProfiling(false) }}/>
    </Sheet>}
  </div>
}

/** 一份体检报告：文件名与摘要常显，点开看结论与建议。
 *
 * 用 `DisclosureRow` 而不是 `<details><summary>`：`<summary>` 一旦被设成 flex（为了左右对齐）
 * 原生三角就没了，展开状态看不出来；`DisclosureRow` 自带图标位与箭头切换。
 */
function ReportRow({ report, t }: { report: HealthState['reports'][number]; t: T }) {
  const [open, setOpen] = useState(false)
  return <DisclosureRow open={open} onToggle={() => setOpen(!open)} icon={<Icon name="review" size={14}/>}
    title={<span className="dt-row-title">{report.filename}</span>}
    collapsedContent={<span className="dt-row-meta">
      {dayLabel(report.createdAt)} · {report.pageCount} {t('health.pages')} · {Math.round(report.sizeBytes / 1024 / 1024 * 10) / 10} MB
      {report.findings.length > 0 && ` · ${report.findings.length} ${t('health.findingsCount')}`}
    </span>}>
    {report.findings.length === 0
      ? <p className="dt-hint">{t('health.reportArchived')}</p>
      /* 结论与建议：每条一段，标题是异常项，正文是医生的解释。 */
      : <div className="dt-disclosure-body">{report.findings.map((finding, at) => <section key={at}>
          <h4 className="dt-section-title">{finding.title}</h4>
          <p className="dt-event-text">{finding.body}</p>
        </section>)}</div>}
  </DisclosureRow>
}

/** 档案三字段：姓名、性别、出生日期。保存按钮跟着字段走，不用再看页脚。 */
function ProfileFields({ t, state, busy, onSave }: { t: T; state: HealthState; busy: boolean; onSave: (profile: HealthState['profile']) => Promise<void> }) {
  const [value, setValue] = useState(state.profile)
  const patch = (next: Partial<HealthState['profile']>) => setValue(current => ({ ...current, ...next }))
  return <>
    <Field label={t('health.name')}><Input value={value.name} onChange={event => patch({ name: event.target.value })}/></Field>
    <Field label={t('health.sex')}>
      <Select label={t('health.sex')} value={value.sex} onChange={sex => patch({ sex })}
        options={[{ value: '', label: t('health.unset') }, { value: '男', label: t('health.male') }, { value: '女', label: t('health.female') }]}/>
    </Field>
    <Field label={t('health.birthDate')}><Input type="date" value={value.birthDate} onChange={event => patch({ birthDate: event.target.value })}/></Field>
    <div className="dt-toolbar">
      <Button variant="primary" disabled={busy} onClick={() => { void onSave(value) }}>{t('health.save')}</Button>
    </div>
  </>
}
