/**
 * 烹饪指南：菜谱大全、基础技巧、我的收藏三个子页。
 *
 * 数据是随包发布的只读目录（392 条：373 菜谱 + 19 技巧），图片也在 `assets/cooking/` 里，
 * 通过 `meals/cooking-image` 逐张取。收藏存在饮食文档，因此换菜谱版本不会丢。
 *
 * 版式全部走 `.dt-` 类与 `--dsw-alias-*` token，不引入 Multica 那套样式。
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button, Icon, Input, Select, Sheet } from './controls.tsx'
import { usePoll } from './api.ts'
import type { T } from './text.ts'
import { taskCaller, type ApiTransport, type TaskCall } from './task-api.ts'
import { CookingMarkdown } from './cooking-markdown.tsx'
import { emptyEntry, localDate, type MealFood } from '../app/meals/model.ts'

const PAGE_SIZE = 24
/** 选用时落到哪一餐；默认午餐，详情页脚可改。 */
const SLOTS = [
  { value: 'breakfast', label: 'meals.slot.breakfast' },
  { value: 'lunch', label: 'meals.slot.lunch' },
  { value: 'dinner', label: 'meals.slot.dinner' },
  { value: 'snack', label: 'meals.slot.snack' },
] as const
type Slot = (typeof SLOTS)[number]['value']

/** 列表项：封面用相对文件名，客户端按 `cooking-image/<name>` 取二进制。 */
interface CookingEntry {
  id: string; name: string; kind: string; category: string; categoryName: string
  difficulty: string; difficultyRank: number; cover: string; illustrations: string[]
  sourceUrl: string; available: boolean; favorite: boolean
}

/** 详情：正文与原料，另带图解列表。 */
interface CookingDetail extends CookingEntry {
  markdown: string; ingredients: string; imageSourceUrl: string; foods: MealFood[]
}

/** 图片：RPC 回 base64，这里转成 data URL 交给 <img>。 */
function useImage(call: TaskCall, name: string) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (!name) { setSrc(''); return }
    let alive = true
    taskCallerImage(call, name).then(value => { if (alive) setSrc(value) }).catch(() => { if (alive) setSrc('') })
    return () => { alive = false }
  }, [call, name])
  return src
}
async function taskCallerImage(call: TaskCall, name: string): Promise<string> {
  const body = await call<{ mediaType: string; data: string }>('GET', `meals/cooking-image/${name}`)
  return `data:${body.mediaType};base64,${body.data}`
}

/**
 * 封面。
 *
 * `variant` 决定占位与裁切方式：`card` 与 `thumb` 走 `.dt-cover`（8:5 / 方格由外层 `.dt-thumb` 覆盖），
 * `prose` 是正文里的步骤图，要整张显示，由 `.dt-figure > img` 管宽度，不加比例约束。
 */
function Cover({ call, name, alt, t, variant = 'card' }: {
  call: TaskCall; name: string; alt: string; t: T; variant?: 'card' | 'thumb' | 'prose'
}) {
  const src = useImage(call, name.split('/').pop() ?? '')
  const blank = <div className="dt-cover-empty"><Icon name="list" size={16}/><span>{name ? t('meals.image_unavailable') : t('meals.text_recipe')}</span></div>
  if (variant === 'prose') return src
    ? <img src={src} alt={alt} loading="lazy" decoding="async"/>
    : blank
  return src
    ? <img className="dt-cover" src={src} alt={alt} loading="lazy" decoding="async"/>
    : blank
}

/** 一张卡片：封面、名称、分类、难度、附图解标记、收藏、选用。 */
function Card({ entry, call, t, busy, onFavorite, onOpen, onUse }: {
  entry: CookingEntry; call: TaskCall; t: T; busy: boolean
  onFavorite: (id: string, favorite: boolean) => void; onOpen: (id: string) => void; onUse: (id: string) => void
}) {
  const illustrated = (entry.illustrations?.length ?? 0) > 0
  return <article className="dt-tile">
    <button type="button" className="dt-cover-button" aria-label={entry.name} onClick={() => onOpen(entry.id)}>
      <Cover call={call} name={entry.cover} alt={entry.name} t={t}/>
    </button>
    <div className="dt-tile-body">
      <div className="dt-tile-head">
        <button type="button" className="dt-tile-title dt-plain" onClick={() => onOpen(entry.id)}>{entry.name}</button>
        {entry.kind === 'recipe' && <Button variant="ghost" size="sm" disabled={busy} aria-pressed={entry.favorite}
          aria-label={entry.favorite ? t('meals.unfavorite') : t('meals.favorite')}
          title={entry.favorite ? t('meals.unfavorite') : t('meals.favorite')}
          className={entry.favorite ? 'dt-trend-up' : undefined}
          onClick={() => onFavorite(entry.id, !entry.favorite)}>{entry.favorite ? '♥' : '♡'}</Button>}
      </div>
      <div className="dt-tile-meta">
        <span>{entry.categoryName}</span>
        {entry.difficulty && <span>{entry.difficulty}</span>}
        {illustrated && <span className="dt-trend-up">{t('cooking.illustrated')}</span>}
      </div>
      {entry.kind === 'recipe' && <div className="dt-tile-actions">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => onUse(entry.id)}>{t('meals.useRecipe')}</Button>
      </div>}
    </div>
  </article>
}

/**
 * 烹饪指南页。
 *
 * `section` 决定看哪一批内容；搜索带 350ms 防抖，分类与页码作为本地状态，
 * 因为宿主没有等价的路由查询参数。
 */
export function CookingPage({ t, transport, switcher }: {
  t: T; transport: ApiTransport
  /** 顶部的主视图切换条，由入口注入。 */
  switcher?: ReactNode
}) {
  const call = useMemo(() => taskCaller(transport), [transport])
  const [section, setSection] = useState<'recipes'|'tips'|'favorites'>('recipes')
  const [search, setSearch] = useState(''), [query, setQuery] = useState('')
  const [category, setCategory] = useState(''), [page, setPage] = useState(1)
  const [detail, setDetail] = useState<CookingDetail>()
  const [busy, setBusy] = useState(false)
  const [zoom, setZoom] = useState('')
  const [slot, setSlot] = useState<Slot>('lunch')
  const [notice, setNotice] = useState(''), [failure, setFailure] = useState('')

  // 搜索防抖：每敲一个字都请求会白跑十几次。
  useEffect(() => {
    if (search === query) return
    const timer = setTimeout(() => { setQuery(search); setPage(1) }, 350)
    return () => clearTimeout(timer)
  }, [search, query])
  // 选用成功的提示过几秒自己收掉，不占版面。
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice])

  const params = new URLSearchParams()
  if (query) params.set('q', query)
  if (category) params.set('category', category)
  params.set('page', String(page))
  params.set('pageSize', String(PAGE_SIZE))
  params.set('kind', section === 'tips' ? 'tip' : 'recipe')
  if (section === 'favorites') params.set('favorites', '1')
  const { data, error, reload } = usePoll(() => call<{ items: CookingEntry[]; total: number; page: number; categories: { name: string; count: number }[] }>(
    'GET', `meals/recipes?${params}`), [call, params.toString()])

  const items = data?.items ?? [], total = data?.total ?? 0
  const categories = data?.categories ?? []
  const preferred = ['素菜', '荤菜', '水产', '早餐', '主食', '汤粥']
  const ordered = [...preferred.flatMap(name => categories.filter(item => item.name === name)), ...categories.filter(item => !preferred.includes(item.name))]

  const favorite = async (id: string, value: boolean) => {
    setBusy(true); setFailure('')
    try { await call('POST', 'meals/actions', { action: 'recipe_favorite', id, favorite: value }); await reload() }
    catch (error) { setFailure(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  const open = async (id: string) => {
    setFailure('')
    try { setDetail(await call<CookingDetail>('GET', `meals/recipes/${id}`)) }
    catch (error) { setFailure(error instanceof Error ? error.message : String(error)) }
  }
  /**
   * 选用：把这道菜记成今天某一餐，带上原料，与饮食页的餐次同源。
   *
   * 列表项不带原料，只有详情里有，所以统一取一次详情再写。
   */
  const use = async (id: string, into: Slot) => {
    setBusy(true); setFailure(''); setNotice('')
    try {
      const full = await call<CookingDetail>('GET', `meals/recipes/${id}`)
      await call('POST', 'meals/actions', { action: 'entry_save',
        entry: { ...emptyEntry(localDate(), into), name: full.name, recipeId: id, foods: full.foods } })
      setNotice(`${t('saved')} · ${t(SLOTS.find(item => item.value === into)!.label)}`)
    } catch (error) { setFailure(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  const heading = section === 'favorites' ? t('cooking.favorites') : section === 'tips' ? t('cooking.tips') : t('cooking.all_recipes')

  return <div className="dt-page">
    <div className="dt-column">
      {switcher && <div className="dt-headrow">{switcher}</div>}

      {/* 三个子页：菜谱大全 / 基础技巧 / 我的收藏 */}
      <nav className="dt-subtabs" role="tablist" aria-label={t('cooking.title')}>
        {(['recipes', 'tips', 'favorites'] as const).map(value => <button key={value} type="button" role="tab" className="dt-subtab"
          aria-selected={section === value}
          onClick={() => {
            // 换子页时清掉搜索与分类：带着上一页的筛选条件看另一批内容会是空的。
            setSection(value); setPage(1); setCategory(''); setSearch(''); setQuery('')
          }}>
          {t(`cooking.${value}`)}
        </button>)}
      </nav>

      {/* 搜索靠左、分类筛选靠右：分类有十几个，摊成按钮会吃掉一整行。 */}
      <div className="dt-headrow">
        <div className="dt-search">
          <Input icon={<Icon name="search" size={14}/>} type="search"
            aria-label={section === 'tips' ? t('cooking.search_tips') : t('cooking.search_recipes')}
            placeholder={section === 'tips' ? t('cooking.search_tips') : t('cooking.search_recipes')}
            value={search} onChange={event => setSearch(event.target.value)}/>
        </div>
        {section !== 'tips' && <Select label={t('meals.category')} value={category} className="dt-inline-select"
          options={[{ value: '', label: `${t('cooking.all')} (${total})` },
            ...ordered.map(item => ({ value: item.name, label: `${item.name} (${item.count})` }))]}
          onChange={value => { setCategory(value); setPage(1) }}/>}
      </div>

      <div className="dt-headrow">
        <div className="dt-headrow-titles">
          <h2 className="dt-section-title">{heading}<span className="dt-count">{total} {t('cooking.count_unit')}</span></h2>
        </div>
      </div>

      {failure && <p role="alert" className="dt-error">{failure}</p>}
      {notice && <p role="status" className="dt-banner">{notice}</p>}

      {error ? <p role="alert" className="dt-error">{t('cooking.load_failed')}</p>
        : !data ? <p role="status" className="dt-hint">{t('cooking.loading')}</p>
        : items.length === 0 ? <div className="dt-empty">
            <Icon name="list" size={24}/>
            <p className="dt-empty-title">{section === 'favorites' && !query ? t('cooking.empty_favorites') : t('cooking.empty_results')}</p>
            <Button variant="outline" size="sm"
              onClick={() => { setSection('recipes'); setSearch(''); setQuery('') }}>{t('cooking.browse')}</Button>
          </div>
        : section === 'tips'
          ? <TipsBrowser call={call} t={t} items={items} onOpen={id => { void open(id) }}/>
          : <div className="dt-autogrid">
              {items.map(entry => <Card key={entry.id} entry={entry} call={call} t={t} busy={busy}
                onFavorite={(id, value) => { void favorite(id, value) }} onOpen={id => { void open(id) }}
                onUse={id => { void use(id, slot) }}/>)}
            </div>}

      {total > PAGE_SIZE && <nav aria-label={t('cooking.pagination')} className="dt-toolbar dt-toolbar-center">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('cooking.previous')}</Button>
        <span className="dt-hint">{page} / {Math.ceil(total / PAGE_SIZE)}</span>
        <Button variant="outline" size="sm" disabled={page * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>{t('cooking.next')}</Button>
      </nav>}
    </div>

    {/* 阅读抽屉：左封面与图解，右正文。 */}
    {detail && <Sheet width={896} title={detail.name}
      description={[detail.categoryName || detail.category, detail.difficulty].filter(Boolean).join(' · ')}
      onClose={() => setDetail(undefined)}
      footer={<>
        {detail.imageSourceUrl && <a className="dt-sheet-foot-lead dt-inline-link" href={detail.imageSourceUrl}
          target="_blank" rel="noreferrer">{t('cooking.image_source')}</a>}
        <Select label={t('meals.slotLabel')} className="dt-inline-select" value={slot}
          options={SLOTS.map(item => ({ value: item.value, label: t(item.label) }))}
          onChange={value => setSlot(value)}/>
        <Button variant="primary" disabled={busy} onClick={() => { void use(detail.id, slot) }}>{t('meals.useRecipe')}</Button>
        <Button onClick={() => setDetail(undefined)}>{t('meals.close')}</Button>
      </>}>
      {/* 正文自带原料表与用量，左栏只放它没有的东西：图解。没有图解就整幅给正文。 */}
      {(detail.illustrations?.length ?? 0) > 0
        ? <div className="dt-split dt-split-wide">
            <aside className="dt-split-aside">
              {/* 正文开头通常自带封面图，左栏不再重复放一张；没有正文图时才补封面。 */}
              {detail.cover && !detail.markdown.includes('![') && <button type="button" className="dt-thumb"
                aria-label={t('cooking.enlarge')} onClick={() => setZoom(detail.cover)}>
                <Cover call={call} name={detail.cover} alt={detail.name} t={t} variant="thumb"/>
              </button>}
              <section className="dt-part">
                <h3 className="dt-section-title">{t('cooking.illustrated')}</h3>
                <div className="dt-thumb-grid">
                  {(detail.illustrations ?? []).map(name => <button key={name} type="button" className="dt-thumb"
                    aria-label={t('cooking.enlarge')} onClick={() => setZoom(name)}>
                    <Cover call={call} name={name} alt={detail.name} t={t} variant="thumb"/>
                  </button>)}
                </div>
              </section>
            </aside>
            <div className="dt-split-main">
              <CookingMarkdown text={detail.markdown} skipTitle image={{
                resolveImage: name => <Cover call={call} name={name} alt={detail.name} t={t} variant="prose"/>,
                label: detail.name,
              }}/>
            </div>
          </div>
        : <div className="dt-reading">
            <CookingMarkdown text={detail.markdown} skipTitle image={{
              resolveImage: name => <Cover call={call} name={name} alt={detail.name} t={t} variant="prose"/>,
              label: detail.name,
            }}/>
          </div>}
    </Sheet>}

    {/* 图放大：不用 Sheet，两层抽屉叠加会互相遮挡；这里直接铺一层遮罩。 */}
    {zoom && <div className="dt-zoom" role="dialog" aria-modal="true" aria-label={t('cooking.full_image')}
      onClick={() => setZoom('')}>
      <div className="dt-toolbar">
        <Button variant="outline" size="sm" onClick={() => setZoom('')}>{t('meals.close')}</Button>
      </div>
      <div className="dt-zoom-body">
        <ZoomImage call={call} name={zoom} alt={t('cooking.full_image')} t={t}/>
      </div>
    </div>}
  </div>
}

/** 放大层里的图：只给地址，比例交给 `.dt-zoom-body > img`。 */
function ZoomImage({ call, name, alt, t }: { call: TaskCall; name: string; alt: string; t: T }) {
  const src = useImage(call, name.split('/').pop() ?? '')
  return src ? <img src={src} alt={alt} decoding="async"/>
    : <div className="dt-cover-empty"><Icon name="list" size={16}/><span>{t('meals.image_unavailable')}</span></div>
}

/** 技巧浏览器：左边目录，右边正文。默认选中「厨房准备」。 */
function TipsBrowser({ call, t, items, onOpen }: { call: TaskCall; t: T; items: CookingEntry[]; onOpen: (id: string) => void }) {
  // 默认落在「厨房准备」：它是整套技巧的入口。列表是异步来的，挂载时可能还没到，
  // 所以用空串起步，等条目到了再补默认值。
  const [picked, setPicked] = useState('')
  const selected = picked || (items.find(entry => entry.name.includes('厨房准备')) ?? items[0])?.id || ''
  const { data, error } = usePoll(() => selected
    ? call<CookingDetail>('GET', `meals/recipes/${selected}`)
    : Promise.resolve(undefined as unknown as CookingDetail), [call, selected])
  // 详情还没到、或是上一次请求的残留时，先用列表里的名字占位，避免标题对不上左边目录。
  const shown = items.find(entry => entry.id === data?.id)
  const heading = shown?.name ?? data?.name ?? ''
  const body = shown ? data : undefined
  return <div className="dt-prompt">
    <nav className="dt-prompt-nav" aria-label={t('cooking.tips_directory')}>
      <p className="dt-legend-title">{t('cooking.tips_directory')}</p>
      {items.map(entry => <button key={entry.id} type="button" className="dt-nav-item"
        aria-current={selected === entry.id ? 'true' : undefined}
        onClick={() => setPicked(entry.id)}>{entry.name}</button>)}
    </nav>
    <div className="dt-reading">
      {error ? <p role="alert" className="dt-error">{t('cooking.load_failed')}</p>
        : !body ? <p className="dt-hint">{t('cooking.reading')}</p>
        : <>
            <div className="dt-headrow">
              <div className="dt-headrow-titles"><h2 className="dt-status-title">{heading}</h2></div>
              <Button size="sm" variant="outline" onClick={() => onOpen(body.id)}>{t('cooking.read_recipe')}</Button>
            </div>
            <CookingMarkdown text={body.markdown} skipTitle image={{
              resolveImage: name => <Cover call={call} name={name} alt={heading} t={t} variant="prose"/>,
              label: heading,
            }}/>
          </>}
    </div>
  </div>
}
