/**
 * Context-free UI primitives styled with `--dsw-alias-*` tokens.
 * Mirrors DSH ui-primitives markup and keyboard behavior without coupling to its internal package API.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type PointerEvent as ReactPointerEvent,
  type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useEditor, useEditorState, EditorContent } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import Image from '@tiptap/extension-image'
import { TableKit } from '@tiptap/extension-table'

const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ')

const ICON_PATHS = {
  board: 'M4 4h6v16H4zM14 4h6v10h-6z',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  folder: 'M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  calendar: 'M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1zM4 9h16M8 3v4M16 3v4',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  'chevron-left': 'M15 5l-7 7 7 7',
  'chevron-right': 'M9 5l7 7-7 7',
  'chevron-down': 'M5 9l7 7 7-7',
  'chevron-up': 'M5 15l7-7 7 7',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  question: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01',
  plus: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  refresh: 'M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  history: 'M3.5 12a8.5 8.5 0 1 0 2.5-6M3.5 4v4h4M12 8v4l3 2',
  shield: 'M12 3l7 3v6c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6z',
  decision: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8.5 12.5l2.5 2.5 4.5-5',
  message: 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4V6a1 1 0 0 1 1-1z',
  inbox: 'M4 13l2.5-8h11l2.5 8M4 13v6h16v-6M4 13h5l1 2h4l1-2h5',
  hash: 'M10 4L8 20M16 4l-2 16M5 9h15M4 15h15',
  filter: 'M4 5h16l-6 7.5V18l-4 2v-7.5z',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5',
  close: 'M6 6l12 12M18 6L6 18',
  settings: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  session: 'M4 5h16v14H4zM8 10l3 2-3 2M13 15h3',
  stop: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9.5h5v5h-5z',
  pause: 'M9 6v12M15 6v12',
  play: 'M8 5l11 7-11 7z',
  unsubscribe: 'M6 16v-5a6 6 0 0 1 10-4.5M18 11v5l2 2H8M10 20h4M4 4l16 16',
  dismiss: 'M4 4l16 16M9.9 5.2A9 9 0 0 1 21 12a12 12 0 0 1-2.4 3.2M6.3 6.4A12 12 0 0 0 3 12c2 4 5.5 6 9 6 1.4 0 2.7-.3 3.9-.9',
  pull: 'M7 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM7 8v8M7 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM17 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM17 16V9a2 2 0 0 0-2-2h-4M13 5l-2 2 2 2',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  review: 'M9 4h6v3H9zM7 5H5v15h14V5h-2M9 13l2 2 4-4',
  ask: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01',
  alert: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5v5.5M12 16.5h.01',
  running: 'M12 3a9 9 0 1 0 9 9',
  blocked: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8',
  queue: 'M4 6h16M4 12h16M4 18h10',
  // 富文本编辑器的格式按钮：字重与列表形态用描边表达，与其余图标同一套笔画。
  bold: 'M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z',
  italic: 'M15 5h-5M14 19H9M13 5l-3 14',
  strike: 'M5 12h14M8 8a3 3 0 0 1 3-3h3a3 3 0 0 1 3 3M16 16a3 3 0 0 1-3 3h-3a3 3 0 0 1-3-3',
  code: 'M9 6l-5 6 5 6M15 6l5 6-5 6',
  'bullet-list': 'M5 7h.01M9 7h10M5 12h.01M9 12h10M5 17h.01M9 17h10',
  'ordered-list': 'M4 6h2v4M4 10h3M4 14h2.5a1 1 0 0 1 0 2H4v2h3M10 7h10M10 14h10M10 20h10',
  quote: 'M6 8h3v4a3 3 0 0 1-3 3M14 8h3v4a3 3 0 0 1-3 3',
} as const satisfies Record<string, string>
export type IconName = keyof typeof ICON_PATHS
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true"><path d={ICON_PATHS[name]} /></svg>
}

type ButtonProps = { variant?: 'primary' | 'ghost' | 'outline'; size?: 'md' | 'sm'; icon?: ReactNode; className?: string }
  & ButtonHTMLAttributes<HTMLButtonElement>
export function Button({ variant = 'ghost', size = 'md', icon, className, children, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={cx('dt-btn', `dt-btn-${variant}`, `dt-btn-${size}`, className)} {...rest}>
    {icon !== undefined && <span className="dt-btn-icon">{icon}</span>}{children}
  </button>
}

export type TagTone = 'outline' | 'neutral' | 'quiet' | 'success' | 'info' | 'warning' | 'danger'
export function Tag({ tone = 'outline', title, children }: { tone?: TagTone; title?: string; children: ReactNode }) {
  return <span className="dt-tag" data-tone={tone} title={title}>{children}</span>
}

export function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className={cx('dt-pill', active && 'dt-pill-active')} aria-pressed={active}
    onClick={onClick}>{children}</button>
}

function walk<V extends string>(event: KeyboardEvent, values: readonly V[], value: V, onChange: (next: V) => void) {
  const index = values.indexOf(value)
  const steps: Record<string, number> = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: values.length - 1 }
  const next = steps[event.key]
  if (next === undefined) return
  event.preventDefault()
  const target = values[(next + values.length) % values.length]!
  if (target !== value) onChange(target)
  const list = event.currentTarget as HTMLElement
  requestAnimationFrame(() => list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus())
}
interface TabItem<V extends string> { value: V; label: string; id: string; panelId: string }
/** Page-level tab bar that re-emits `onChange` when clicking the active tab so callers can reset to the tab root. */
export function SegmentedTabs<V extends string>({ items, value, onChange, label, className }: {
  items: readonly TabItem<V>[]; value: V; onChange: (next: V) => void; label: string; className?: string
}) {
  const list = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState<'start' | 'end' | 'both'>()
  const measure = useCallback(() => {
    const element = list.current
    if (!element) return
    const start = element.scrollLeft > 1, end = element.scrollLeft + element.clientWidth < element.scrollWidth - 1
    setMore(start && end ? 'both' : start ? 'start' : end ? 'end' : undefined)
  }, [])
  // Observe both the tablist container (pane resize) and individual tabs (locale label changes).
  useEffect(() => {
    measure()
    if (!list.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(list.current)
    for (const tab of list.current.children) observer.observe(tab)
    return () => { observer.disconnect() }
  }, [measure, items.length])
  return <div ref={list} role="tablist" aria-label={label} className={cx('dt-tabs', className)} data-more={more} onScroll={measure}
    style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }} onKeyDown={event => walk(event,
      items.map(item => item.value), value, onChange)}>
    {items.map(item => <button key={item.value} type="button" role="tab" id={item.id} aria-controls={item.panelId}
      aria-selected={item.value === value}
      tabIndex={item.value === value ? 0 : -1} className="dt-tab" onClick={() => onChange(item.value)}>{item.label}</button>)}
  </div>
}
export function SegmentedControl<V extends string>({ options, value, onChange, label, disabled, className }: {
  options: readonly { value: V; label: string; title?: string }[]; value: V; onChange: (next: V) => void; label: string; disabled?: boolean
  className?: string
}) {
  return <div role="tablist" aria-label={label} className={cx('dt-segmented', className)}
    style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    onKeyDown={event => { if (!disabled) walk(event, options.map(option => option.value), value, onChange) }}>
    {options.map(option => <button key={option.value} type="button" role="tab" aria-selected={option.value === value}
      tabIndex={option.value === value ? 0 : -1}
      title={option.title} disabled={disabled} className="dt-segment"
        onClick={() => { if (option.value !== value) onChange(option.value) }}>{option.label}</button>)}
  </div>
}

export function Input({ icon, className, ...rest }: { icon?: ReactNode; className?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return <span className={cx('dt-input', className)}>{icon !== undefined && <span
    className="dt-input-icon">{icon}</span>}<input {...rest} /></span>
}

export function Switch({ checked, onChange, label,
  className }: { checked: boolean; onChange: (next: boolean) => void; label: string; className?: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={cx('dt-switch', className)}
    onClick={() => onChange(!checked)}>
    <span className="dt-switch-thumb" />
  </button>
}

export type DotState = 'done' | 'warning' | 'ongoing' | 'error' | 'idle'
export function StateDot({ state, className }: { state: DotState; className?: string }) {
  if (state === 'ongoing') {
    return <svg className={cx('dt-spinner', className)} data-state="ongoing" width={14} height={14} viewBox="0 0 24 24" aria-hidden="true">
      <g><circle cx="12" cy="12" r="9.5" /><circle cx="12" cy="12" r="9.5" /></g>
    </svg>
  }
  return <span className={cx('dt-state-dot', className)} data-state={state} aria-hidden="true" />
}
export function Dot({ state, label }: { state: DotState; label?: string }) {
  const dot = <StateDot className="dt-dot" state={state} />
  return label ? <span className="dt-dot-wrap" title={label} role="img" aria-label={label}>{dot}</span> : dot
}

export function DisclosureRow({ icon, title, open, onToggle, collapsedContent, children }: {
  icon: ReactNode; title: ReactNode; open: boolean; onToggle: () => void; collapsedContent?: ReactNode; children?: ReactNode
}) {
  return <div className="dt-disclosure" data-open={open || undefined}>
    <div className="dt-disclosure-row" role="button" tabIndex={0} aria-expanded={open} data-disclosure-row onClick={onToggle}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onToggle() } }}>
      <span className="dt-disclosure-lead">
        <span className="dt-disclosure-icon">{icon}</span>
        <span className="dt-disclosure-chevron"><Icon name={open ? 'chevron-up' : 'chevron-down'} /></span>
      </span>
      <span className="dt-disclosure-title">{title}</span>
      {!open && collapsedContent}
    </div>
    {open && children}
  </div>
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
function trapTab(event: globalThis.KeyboardEvent, dialog: HTMLElement) {
  // Query `*` and filter so elements stay in document order across all DOM implementations.
  const items = [...dialog.querySelectorAll<HTMLElement>('*')].filter(element => element.matches(FOCUSABLE))
  const first = items[0], last = items.at(-1), active = document.activeElement
  const target = event.shiftKey ? last : first
  if (!target || !dialog.contains(active) || active === dialog || active === (event.shiftKey ? first : last)) {
    event.preventDefault()
    target?.focus()
  }
}
/** Accessible modal dialog with focus trapping, Escape/backdrop dismissal, and focus restoration. */
export function Modal({ open, onClose, title, closeLabel, description, footer, className, children }: {
  open: boolean; onClose: () => void; title: string; closeLabel: string; description?: string; footer?: ReactNode; className?: string
  children?: ReactNode
}) {
  const dialog = useRef<HTMLDivElement>(null)
  // Keep `onClose` in a ref so parent re-renders (e.g., background polls) do not re-run the effect and reset focus.
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    dialog.current?.focus()
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') close.current()
      else if (event.key === 'Tab' && dialog.current) trapTab(event, dialog.current)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown); opener?.focus() }
  }, [open])
  if (!open) return null
  return createPortal(<div className="dt-modal-root" role="presentation">
    <div className="dt-modal-mask" aria-hidden="true" onClick={onClose} />
    <div ref={dialog} className={cx('dt-modal', className)} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
      <div className="dt-modal-header">
        <h2>{title}</h2>
        <button type="button" className="dt-modal-close" aria-label={closeLabel} onClick={onClose}><Icon name="close" size={14} /></button>
      </div>
      {description && <p className="dt-modal-description">{description}</p>}
      {children !== undefined && <div className="dt-modal-body">{children}</div>}
      {footer !== undefined && <div className="dt-modal-footer">{footer}</div>}
    </div>
  </div>, document.body)
}

/** Portaled tooltip trigger supporting hover, keyboard focus, and touch toggle. */
export function InfoTip({ text, icon = 'question', warn }: { text: string; icon?: IconName; warn?: boolean }) {
  const anchor = useRef<HTMLButtonElement>(null)
  const bubble = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const target = anchor.current, element = bubble.current
    if (!open || !target || !element) return
    const margin = 12, gap = 8
    const a = target.getBoundingClientRect(), b = element.getBoundingClientRect()
    const above = a.top - gap - b.height >= margin
    element.style.left = `${Math.max(margin, Math.min(a.left + a.width / 2 - b.width / 2, window.innerWidth - margin - b.width))}px`
    element.style.top = `${above ? a.top - gap - b.height : a.bottom + gap}px`
    element.style.visibility = 'visible'
  }, [open])
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    window.addEventListener('scroll', close, true); window.addEventListener('resize', close)
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close) }
  }, [open])
  return <>
    <button ref={anchor} type="button" className={warn ? 'dt-info dt-info-warn' : 'dt-info'} aria-label={text}
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onBlur={() => setOpen(false)}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setOpen(true) }}
      onKeyDown={event => { if (event.key === 'Escape') setOpen(false) }}
      onPointerUp={event => { if (event.pointerType === 'touch') setOpen(!open) }}
      onClick={event => { if (event.detail > 0 && (event.nativeEvent as PointerEvent).pointerType !== 'touch') setOpen(false) }}>
      <Icon name={icon} size={14} />
    </button>
    {open && createPortal(<span ref={bubble} role="tooltip" className="dt-tooltip" style={{ visibility: 'hidden' }}>{text}</span>,
      document.body)}
  </>
}

/** 表单里的一项：标签在上、控件在下，可选提示文字。 */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="dt-field">
    <span className="dt-field-label">{label}{hint && <span className="dt-field-hint"> · {hint}</span>}</span>
    {children}
  </label>
}

/** 下拉选择。用原生 `<select>`：键盘、移动端、无障碍都由浏览器负责。 */
export function Select<V extends string>({ label, value, options, onChange, disabled, className }: {
  label: string; value: V; options: { value: V; label: string }[]
  onChange: (value: V) => void; disabled?: boolean; className?: string
}) {
  return <select className={cx('dt-select', className)} aria-label={label} value={value} disabled={disabled}
    onChange={event => onChange(event.target.value as V)}>
    {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>
}

/**
 * 右侧抽屉：长表单从右边滑出，不遮住背后的页面。
 *
 * 与 `Modal` 同一套遮罩和层级，区别只在落位与宽度。`width` 直接映射到
 * `--dt-sheet-width`，长文面板（菜谱详情）传更大的值。
 */
export function Sheet({ title, description, onClose, footer, children, width = 576, disabled, resizable = false }: {
  title: string; description?: string; onClose: () => void; footer: ReactNode
  children: ReactNode; /** 抽屉最大宽度，px。 */ width?: number; disabled?: boolean
  /** 左边缘可拖拽调宽；存储的宽度在本次会话内保留。 */
  resizable?: boolean
}) {
  // 拖拽调宽：只用于长文抽屉（报告），表单类抽屉宽度固定更稳。
  const [dragged, setDragged] = useState<number>()
  const active = dragged ?? width
  useEffect(() => {
    // 这是 DOM 的 KeyboardEvent，不是 React 的那个同名类型。
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape' && !disabled) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, disabled])
  /** 从窗口右边缘往左拖：宽度 = 视口宽 - 指针 x，并夹在 420px 与视口宽之间。 */
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizable) return
    event.preventDefault()
    const move = (e: PointerEvent) => {
      const next = Math.round(window.innerWidth - e.clientX)
      setDragged(Math.min(Math.max(next, 420), window.innerWidth))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.style.userSelect = ''
    }
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return createPortal(<div className="dt-sheet-root" role="dialog" aria-modal="true" aria-label={title}>
    <div className="dt-sheet-mask" onClick={() => { if (!disabled) onClose() }}/>
    <div className="dt-sheet" data-resizable={resizable || undefined} style={{ ['--dt-sheet-width' as string]: `${active}px` }}>
      {resizable && <div className="dt-sheet-grip" role="separator" aria-orientation="vertical" aria-label="拖动调整宽度"
        onPointerDown={startResize}/>}
      <div className="dt-sheet-head">
        <div className="dt-sheet-titles">
          <h2 className="dt-sheet-title">{title}</h2>
          {description && <p className="dt-sheet-desc">{description}</p>}
        </div>
        <Button variant="ghost" size="sm" icon={<Icon name="close" size={14}/>} aria-label="关闭" disabled={disabled} onClick={onClose}/>
      </div>
      <div className="dt-sheet-body">{children}</div>
      <div className="dt-sheet-foot">{footer}</div>
    </div>
  </div>, document.body)
}

/**
 * Markdown 编辑器：斜杠无依赖的富文本输入，提交给接口的仍是 Markdown 字符串。
 *
 * tiptap 负责编辑与 Markdown 序列化；格式工具栏浮在选区上方，粘贴与拖入的文件
 * 交给 `onFiles`，由调用方转成附件。只读时直接渲染 Markdown，不挂编辑器实例。
 */
export function MarkdownEditor<K extends string>({ t, value, onChange, label, placeholder, disabled, readOnly, onFiles }: {
  t: (key: K) => string
  value: string
  onChange?: (value: string) => void
  label: string
  placeholder?: string
  disabled?: boolean
  readOnly?: boolean
  onFiles?: (files: File[]) => void
}) {
  // 只读模式不挂编辑器实例：直接渲染 Markdown，既省一个 tiptap 实例，也不会响应键盘。
  if (readOnly) return <div className="dt-prose" role="document" aria-label={label}>
    <ReactMarkdown remarkPlugins={[remarkGfm]}>{value}</ReactMarkdown>
  </div>
  return <EditableMarkdown t={t} value={value} onChange={onChange} label={label} placeholder={placeholder}
    disabled={disabled} onFiles={onFiles} />
}

function EditableMarkdown<K extends string>({ t, value, onChange, label, placeholder, disabled = false, onFiles }: {
  t: (key: K) => string; value: string; onChange?: (value: string) => void
  label: string; placeholder?: string; disabled?: boolean; onFiles?: (files: File[]) => void
}) {
  // 回调放 ref：编辑器的 onUpdate 只在创建时绑定一次，直接捕获会拿到旧的 onChange。
  const current = useRef({ onChange, onFiles })
  current.current = { onChange, onFiles }
  const editor = useEditor({
    extensions: [StarterKit.configure({ link: { openOnClick: false } }), Markdown, Image, TableKit],
    content: value, contentType: 'markdown', editable: !disabled,
    onUpdate: ({ editor }) => current.current.onChange?.(editor.getMarkdown()),
    editorProps: {
      attributes: {
        class: 'dt-prose dt-editor-body', role: 'textbox', 'aria-label': label, 'aria-multiline': 'true',
        'data-placeholder': placeholder ?? '',
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? [])
        if (!files.length || !current.current.onFiles) return false
        event.preventDefault(); current.current.onFiles(files); return true
      },
      handleDrop: (_view, event) => {
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (!files.length || !current.current.onFiles) return false
        event.preventDefault(); current.current.onFiles(files); return true
      },
    },
  })
  useEffect(() => { editor?.setEditable(!disabled) }, [editor, disabled])
  // 外部值变化（如打开另一条记录）时同步进编辑器；正在输入时不打断光标。
  useEffect(() => {
    if (editor && !editor.isFocused && editor.getMarkdown() !== value) {
      editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false })
    }
  }, [editor, value])
  // 订阅选区与激活状态，工具栏的按下态才会跟着光标走。
  useEditorState({
    editor, selector: ({ editor: instance }) => instance
      ? JSON.stringify([instance.isActive('bold'), instance.isActive('italic'), instance.isActive('strike'),
        instance.isActive('code'), instance.isActive('bulletList'), instance.isActive('orderedList'), instance.isActive('blockquote')])
      : '',
  })
  const formats = [
    { name: 'bold', icon: 'bold', run: () => editor?.chain().focus().toggleBold().run() },
    { name: 'italic', icon: 'italic', run: () => editor?.chain().focus().toggleItalic().run() },
    { name: 'strike', icon: 'strike', run: () => editor?.chain().focus().toggleStrike().run() },
    { name: 'code', icon: 'code', run: () => editor?.chain().focus().toggleCode().run() },
    { name: 'bulletList', icon: 'bullet-list', run: () => editor?.chain().focus().toggleBulletList().run() },
    { name: 'orderedList', icon: 'ordered-list', run: () => editor?.chain().focus().toggleOrderedList().run() },
    { name: 'blockquote', icon: 'quote', run: () => editor?.chain().focus().toggleBlockquote().run() },
  ] as const
  return <div className="dt-editor">
    <EditorContent editor={editor}/>
    {editor && <BubbleMenu editor={editor} options={{ placement: 'top', offset: 8, flip: true, shift: { padding: 8 }, strategy: 'fixed' }}
      className="dt-format-menu" onMouseDown={event => event.preventDefault()}>
      {formats.map(format => <Button key={format.name} variant="ghost" size="sm" icon={<Icon name={format.icon} size={14}/>}
        aria-label={t(`task.format.${format.name}` as K)} title={t(`task.format.${format.name}` as K)}
        aria-pressed={editor.isActive(format.name)} data-active={editor.isActive(format.name) || undefined}
        onClick={format.run}/>)}
    </BubbleMenu>}
  </div>
}

/** 菜单里的一项；`danger` 用于取消、删除这类不可逆动作。 */
export interface MenuItem { id: string; label: string; danger?: boolean; disabled?: boolean; onSelect: () => void }
/**
 * 图标按钮 + 下拉菜单：把「编辑、重试、取消」这类低频或破坏性动作收进一个 ⋯ 里。
 *
 * 会话头部空间是共享的——DSH 宿主、其他插件都在往里注册。每多一个常驻按钮，
 * 任务标题就被挤窄一点，所以主操作只留一个，其余进这里。
 *
 * 菜单 portal 到 body 并用 fixed 定位：头部容器带 overflow 裁剪，
 * 直接写在里面的下拉会整个被切掉（DOM 有、屏幕没有）。
 */
export function Menu({ label, items, icon = 'more' }: { label: string; items: MenuItem[]; icon?: IconName }) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState<{ top: number; right: number }>()
  const anchor = useRef<HTMLButtonElement>(null)
  const root = useRef<HTMLDivElement>(null)
  // 会话头部在会话载入完成时还会重排一次，坐标要等它稳定后再量，否则菜单会飘出几十像素。
  const measure = useCallback(() => {
    const box = anchor.current?.getBoundingClientRect()
    if (box) setAt({ top: Math.round(box.bottom + 4), right: Math.round(window.innerWidth - box.right) })
  }, [])
  useEffect(() => {
    if (!open) return
    measure()
    const frame = requestAnimationFrame(measure)
    const away = (event: Event) => {
      const target = event.target as Node
      if (root.current?.contains(target) || (target instanceof Element && target.closest('.dt-menu') !== null)) return
      setOpen(false)
    }
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [open, measure])
  return <div ref={root} className="dt-menu-root">
    <button ref={anchor} type="button" className="dt-btn dt-btn-ghost dt-btn-sm dt-btn-icon-only" aria-haspopup="menu"
      aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}>
      <span className="dt-btn-icon"><Icon name={icon} size={16} /></span>
    </button>
    {open && at && createPortal(<div className="dt-menu" role="menu" style={{ top: at.top, right: at.right }}>
      {items.map(item => <button key={item.id} type="button" role="menuitem" className="dt-menu-item"
        data-danger={item.danger || undefined} disabled={item.disabled}
        onClick={() => { setOpen(false); item.onSelect() }}>{item.label}</button>)}
    </div>, document.body)}
  </div>
}
