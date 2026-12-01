/**
 * 饮食工作台：周计划矩阵、采购清单、备餐库存、草稿确认，以及身体档案与营养配额。
 *
 * 控件全部来自 `./controls.tsx` / `./widgets.tsx`，布局用 `client.css` 里的 `.dt-` 类，
 * 颜色走 `--dsw-alias-*` token：不引第二套主题，也不自己拼 Tailwind 工具类。
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Button, DisclosureRow, Field, Icon, Input, SegmentedControl, SegmentedTabs, Select, Sheet,
  type IconName } from './controls.tsx'
import { CookingMarkdown } from './cooking-markdown.tsx'
import { usePoll } from './api.ts'
import type { T } from './text.ts'
import { taskCaller, type ApiTransport, type TaskCall } from './task-api.ts'
import { Hint, Section } from './widgets.tsx'
import {
  EMPTY_INGREDIENT, EMPTY_MEALS, type MealFood, dateOffset, emptyBatch, emptyEntry, localDate, remaining, weekOf,
  type MealBatch, type MealCommand, type MealDraft, type MealEntry, type MealIngredient,
  type MealPrep, type MealPreferences, type MealsData, type MealsState,
} from '../app/meals/model.ts'

/** 日期显示：`11月16日` 或 `周一`，跟随界面语言。 */
const dateLabel = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('zh-CN', options).format(new Date(`${date}T12:00:00`))

/** 菜谱列表项。 */
interface RecipeSummary { id: string; name: string; category: string; difficulty: string; favorite: boolean; cover: string }
/** 选用菜谱时带出的内容：名称与解析后的原料。 */
interface RecipeSelection { name: string; foods: MealFood[]; favorite: boolean }
/** 菜谱详情。 */
interface RecipeDetail extends RecipeSummary { kind: 'recipe'|'tip'; markdown: string; foods: MealFood[]; sourceUrl: string }

const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const
type Slot = typeof SLOTS[number]
const slotOf = (value: string): Slot => SLOTS.includes(value as Slot) ? value as Slot : 'lunch'
const MODES = ['home', 'out', 'delivery'] as const
type Mode = typeof MODES[number]
const modeOf = (value: string): Mode => MODES.includes(value as Mode) ? value as Mode : 'home'
const STORAGES = ['frozen', 'refrigerated', 'room'] as const
type Storage = typeof STORAGES[number]
const storageOf = (value: string): Storage => STORAGES.includes(value as Storage) ? value as Storage : 'frozen'
const BUCKETS = ['plan', 'shopping', 'stock', 'draft', 'recipes'] as const

/** 份数与克数统一用等宽数字，表格里不会左右跳。 */
const NUMERIC: CSSProperties = { fontVariantNumeric: 'tabular-nums' }
/** 次级说明文字：走宿主的 12/18 档，跟随主题的字重与行高。 */
const META: CSSProperties = { margin: 0, fontSize: 'var(--dsw-font-xxs-12-font-size)', lineHeight: 'var(--dsw-font-xxs-12-line-height)', color: 'var(--dsw-alias-label-tertiary)' }
/** 原始 `<button>` 在宿主里没有 preflight，重置这一处再交给 `.dt-` 类。 */
const PLAIN: CSSProperties = { font: 'inherit', color: 'inherit', background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer' }
/** 整卡可点的按钮：只重置字体与对齐，边框、圆角、底色留给 `.dt-tile`。 */
const TILE_BUTTON: CSSProperties = { font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer', padding: 0 }
/** 两栏：主区自适应、侧栏定宽。 */
const SPLIT: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 28, alignItems: 'flex-start' }
/** 表单里的两列数字行。 */
const PAIR: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: 12 }
/** 列表行之间的分隔线。 */
const RULE: CSSProperties = { borderTop: '0.5px solid var(--dsw-alias-border-l2)' }
/** 抽屉内的小标题，比 `Section` 的标题轻一档。 */
const SUBHEAD: CSSProperties = { margin: '0 0 8px', fontSize: 'var(--dsw-font-xs-13-font-size)', lineHeight: 'var(--dsw-font-xs-13-line-height)', fontWeight: 600,
  color: 'var(--dsw-alias-label-secondary)' }

/**
 * 撑满可用宽度的一列：grid 轨道会拉伸子项，flex 行不会。
 *
 * `Input` / `Select` 自带的是 `inline-flex`，直接放进 flex 行会塌成图标宽度；
 * 表单里用 `Field` 包一层即可，工具行里就用这个。
 */
function Grow({ children, basis = 200 }: { children: ReactNode; basis?: number }) {
  return <div style={{ flex: `1 1 ${basis}px`, minWidth: 0, display: 'grid', gridTemplateColumns: '1fr' }}>{children}</div>
}

/**
 * 每日配额：蛋白与脂肪按体重配，碳水由剩余热量倒推。
 *
 * 热量基数用 Mifflin-St Jeor 的粗估（没有身高时退化成 30 kcal/kg），再按目标调整：
 * 减脂 −20%，增肌 +10%。训练日额外加一点碳水，与练前练后的餐序呼应。
 */
function quotas(state: MealsState) {
  const { profile } = state
  const weight = profile.weightKg
  if (!weight) return undefined
  const proteinPerKg = profile.proteinPerKg ?? (profile.goal === 'cut' ? 2 : profile.goal === 'bulk' ? 1.8 : 1.6)
  const fatPerKg = profile.fatPerKg ?? 0.8
  const protein = Math.round(weight * proteinPerKg)
  const fat = Math.round(weight * fatPerKg)
  // 基础代谢粗估：有身高用 Mifflin-St Jeor（默认男性系数），否则按 30 kcal/kg。
  const bmr = profile.heightCm ? 10 * weight + 6.25 * profile.heightCm - 5 * 30 + 5 : weight * 30
  const activity = 1.35 + Math.min(profile.trainingDays, 7) * 0.05
  const adjusted = bmr * activity * (profile.goal === 'cut' ? 0.8 : profile.goal === 'bulk' ? 1.1 : 1)
  // 碳水是剩下的热量，按 4 kcal/g 折算；低于 50g 说明配比不合理，兜到 50。
  const carbs = Math.max(50, Math.round((adjusted - protein * 4 - fat * 9) / 4))
  return { protein, fat, carbs }
}

/** 把本周所有餐次的食材按名字汇总，用来说明“本周计划里各食材大概多少”。 */
function plannedFoods(state: MealsState, week: string): { name: string; total: number; unit: string }[] {
  const totals = new Map<string, { name: string; total: number; unit: string }>()
  for (const entry of state.entries) {
    if (weekOf(entry.date) !== week) continue
    for (const food of entry.foods) {
      if (food.quantity === null) continue
      const key = `${food.name}|${food.unit}`
      const at = totals.get(key)
      const quantity = food.quantity * entry.portions
      if (at) at.total += quantity
      else totals.set(key, { name: food.name, total: quantity, unit: food.unit })
    }
  }
  return [...totals.values()].sort((a, b) => b.total - a.total)
}

export function MealsPage({ t, transport, switcher }: { t: T; transport: ApiTransport; /** 顶部的主视图切换条，由入口注入，以便落在同一套样式里。 */ switcher?: ReactNode }) {
  const call = useMemo(() => taskCaller(transport), [transport])
  const [week, setWeek] = useState(() => weekOf(localDate()))
  const [tab, setTab] = useState<(typeof BUCKETS)[number]>('plan')
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState('')
  const { data, error, reload } = usePoll(() => call<MealsData>('GET', 'meals'), [call])
  // 抽屉同一时刻只开一个：打开任一个都会先关掉其余的。
  const [panel, setPanel] = useState<'entry'|'ingredient'|'batch'|'preferences'|'draft'|'shopping'|'profile'|null>(null)
  const [editing, setEditing] = useState<MealEntry>(), [batching, setBatching] = useState<MealBatch>()
  const [ingredient, setIngredient] = useState<MealIngredient>(), [drafting, setDrafting] = useState<MealDraft>()
  const open = (next: typeof panel) => setPanel(next)
  /** 打开某个餐次的编辑抽屉：所有入口都走这里，避免漏掉 panel 切换。 */
  const editEntry = (entry: MealEntry) => { setEditing(entry); open('entry') }
  const editBatch = (batch: MealBatch) => { setBatching(batch); open('batch') }
  const editIngredient = (item: MealIngredient) => { setIngredient(item); open('ingredient') }
  const editDraft = (draft: MealDraft) => { setDrafting(draft); open('draft') }

  const run = async (command: MealCommand) => {
    if (busy) return undefined
    setBusy(true); setFailure('')
    try { const next = await call<MealsData>('POST', 'meals/actions', { ...command, revision: data?.revision }); await reload(); return next }
    catch (error) { setFailure(error instanceof Error ? error.message : String(error)); await reload(); return undefined }
    finally { setBusy(false) }
  }

  const state = data?.state ?? EMPTY_MEALS
  const days = Array.from({ length: 7 }, (_, index) => dateOffset(week, index))
  const entries = state.entries.filter(entry => weekOf(entry.date) === week)
  const shopping = state.shopping.filter(item => item.week === week)
  const plans = state.plans.filter(plan => plan.week === week)
  const drafts = state.drafts.filter(draft => draft.week === week && draft.status !== 'confirmed')
  const needed = shopping.filter(item => item.status === 'needed').length
  const quota = quotas(state)
  const { data: schedule } = usePoll(() => call<{ configured: boolean; title?: string; nextAt?: string }>('GET', 'meals/schedule'), [call])

  const tabs = BUCKETS.map(value => ({ value, id: `meals-tab-${value}`, panelId: 'meals-panel',
    label: value === 'shopping' && needed > 0 ? `${t('meals.tab.shopping')} ${needed}` : t(`meals.tab.${value}`) }))

  return <div className="dt-page">
    <div style={{ maxWidth: 1240, margin: '0 auto', paddingBottom: 48, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 顶部一行：切页签在左，档案类入口在右；页签本身已说明当前位置，不再重复标题。 */}
      <div className="dt-headrow">
        <div className="dt-headrow-titles">{switcher}</div>
        <div className="dt-toolbar">
          <Button size="sm" variant="outline" icon={<Icon name="user" size={14}/>}
            onClick={() => open('preferences')}>{t('meals.preferences')}</Button>
          <Button size="sm" icon={<Icon name="settings" size={14}/>} onClick={() => open('profile')}>{t('meals.profile')}</Button>
        </div>
      </div>

      {/* 第二行：周切换 + 当日配额，和页签分开，避免挤成一团。 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 20px' }}>
        <div className="dt-actions">
          <Button size="sm" variant="ghost" icon={<Icon name="chevron-left" size={14}/>} aria-label={t('meals.previousWeek')}
            onClick={() => setWeek(dateOffset(week, -7))}/>
          <span style={{ ...NUMERIC, fontSize: 'var(--dsw-font-xs-13-font-size)', fontWeight: 500, minWidth: 108, textAlign: 'center' }}>
            {dateLabel(week, { month: 'numeric', day: 'numeric' })} — {dateLabel(dateOffset(week, 6), { month: 'numeric', day: 'numeric' })}
          </span>
          <Button size="sm" variant="ghost" icon={<Icon name="chevron-right" size={14}/>} aria-label={t('meals.nextWeek')}
            onClick={() => setWeek(dateOffset(week, 7))}/>
          {week !== weekOf(localDate()) && <Button size="sm" variant="ghost" onClick={() => setWeek(weekOf(localDate()))}>{t('meals.thisWeek')}</Button>}
        </div>
        <div className="dt-stats" style={{ marginLeft: 'auto' }}>
          {quota && <>
            <span className="dt-stat"><span>{t('meals.carb')}</span><span className="dt-stat-value">{quota.carbs}g</span></span>
            <span className="dt-stat"><span>{t('meals.proteinShort')}</span><span className="dt-stat-value">{quota.protein}g</span></span>
            <span className="dt-stat"><span>{t('meals.fatShort')}</span><span className="dt-stat-value">{quota.fat}g</span></span>
          </>}
          <span className="dt-stat"><Icon name="clock" size={12}/><span style={META}>
            {schedule?.configured ? t('meals.scheduleShort') : t('meals.scheduleOff')}</span></span>
        </div>
      </div>

      <SegmentedTabs className="dt-tabs" label={t('panel.meals')} value={tab} onChange={setTab} items={tabs}/>

      {failure && <p className="dt-banner dt-danger" role="alert">{failure}</p>}
      {error && <p className="dt-error" role="alert">{error.message}{' '}
        <button type="button" className="dt-textlink" onClick={() => { void reload() }}>{t('meals.retry')}</button></p>}
      {!data && !error && <Hint>{t('loading')}</Hint>}

      {data && <main id="meals-panel" role="tabpanel" aria-labelledby={`meals-tab-${tab}`} className="dt-main">
        {tab === 'plan' && <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          {/* 今天优先：先回答「今天吃什么」，再看整周。 */}
          <Section title={t('meals.today')}
            action={<span style={{ ...META, ...NUMERIC }}>{dateLabel(localDate(), { month: 'long', day: 'numeric', weekday: 'short' })}</span>}>
            <div className="dt-autogrid">
              {(['breakfast', 'lunch', 'dinner'] as const).map(slot => {
                const meals = state.entries.filter(entry => entry.date === localDate() && entry.slot === slot)
                return <div key={slot} className="dt-tile">
                  <div className="dt-tile-body">
                    <span className="dt-tile-meta">{t(`meals.slot.${slot}`)}</span>
                    {meals.map(meal => <div key={meal.id} style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                      <button type="button" className="dt-textlink dt-tile-title" onClick={() => editEntry(meal)}>{meal.name}</button>
                      <span className="dt-tile-meta"><span style={NUMERIC}>{meal.portions}</span>
                        <span>{t('meals.portions')}</span><span>{t(`meals.mode.${modeOf(meal.mode)}`)}</span></span>
                    </div>)}
                    {meals.length === 0 && <div>
                      <Button size="sm" variant="ghost" icon={<Icon name="plus" size={14}/>}
                        onClick={() => editEntry(emptyEntry(localDate(), slot))}>{t('meals.add')}</Button>
                    </div>}
                  </div>
                </div>
              })}
            </div>
          </Section>

          <div style={SPLIT}>
            <section style={{ flex: '1 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {/* 周表格：行是餐次，列是七天，今天那列用浅底高亮。 */}
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', minWidth: 800, borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: 'var(--dsw-font-xs-13-font-size)' }}>
                  <thead><tr>
                    <th scope="col" style={{ width: 52, padding: '0 0 6px', textAlign: 'left', fontWeight: 400,
                      fontSize: 'var(--dsw-font-xxs-12-font-size)', color: 'var(--dsw-alias-label-caption)' }}>{t('meals.slotLabel')}</th>
                    {days.map(day => {
                      const today = day === localDate()
                      return <th key={day} scope="col" style={{ padding: '6px 8px', textAlign: 'left', borderRadius: '8px 8px 0 0',
                        fontSize: 'var(--dsw-font-xxs-12-font-size)', fontWeight: today ? 600 : 500,
                        color: today ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-tertiary)',
                        background: today ? 'var(--dsw-alias-bg-multi-select)' : 'transparent' }}>
                        {dateLabel(day, { weekday: 'short' })}
                        <span style={{ ...NUMERIC, display: 'block', fontWeight: 400 }}>{dateLabel(day, { day: 'numeric' })}</span>
                      </th>
                    })}
                  </tr></thead>
                  <tbody>
                    {SLOTS.map(slot => <tr key={slot}>
                      <th scope="row" style={{ ...RULE, padding: '10px 0', textAlign: 'left', verticalAlign: 'top', fontWeight: 400,
                        fontSize: 'var(--dsw-font-xxs-12-font-size)', color: 'var(--dsw-alias-label-caption)' }}>{t(`meals.slot.${slot}`)}</th>
                      {days.map(day => {
                        const today = day === localDate()
                        const meals = entries.filter(entry => entry.date === day && entry.slot === slot)
                        return <td key={day} style={{ ...RULE, padding: '6px 8px', verticalAlign: 'top',
                          background: today ? 'var(--dsw-alias-bg-multi-select)' : undefined }}>
                          <div className="dt-event" style={{ padding: 0, border: 0, gap: 4 }}>
                            {meals.map(meal => <div key={meal.id} style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                              <button type="button" className="dt-textlink" style={{ fontSize: 'var(--dsw-font-xs-13-font-size)', lineHeight: '18px', fontWeight: 500 }}
                                onClick={() => editEntry(meal)}>{meal.name}</button>
                              <span style={{ ...META, fontSize: 'var(--dsw-font-xxxs-11-font-size)' }}><span style={NUMERIC}>{meal.portions}</span> {t('meals.portions')}</span>
                            </div>)}
                            {/* 加号默认淡出，悬停这一格才出现，避免 28 个加号铺满整屏。 */}
                            <Button className="dt-reveal" size="sm" variant="ghost" icon={<Icon name="plus" size={12}/>}
                              aria-label={`${day} ${t(`meals.slot.${slot}`)} ${t('meals.add')}`}
                              onClick={() => editEntry(emptyEntry(day, slot))}>{t('meals.add')}</Button>
                          </div>
                        </td>
                      })}
                    </tr>)}
                  </tbody>
                </table>
              </div>
              <Hint>{t('meals.weekHint')}</Hint>
              {entries.length === 0 && <p style={META}>{t('meals.emptyPlan')}</p>}
            </section>

            {/* 右侧栏：把「接下来要做什么」放这里，而不是让右侧空着。 */}
            <aside style={{ flex: '0 1 250px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 20 }}>
              <Section title={t('meals.next')}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingBottom: 10, ...RULE }}>
                    <span style={{ fontSize: 'var(--dsw-font-xs-13-font-size)', fontWeight: 500 }}>{t('meals.tab.shopping')}</span>
                    <span style={META}><span style={NUMERIC}>{needed}</span> {t('meals.needed')}</span>
                    <button type="button" className="dt-textlink" style={{ fontSize: 'var(--dsw-font-xxs-12-font-size)', alignSelf: 'flex-start' }}
                      onClick={() => setTab('shopping')}>{t('meals.review')} →</button>
                  </div>
                  {plans.slice(0, 2).map(plan => <div key={plan.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontSize: 'var(--dsw-font-xs-13-font-size)', fontWeight: 500, overflowWrap: 'anywhere' }}>{plan.name}</span>
                    <span style={META}><span style={NUMERIC}>{plan.portions}</span> {t('meals.portions')}</span>
                  </div>)}
                </div>
              </Section>
              <Section title={t('meals.tab.stock')}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {state.batches.filter(batch => remaining(batch) > 0).slice(0, 3).map(batch => <div key={batch.id}
                    style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, minWidth: 0 }}>
                    <span style={{ fontSize: 'var(--dsw-font-xs-13-font-size)', minWidth: 0, overflowWrap: 'anywhere' }}>{batch.name}</span>
                    <span style={{ ...NUMERIC, fontSize: 'var(--dsw-font-s-14-font-size)', fontWeight: 600 }}>{remaining(batch)}
                      <span style={{ ...META, marginLeft: 2 }}>{t('meals.portions')}</span></span>
                  </div>)}
                  {!state.batches.some(batch => remaining(batch) > 0) && <Hint>{t('meals.emptyStock')}</Hint>}
                </div>
              </Section>
              {plannedFoods(state, week).length > 0 && <Section title={t('meals.weekFoods')}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {plannedFoods(state, week).slice(0, 8).map(item => <div key={`${item.name}|${item.unit}`}
                    style={{ display: 'flex', justifyContent: 'space-between', gap: 8, ...META }}>
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>
                    <span style={{ flex: 'none', ...NUMERIC }}>{Math.round(item.total * 10) / 10} {item.unit}</span>
                  </div>)}
                </div>
              </Section>}
            </aside>
          </div>
        </div>}

        {tab === 'shopping' && <div style={SPLIT}>
          <section style={{ flex: '1 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 20 }}>
            {/* 两个入口：从现有餐单整理，或手工补一条清单里没有的。 */}
            <div className="dt-actions">
              <Button variant="outline" icon={<Icon name="refresh" size={14}/>} disabled={busy || entries.length === 0}
                onClick={() => open('shopping')}>{t('meals.generate')}</Button>
              <Button variant="outline" icon={<Icon name="plus" size={14}/>} disabled={busy}
                onClick={() => editIngredient({ ...EMPTY_INGREDIENT, week })}>{t('meals.supplement')}</Button>
            </div>

            {(['needed', 'available', 'purchased'] as const).map(status => {
              const items = shopping.filter(item => item.status === status)
              return <Section key={status} title={t(`meals.status.${status}`)} count={items.length}>
                {items.length === 0
                  ? status === 'needed' && <Hint>{t('meals.empty_shopping')}</Hint>
                  : <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {items.map(item => <div key={item.id} style={{ ...RULE, display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0, cursor: 'pointer' }}>
                          <input type="checkbox" checked={item.status === 'purchased'} disabled={busy}
                            style={{ width: 16, height: 16, flex: 'none', accentColor: 'var(--dsw-alias-brand-primary)' }}
                            aria-label={`${item.name} ${t('meals.purchased')}`}
                            onChange={() => { void run({ action: 'ingredient_status', id: item.id,
                              ingredient: { status: item.status === 'purchased' ? 'needed' : 'purchased' } }) }}/>
                          <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                            <span style={{ fontSize: 'var(--dsw-font-xs-13-font-size)', lineHeight: 'var(--dsw-font-xs-13-line-height)', overflowWrap: 'anywhere',
                              fontWeight: item.status === 'purchased' ? 400 : 500,
                              color: item.status === 'purchased' ? 'var(--dsw-alias-label-tertiary)' : undefined,
                              textDecoration: item.status === 'purchased' ? 'line-through' : undefined }}>{item.name}</span>
                            <span style={META}>{item.sources.map(source => source.name).join('、') || t('meals.manual_amount')}
                              {item.stale && ` · ${t('meals.stale')}`}</span>
                          </span>
                        </label>
                        <span style={{ ...META, ...NUMERIC, flex: 'none', textAlign: 'right' }}>
                          {item.quantity === null ? t('meals.no_quantity') : `${Math.round(item.quantity * 100) / 100} ${item.unit}`}
                        </span>
                        <Button size="sm" variant="ghost" onClick={() => editIngredient(item)}>{t('meals.adjust')}</Button>
                      </div>)}
                    </div>}
              </Section>
            })}
          </section>

          <aside style={{ flex: '0 1 270px', minWidth: 0 }}>
            <Section title={t('meals.review_shopping')}>
              <p className="dt-hint">{t('meals.shopping_hint')}</p>
              <p className="dt-hint" style={{ paddingTop: 10, ...RULE }}>{t('meals.task_hint')}</p>
            </Section>
          </aside>
        </div>}

        {tab === 'stock' && <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          <Section title={t('meals.tab.stock')} hint={t('meals.stockHint')}
            action={<Button size="sm" variant="primary" icon={<Icon name="plus" size={14}/>}
              onClick={() => editBatch(emptyBatch())}>{t('meals.batchAdd')}</Button>}>
            {state.batches.length > 0
              ? <div className="dt-autogrid dt-autogrid-wide">
                  {/* 备餐批次卡片：余量是这里最该被一眼看到的信息。 */}
                  {state.batches.map(batch => <button key={batch.id} type="button" className="dt-tile"
                    style={TILE_BUTTON} onClick={() => editBatch(batch)}>
                    <span className="dt-tile-body">
                      <span className="dt-tile-head">
                        <span className="dt-tile-meta">{t(`meals.storage.${storageOf(batch.storage)}`)}</span>
                        <span className="dt-tile-meta" style={NUMERIC}>{dateLabel(batch.madeAt, { month: 'numeric', day: 'numeric' })} {t('meals.madeAt')}</span>
                      </span>
                      <span className="dt-tile-title">{batch.name}</span>
                      <span className="dt-tile-meta"><span>{t('meals.total')} <span style={NUMERIC}>{batch.portions}</span> {t('meals.portions')}</span></span>
                      <span className="dt-statcard-value">{remaining(batch)}
                        <span className="dt-statcard-unit">{remaining(batch) > 0 ? t('meals.remaining') : t('meals.usedUp')}</span></span>
                      {batch.plannedDates.length > 0 && <span className="dt-tile-meta" style={{ ...NUMERIC }}>
                        {batch.plannedDates.map(day => dateLabel(day, { month: 'numeric', day: 'numeric' })).join('、')}
                      </span>}
                    </span>
                  </button>)}
                </div>
              : <Hint>{t('meals.emptyStock')}</Hint>}
          </Section>

          <Section title={t('meals.prepPlans')} hint={t('meals.prepHint')}>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {plans.map(plan => <PrepRow key={plan.id} plan={plan} t={t}
                onBatch={() => editBatch({ ...emptyBatch(), name: plan.name, portions: plan.portions, recipeId: plan.recipeId, planId: plan.id })}/>)}
              {plans.length === 0 && <Hint>{t('meals.prepHint')}</Hint>}
            </div>
          </Section>
        </div>}

        {tab === 'draft' && <div style={SPLIT}>
          <section style={{ flex: '1 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Section title={t('meals.tab.draft')} hint={t('meals.draftHint')}
              action={<Button size="sm" variant="outline" icon={<Icon name="ask" size={14}/>} disabled={busy}
                onClick={() => { void run({ action: 'draft_start', week }) }}>{t('meals.draftStart')}</Button>}>
              {drafts.length > 0
                ? <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {drafts.map(draft => <DraftCard key={draft.id} draft={draft} t={t} busy={busy} data={data}
                      onReview={() => editDraft(draft)}
                      onConfirm={() => {
                        void (async () => {
                          const next = await run({ action: 'draft_confirm', id: draft.id, draftVersion: draft.version })
                          // 确认成功就停在草稿页看结果：草稿消失、正式餐单与采购都已更新。
                          if (next) await reload()
                        })()
                      }}/>)}
                  </div>
                : <Hint>{t('meals.emptyDraft')}</Hint>}
            </Section>
          </section>

          {/* 说明为什么要有这一步：助理给的是建议，落盘要人点。 */}
          <aside style={{ flex: '0 1 250px', minWidth: 0 }}>
            <Section title={t('meals.draftAside')}>
              <p className="dt-hint">{t('meals.draftAsideHint')}</p>
            </Section>
          </aside>
        </div>}

        {tab === 'recipes' && <RecipesTab t={t} call={call} busy={busy}
          onFavorite={(id, favorite) => { void run({ action: 'recipe_favorite', id, favorite }) }}
          onPick={async id => {
            // 从菜谱选用：直接开一条新餐次的编辑器，带上名称与原料。
            const detail = await call<RecipeSelection>('GET', `meals/recipes/${id}`)
            editEntry({ ...emptyEntry(localDate(), 'lunch'), name: detail.name, recipeId: id, foods: detail.foods })
          }}/>}
      </main>}

      {/* 抽屉：同一时刻只开一个。 */}
      {panel === 'entry' && editing && <EntryEditor entry={editing} t={t} busy={busy} data={data!} call={call}
        onClose={() => { setEditing(undefined); open(null) }}
        onSave={async entry => { const next = await run({ action: 'entry_save', entry }); if (next) { setEditing(undefined); open(null) } }}
        onRemove={editing.id ? async () => { const next = await run({ action: 'entry_remove', id: editing.id }); if (next) { setEditing(undefined); open(null) } } : undefined}/>}
      {panel === 'ingredient' && ingredient && <IngredientEditor item={ingredient} t={t} busy={busy}
        onClose={() => { setIngredient(undefined); open(null) }}
        onSave={async next => { const ok = await run({ action: 'ingredient_save', ingredient: next }); if (ok) { setIngredient(undefined); open(null) } }}
        onRemove={ingredient.id ? async () => { const ok = await run({ action: 'ingredient_remove', id: ingredient.id }); if (ok) { setIngredient(undefined); open(null) } } : undefined}/>}
      {panel === 'batch' && batching && <BatchEditor batch={batching} t={t} busy={busy}
        onClose={() => { setBatching(undefined); open(null) }}
        onSave={async batch => { const next = await run({ action: 'batch_save', batch }); if (next) { setBatching(undefined); open(null) } }}
        onUse={async (date, portions) => {
          const next = await run({ action: 'batch_use', id: batching.id, use: { date, portions } })
          // 取用后把抽屉里的批次换成最新那份：余量、取用记录都在里面。
          const fresh = next?.state.batches.find(batch => batch.id === batching.id)
          if (fresh) setBatching(fresh)
        }}/>}
      {panel === 'preferences' && <PreferencesEditor preferences={state.preferences} t={t} busy={busy}
        onClose={() => open(null)}
        onSave={async next => { const ok = await run({ action: 'preferences', preferences: next }); if (ok) open(null) }}/>}
      {panel === 'draft' && drafting && <DraftEditor draft={drafting} t={t} busy={busy}
        onClose={() => { setDrafting(undefined); open(null) }}
        onConfirm={async () => { const ok = await run({ action: 'draft_confirm', id: drafting.id, draftVersion: drafting.version }); if (ok) { setDrafting(undefined); open(null) } }}/>}
      {panel === 'shopping' && <ShoppingEditor entries={entries.filter(entry => entry.mode === 'home' && !entry.batchId)}
        selected={entries.filter(entry => entry.mode === 'home' && !entry.batchId).map(entry => entry.id)} t={t} busy={busy}
        onClose={() => open(null)}
        onSave={async ids => { const ok = await run({ action: 'shopping_generate', week, entryIds: ids }); if (ok) open(null) }}/>}
      {panel === 'profile' && <ProfileEditor state={state} t={t} busy={busy} onClose={() => open(null)}
        onSave={async profile => { const next = await run({ action: 'profile_save', profile }); if (next) open(null) }}/>}
    </div>
  </div>
}

/** 封面图：按 `meals/cooking-image` 逐张取，取不到时退回占位。 */
function useImage(call: TaskCall, name: string) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (!name) { setSrc(''); return }
    let alive = true
    call<{ mediaType: string; data: string }>('GET', `meals/cooking-image/${name}`)
      .then(body => { if (alive) setSrc(`data:${body.mediaType};base64,${body.data}`) })
      .catch(() => { if (alive) setSrc('') })
    return () => { alive = false }
  }, [call, name])
  return src
}
function Cover({ call, name, alt, t }: { call: TaskCall; name?: string; alt: string; t: T }) {
  // 封面对旧数据可能缺失：缺了就按「无图」处理，不要把整页渲染打掉。
  const src = useImage(call, (name ?? '').split('/').pop() ?? '')
  return src ? <img className="dt-cover" src={src} alt={alt} loading="lazy" decoding="async"/>
    : <span className="dt-cover-empty">{name ? t('meals.image_unavailable') : t('meals.text_recipe')}</span>
}

/**
 * 菜谱页：按分类浏览、搜索、收藏、看做法、选用。
 *
 * 数据来自随包发布的 HowToCook 目录（373 道菜 + 19 条技巧），只读；收藏存在饮食文档里。
 */
function RecipesTab({ t, call, busy, onFavorite, onPick }: {
  t: T; call: TaskCall; busy: boolean
  onFavorite: (id: string, favorite: boolean) => void; onPick: (id: string) => Promise<void>
}) {
  const [query, setQuery] = useState(''), [onlyFavorites, setOnlyFavorites] = useState(false), [category, setCategory] = useState('')
  const [kind, setKind] = useState<'recipe'|'tip'>('recipe')
  const [detail, setDetail] = useState<RecipeDetail>()
  const search = `q=${encodeURIComponent(query)}${onlyFavorites ? '&favorites=1' : ''}${category ? `&category=${encodeURIComponent(category)}` : ''}&kind=${kind}`
  const { data, error } = usePoll(() => call<{ items: RecipeSummary[]; categories: { name: string; count: number }[] }>('GET', `meals/recipes?${search}`), [call, search])
  const items = data?.items ?? []
  const open = async (id: string) => { setDetail(await call<RecipeDetail>('GET', `meals/recipes/${id}`)) }

  return <section style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
    {/* 筛选行：搜索 + 菜谱/技巧切换 + 只看收藏 */}
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
      <Grow basis={240}>
        <Input aria-label={t('meals.recipeSearch')} placeholder={t('meals.recipeSearch')} icon={<Icon name="search" size={14}/>}
          value={query} onChange={event => setQuery(event.target.value)}/>
      </Grow>
      <span style={{ flex: '0 0 auto', width: 168 }}>
        <SegmentedControl label={t('meals.kindRecipe')} value={kind} onChange={setKind}
          options={[{ value: 'recipe' as const, label: t('meals.kindRecipe') }, { value: 'tip' as const, label: t('meals.kindTip') }]}/>
      </span>
      <Button size="sm" variant={onlyFavorites ? 'primary' : 'outline'} aria-pressed={onlyFavorites}
        icon={<Icon name="decision" size={14}/>} onClick={() => setOnlyFavorites(!onlyFavorites)}>{t('meals.favorites')}</Button>
      <span style={{ ...META, ...NUMERIC }}>{items.length}</span>
    </div>

    {/* 分类用下拉：十几类铺成胶囊会占两行，下拉更省空间。 */}
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
      <span style={{ ...META, flex: 'none' }}>{t('meals.category')}</span>
      <span style={{ flex: '0 1 240px', minWidth: 0 }}>
        <Select label={t('meals.category')} value={category} onChange={setCategory}
          options={[{ value: '', label: t('meals.allCategories') },
            ...(data?.categories ?? []).map(item => ({ value: item.name, label: `${item.name} (${item.count})` }))]}/>
      </span>
    </div>

    {error && <p className="dt-error" role="alert">{error.message}</p>}

    {/* 卡片网格：封面、名称、分类与难度、收藏、选用。 */}
    {items.length > 0
      ? <div className="dt-autogrid">
          {items.map(recipe => <article key={recipe.id} className="dt-tile">
            <button type="button" className="dt-cover-button" onClick={() => { void open(recipe.id) }} aria-label={recipe.name}>
              <Cover call={call} name={recipe.cover} alt={recipe.name} t={t}/>
            </button>
            <div className="dt-tile-body" style={{ flex: 1 }}>
              <div className="dt-tile-head">
                <button type="button" style={PLAIN} className="dt-tile-title" onClick={() => { void open(recipe.id) }}>{recipe.name}</button>
                <Button size="sm" variant="ghost" aria-label={recipe.favorite ? t('meals.unfavorite') : t('meals.favorite')}
                  aria-pressed={recipe.favorite} disabled={busy}
                  style={{ flex: 'none', width: 24, padding: 0, fontSize: 'var(--dsw-font-s-14-font-size)', lineHeight: 1,
                    color: recipe.favorite ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-label-caption)' }}
                  onClick={() => onFavorite(recipe.id, !recipe.favorite)}>{recipe.favorite ? '★' : '☆'}</Button>
              </div>
              <span className="dt-tile-meta">{recipe.category}{recipe.difficulty ? ` · ${recipe.difficulty}` : ''}</span>
              <div className="dt-tile-actions" style={{ justifyContent: 'flex-end' }}>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => { void onPick(recipe.id) }}>{t('meals.useRecipe')}</Button>
              </div>
            </div>
          </article>)}
        </div>
      : <Hint>{t('meals.noRecipe')}</Hint>}

    {/* 详情：左边原料与信息，右边做法正文；正文用 Markdown 渲染，不是原文堆在 <pre> 里。 */}
    {detail && <Sheet title={detail.name} description={`${detail.category}${detail.difficulty ? ` · ${detail.difficulty}` : ''}`}
      width={720} onClose={() => setDetail(undefined)}
      footer={<>
        {detail.sourceUrl && <a className="dt-inline-link" style={{ marginRight: 'auto', fontSize: 'var(--dsw-font-xxs-12-font-size)' }} href={detail.sourceUrl}
          target="_blank" rel="noreferrer">{t('meals.recipeSource')}</a>}
        <Button onClick={() => setDetail(undefined)}>{t('meals.close')}</Button>
        {detail.kind === 'recipe' && <Button variant="primary" disabled={busy}
          onClick={async () => { const id = detail.id; setDetail(undefined); await onPick(id) }}>{t('meals.useRecipe')}</Button>}
      </>}>
      <div className="dt-split dt-split-wide">
        <aside className="dt-split-aside">
          <h4 style={SUBHEAD}>{t('meals.ingredients')}</h4>
          {detail.foods.length > 0
            ? <ul className="dt-plain-list">
                {detail.foods.map((food, at) => <li key={`${food.name}-${at}`} style={{ overflowWrap: 'anywhere' }}>
                  {food.quantity !== null && <span style={{ ...NUMERIC, marginRight: 4, color: 'var(--dsw-alias-label-tertiary)' }}>{food.quantity}{food.unit}</span>}
                  {food.name}
                </li>)}
              </ul>
            : <Hint>{t('meals.recipe_missing')}</Hint>}
        </aside>
        <div className="dt-split-main">
          <h4 style={SUBHEAD}>{t('meals.steps')}</h4>
          <CookingMarkdown text={detail.markdown}/>
        </div>
      </div>
    </Sheet>}
  </section>
}

function PrepRow({ plan, t, onBatch }: { plan: MealPrep; t: T; onBatch: () => void }) {
  return <div style={{ ...RULE, display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0' }}>
    <span style={{ flex: 1, minWidth: 0, fontSize: 'var(--dsw-font-xs-13-font-size)', overflowWrap: 'anywhere' }}>{plan.name}
      <span style={{ ...META, ...NUMERIC, marginLeft: 6 }}>×{plan.portions}</span>
      {plan.stale && <span style={{ ...META, marginLeft: 6 }}>({t('meals.stale')})</span>}</span>
    <Button size="sm" variant="outline" icon={<Icon name="inbox" size={14}/>} onClick={onBatch}>{t('meals.batchAdd')}</Button>
  </div>
}

function DraftCard({ draft, t, busy, data, onReview, onConfirm }: {
  draft: MealDraft; t: T; busy: boolean; data: MealsData
  /** 打开草稿详情。 */
  onReview: () => void
  /** 直接确认；与详情里的确认是同一条命令。 */
  onConfirm: () => void
}) {
  const stale = draft.healthRevision !== data.healthRevision
  return <div className="dt-tile">
    <div className="dt-tile-body">
      <div className="dt-tile-head">
        <span style={{ fontSize: 'var(--dsw-font-xs-13-font-size)', fontWeight: 600 }}>{t('meals.draft')} · <span style={NUMERIC}>{draft.entries.length}</span> {t('meals.meals')}</span>
        {stale && <span style={{ ...META, flex: 'none' }}>{t('meals.draftStale')}</span>}
      </div>
      {draft.rationale && <p style={{ ...META, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{draft.rationale}</p>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        {draft.entries.map(entry => <span key={entry.id} style={{ fontSize: 'var(--dsw-font-xxs-12-font-size)', lineHeight: 'var(--dsw-font-xxs-12-line-height)' }}>
          <span style={NUMERIC}>{entry.date}</span> · {entry.name}<span style={{ ...META, marginLeft: 6 }}>×{entry.portions}</span>
        </span>)}
      </div>
      {/* 两个动作分开：先看详情再决定，或直接确认。按钮文字要说清点哪个会发生什么。 */}
      <div className="dt-tile-actions">
        <Button size="sm" variant="outline" icon={<Icon name="review" size={14}/>} onClick={onReview}>{t('meals.reviewSuggestion')}</Button>
        <Button size="sm" variant="primary" icon={<Icon name="decision" size={14}/>} disabled={busy || draft.entries.length === 0}
          onClick={onConfirm}>{t('meals.confirm')}</Button>
      </div>
    </div>
  </div>
}

/* ---------------------------------------------------------------------------
 * 编辑抽屉：七个面板共用同一套骨架（右侧 Sheet + 底部固定操作条）。
 * ------------------------------------------------------------------------- */

/** 编辑面板的公共外壳：底部固定「取消 / 保存」，左侧可放移除。 */
function Panel({ title, description, t, busy, onClose, onSave, onRemove, saveLabel, saveDisabled, children }: {
  title: string; description?: string; t: T; busy: boolean; onClose: () => void
  onSave: () => void; onRemove?: () => void; saveLabel?: string; saveDisabled?: boolean; children: ReactNode
}) {
  return <Sheet title={title} description={description} onClose={onClose} disabled={busy}
    footer={<>
      <span className="dt-sheet-foot-lead">
        {onRemove && <Button variant="ghost" icon={<Icon name="trash" size={14}/>} disabled={busy} onClick={onRemove}>{t('meals.remove')}</Button>}
      </span>
      <Button disabled={busy} onClick={onClose}>{t('meals.cancel')}</Button>
      <Button variant="primary" disabled={busy || saveDisabled} onClick={onSave}>{busy ? t('meals.saving') : saveLabel ?? t('meals.save')}</Button>
    </>}>
    {children}
  </Sheet>
}

/** 可折叠的一段表单：折叠行沿用 DSH 的披露样式，展开后是这段内容。 */
function Fold({ icon, title, count, defaultOpen, children }: {
  icon: IconName; title: string; count?: number; defaultOpen?: boolean; children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen ?? false)
  return <DisclosureRow icon={<Icon name={icon} size={14}/>} open={open} onToggle={() => setOpen(!open)}
    title={<span style={{ fontSize: 'var(--dsw-font-xs-13-font-size)', fontWeight: 500 }}>{title}
      {count !== undefined && <span style={{ ...META, ...NUMERIC, marginLeft: 6 }}>{count}</span>}</span>}>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 8 }}>{children}</div>
  </DisclosureRow>
}

/** 餐次编辑：日期、餐次、菜谱、名称、份数、方式、每份食材、批次关联、说明。 */
function EntryEditor({ entry, t, busy, data, call, onClose, onSave, onRemove }: {
  entry: MealEntry; t: T; busy: boolean; data: MealsData; call: TaskCall
  onClose: () => void; onSave: (entry: MealEntry) => Promise<void>; onRemove?: () => Promise<void>
}) {
  const [value, setValue] = useState(entry)
  const [recipeQuery, setRecipeQuery] = useState(''), [favorites, setFavorites] = useState(false)
  const patch = (next: Partial<MealEntry>) => setValue(current => ({ ...current, ...next }))
  const food = (at: number, next: Partial<MealFood>) =>
    patch({ foods: value.foods.map((item, index) => index === at ? { ...item, ...next } : item) })
  const search = `q=${encodeURIComponent(recipeQuery)}${favorites ? '&favorites=1' : ''}`
  const { data: recipes } = usePoll(() => call<{ items: RecipeSummary[] }>('GET', `meals/recipes?${search}`), [call, search])

  // 选了菜谱就带出原料：菜谱原文里 `# 可选` 之后的条目跳过，其余作为「菜谱原量」的来源。
  const pick = async (id: string) => {
    const detail = await call<RecipeSelection>('GET', `meals/recipes/${id}`)
    patch({ recipeId: id, name: detail.name, foods: detail.foods })
  }

  return <Panel t={t} busy={busy} title={entry.id ? t('meals.editMeal') : t('meals.addMeal')} description={value.date}
    onClose={onClose} onSave={() => { void onSave({ ...value, foods: value.mode === 'home' ? value.foods : [] }) }}
    onRemove={onRemove} saveDisabled={!value.name.trim()}>
    <div style={PAIR}>
      <Field label={t('meals.date')}><Input type="date" value={value.date} onChange={event => patch({ date: event.target.value })}/></Field>
      <Field label={t('meals.slot')}><Select label={t('meals.slot')} value={value.slot} onChange={slot => patch({ slot })}
        options={SLOTS.map(slot => ({ value: slot as string, label: t(`meals.slot.${slot}`) }))}/></Field>
    </div>

    <Fold icon="search" title={t('meals.recipe')} defaultOpen={!value.recipeId && !value.name}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Grow basis={140}>
          <Input aria-label={t('meals.search')} placeholder={t('meals.search')} icon={<Icon name="search" size={14}/>}
            value={recipeQuery} onChange={event => setRecipeQuery(event.target.value)}/>
        </Grow>
        <Button size="sm" variant={favorites ? 'primary' : 'outline'} aria-pressed={favorites}
          onClick={() => setFavorites(!favorites)}>{t('meals.favorites')}</Button>
      </div>
      <div style={{ maxHeight: 224, overflowY: 'auto' }}>
        {(recipes?.items ?? []).slice(0, 30).map(recipe => <div key={recipe.id}
          style={{ ...RULE, display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0' }}>
          <span style={{ flex: 1, minWidth: 0, fontSize: 'var(--dsw-font-xs-13-font-size)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {recipe.name}<span style={{ ...META, marginLeft: 6 }}>{recipe.category}</span></span>
          <Button size="sm" variant="outline" aria-label={`${t('meals.select_recipe')} ${recipe.name}`}
            onClick={() => { void pick(recipe.id) }}>{t('meals.select_recipe')}</Button>
        </div>)}
      </div>
      {(recipes?.items?.length ?? 0) === 0 && <Hint>{t('meals.no_results')}</Hint>}
      <div style={{ display: 'flex' }}>
        <Button size="sm" variant="ghost" icon={<Icon name="plus" size={14}/>} onClick={() => patch({ recipeId: '', foods: [] })}>{t('meals.manual')}</Button>
      </div>
    </Fold>

    {value.recipeId && <div style={{ padding: 12, borderRadius: 10, background: 'var(--dsw-alias-bg-module-platform)' }}>
      <p style={{ margin: 0, fontSize: 'var(--dsw-font-xs-13-font-size)', fontWeight: 500 }}>{value.name}</p>
      <p style={{ ...META, marginTop: 4 }}>{t('meals.recipe_optional')}</p>
    </div>}

    <Field label={t('meals.name')}><Input value={value.name} maxLength={200} onChange={event => patch({ name: event.target.value })}/></Field>

    <div style={PAIR}>
      <Field label={t('meals.portions')}><Input type="number" min={1} max={1000} value={value.portions}
        onChange={event => patch({ portions: Number(event.target.value) })}/></Field>
      <Field label={t('meals.mode')}><Select label={t('meals.mode')} value={value.mode} onChange={mode => patch({ mode })}
        options={MODES.map(mode => ({ value: mode as string, label: t(`meals.mode.${mode}`) }))}/></Field>
    </div>

    {value.mode === 'home' && <Fold icon="list" title={t('meals.foods')} count={value.foods.length} defaultOpen={value.foods.length > 0}>
      <Hint>{t('meals.per_serving')}</Hint>
      {value.foods.map((item, at) => <div key={at} style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 12,
        border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Grow basis={120}>
            <Input aria-label={`${t('meals.food_name')} ${at + 1}`} value={item.name}
              onChange={event => food(at, { name: event.target.value, origin: 'manual' })}/>
          </Grow>
          <Button size="sm" variant="ghost" icon={<Icon name="trash" size={14}/>} aria-label={`${t('meals.remove')} ${item.name}`}
            onClick={() => patch({ foods: value.foods.filter((_, index) => index !== at) })}/>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
          <Field label={t('meals.quantity')}><Input type="number" min="0.0001" step="any" value={item.quantity ?? ''}
            onChange={event => food(at, { quantity: event.target.value === '' ? null : Number(event.target.value) })}/></Field>
          <Field label={t('meals.unit')}><Input value={item.unit} onChange={event => food(at, { unit: event.target.value, origin: 'manual' })}/></Field>
        </div>
        <Field label={t('meals.basis')}><Input placeholder={t('meals.basis_hint')} value={item.basis}
          onChange={event => food(at, { basis: event.target.value, origin: 'manual' })}/></Field>
        <p style={META}>
          {item.origin === 'recipe' ? t('meals.recipe_amount') : item.origin === 'assistant' ? t('meals.assistant_amount') : t('meals.manual_amount')}
          {item.original && ` · ${item.original}`}
        </p>
      </div>)}
      <div style={{ display: 'flex' }}>
        <Button size="sm" variant="outline" icon={<Icon name="plus" size={14}/>}
          onClick={() => patch({ foods: [...value.foods, { name: '', quantity: null, unit: '', basis: '', origin: 'manual', original: '' }] })}>
          {t('meals.add_food')}
        </Button>
      </div>
    </Fold>}

    <Fold icon="folder" title={t('meals.batch_link')}>
      <Select label={t('meals.batch_link')} value={value.batchId} onChange={batchId => patch({ batchId })}
        options={[{ value: '', label: t('meals.no_batch') },
          ...data.state.batches.map(batch => ({ value: batch.id, label: `${batch.name} · ${remaining(batch)} ${t('meals.remaining')}` }))]}/>
      <Hint>{t('meals.batch_hint')}</Hint>
    </Fold>

    <Field label={t('meals.note')}><textarea className="dt-textarea" rows={3} value={value.note}
      onChange={event => patch({ note: event.target.value })}/></Field>
  </Panel>
}

/** 食材编辑：名称、数量、单位、口径、采购状态、来源原文。 */
function IngredientEditor({ item, t, busy, onClose, onSave, onRemove }: {
  item: MealIngredient; t: T; busy: boolean; onClose: () => void
  onSave: (ingredient: MealIngredient) => Promise<void>; onRemove?: () => Promise<void>
}) {
  const [value, setValue] = useState(item)
  const patch = (next: Partial<MealIngredient>) => setValue(current => ({ ...current, ...next }))
  return <Panel t={t} busy={busy} title={t('meals.adjust')} onClose={onClose} onSave={() => { void onSave(value) }}
    onRemove={onRemove} saveDisabled={!value.name.trim()}>
    <Field label={t('meals.food_name')}><Input value={value.name} maxLength={200} onChange={event => patch({ name: event.target.value })}/></Field>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
      <Field label={t('meals.quantity')}><Input type="number" min="0.0001" step="any" value={value.quantity ?? ''}
        onChange={event => patch({ quantity: event.target.value === '' ? null : Number(event.target.value) })}/></Field>
      <Field label={t('meals.unit')}><Input value={value.unit} onChange={event => patch({ unit: event.target.value })}/></Field>
    </div>
    <Field label={t('meals.basis')}><Input placeholder={t('meals.basis_hint')} value={value.basis}
      onChange={event => patch({ basis: event.target.value })}/></Field>
    <Field label={t('meals.purchase_status')}><Select label={t('meals.purchase_status')} value={value.status}
      onChange={status => patch({ status })}
      options={(['needed', 'available', 'purchased'] as const).map(status => ({ value: status as string, label: t(`meals.status.${status}`) }))}/></Field>
    {value.sources.length > 0 && <Fold icon="hash" title={t('meals.source')} defaultOpen>
      {value.sources.map(source => <p key={source.key} style={{ ...META, overflowWrap: 'anywhere' }}>
        {source.name} · {source.original}
      </p>)}
    </Fold>}
  </Panel>
}

/** 备餐批次：名称、份数、日期、保存方式、计划食用日、取用记录。 */
function BatchEditor({ batch, t, busy, onClose, onSave, onUse }: {
  batch: MealBatch; t: T; busy: boolean; onClose: () => void
  onSave: (batch: MealBatch) => Promise<void>; onUse: (date: string, portions: number) => Promise<void>
}) {
  const [value, setValue] = useState(batch)
  const [date, setDate] = useState(localDate()), [portions, setPortions] = useState(1)
  const [plannedDates, setPlannedDates] = useState(batch.plannedDates.join(', '))
  const patch = (next: Partial<MealBatch>) => setValue(current => ({ ...current, ...next }))
  const left = remaining(batch)
  return <Panel t={t} busy={busy} title={batch.id ? t('meals.view_batch') : t('meals.batch_add')} description={t('meals.batch_hint')}
    onClose={onClose} saveDisabled={!value.name.trim()}
    onSave={() => { void onSave({ ...value, plannedDates: plannedDates ? plannedDates.split(',').map(day => day.trim()).filter(Boolean) : [] }) }}>
    <Field label={t('meals.batch_name')}><Input value={value.name} maxLength={200} onChange={event => patch({ name: event.target.value })}/></Field>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
      <Field label={t('meals.actual_portions')}><Input type="number" min={1} max={1000} value={value.portions}
        onChange={event => patch({ portions: Number(event.target.value) })}/></Field>
      <Field label={t('meals.made_at')}><Input type="date" max={localDate()} value={value.madeAt}
        onChange={event => patch({ madeAt: event.target.value })}/></Field>
    </div>
    <Field label={t('meals.storage')}><Select label={t('meals.storage')} value={value.storage} onChange={storage => patch({ storage })}
      options={STORAGES.map(storage => ({ value: storage as string, label: t(`meals.storage.${storage}`) }))}/></Field>
    <Field label={t('meals.planned_dates')}><Input placeholder={t('meals.planned_dates_hint')} value={plannedDates}
      onChange={event => setPlannedDates(event.target.value)}/></Field>

    {batch.id && <>
      {/* 余量是这里的主数字，取用表单紧跟其后。 */}
      <section style={{ ...RULE, display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 16 }}>
        <p style={{ margin: 0, fontSize: 'var(--dsw-font-xl-24-font-size)', lineHeight: '30px', fontWeight: 600, ...NUMERIC }}>{left}
          <span style={{ ...META, marginLeft: 6, fontWeight: 400 }}>{left > 0 ? t('meals.remaining') : t('meals.used_up')}</span></p>
        <p style={META}>{t('meals.total')} <span style={NUMERIC}>{batch.portions}</span> {t('meals.portions')}</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
          <Field label={t('meals.take_portions')}><Input type="number" min={1} max={left} value={portions} disabled={left === 0}
            onChange={event => setPortions(Number(event.target.value))}/></Field>
          <Field label={t('meals.take_date')}><Input type="date" value={date} onChange={event => setDate(event.target.value)}/></Field>
        </div>
        <div style={{ display: 'flex' }}>
          <Button variant="outline" icon={<Icon name="inbox" size={14}/>} disabled={busy || left === 0}
            onClick={() => { void onUse(date, portions) }}>{t('meals.take')}</Button>
        </div>
      </section>
      <Section title={t('meals.take_history')}>
        {batch.uses.length > 0
          ? <div style={{ display: 'flex', flexDirection: 'column' }}>
              {batch.uses.map(use => <div key={use.id} style={{ ...RULE, ...NUMERIC, display: 'flex', justifyContent: 'space-between',
                gap: 12, padding: '6px 0', fontSize: 'var(--dsw-font-xs-13-font-size)' }}>
                <span>{use.date}</span><span>{use.portions} {t('meals.portions')}</span>
              </div>)}
            </div>
          : <Hint>{t('meals.none_used')}</Hint>}
      </Section>
    </>}
  </Panel>
}

/** 饮食偏好：谈餐单时作为上下文交给助理，五项自由文本 + 用餐人数。 */
function PreferencesEditor({ preferences, t, busy, onClose, onSave }: {
  preferences: MealPreferences; t: T; busy: boolean; onClose: () => void; onSave: (preferences: MealPreferences) => Promise<void>
}) {
  const [value, setValue] = useState(preferences)
  const patch = (next: Partial<MealPreferences>) => setValue(current => ({ ...current, ...next }))
  const fields = [
    ['goal', t('meals.goal'), t('meals.goal_hint')],
    ['activity', t('meals.activity'), ''],
    ['restrictions', t('meals.restrictions'), ''],
    ['prepTime', t('meals.prep_time'), ''],
    ['notes', t('meals.preferences_notes'), ''],
  ] as const
  return <Panel t={t} busy={busy} title={t('meals.preferences')} description={t('meals.health_context')} onClose={onClose}
    onSave={() => { void onSave(value) }}>
    {fields.map(([key, label, hint]) => <Field key={key} label={label} hint={hint || undefined}>
      <textarea className="dt-textarea" rows={2} value={value[key]} onChange={event => patch({ [key]: event.target.value })}/>
    </Field>)}
    <Field label={t('meals.people')}><Input type="number" min={1} value={value.people}
      onChange={event => patch({ people: Number(event.target.value) })}/></Field>
  </Panel>
}

/** 草稿确认：列出建议餐次与依据，确认后才写进正式餐单。 */
function DraftEditor({ draft, t, busy, onClose, onConfirm }: {
  draft: MealDraft; t: T; busy: boolean; onClose: () => void; onConfirm: () => void
}) {
  return <Panel t={t} busy={busy} title={t('meals.draft')} description={t('meals.per_serving')} onClose={onClose}
    onSave={onConfirm} saveLabel={t('meals.confirm')}>
    {draft.rationale && <Section title={t('meals.rationale')}>
      <p style={{ ...META, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{draft.rationale}</p>
    </Section>}
    {draft.prepSteps && <Section title={t('meals.steps')}>
      <p style={{ ...META, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{draft.prepSteps}</p>
    </Section>}
    <Section title={t('meals.draft_count', { count: String(draft.entries.length) })}>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {draft.entries.map(entry => <div key={`${entry.date}-${entry.slot}-${entry.name}`}
          style={{ ...RULE, display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, padding: '6px 0' }}>
          <span style={{ minWidth: 0, fontSize: 'var(--dsw-font-xs-13-font-size)', overflowWrap: 'anywhere' }}>
            <span style={NUMERIC}>{entry.date}</span> {t(`meals.slot.${slotOf(entry.slot)}`)} · {entry.name}</span>
          <span style={{ ...META, ...NUMERIC, flex: 'none' }}>{entry.portions} {t('meals.portions')}</span>
        </div>)}
      </div>
    </Section>
  </Panel>
}

/** 采购范围：确认从哪些餐次生成清单，默认选中所有在家吃的。 */
function ShoppingEditor({ entries, selected, t, busy, onClose, onSave }: {
  entries: MealEntry[]; selected: string[]; t: T; busy: boolean; onClose: () => void; onSave: (ids: string[]) => void
}) {
  const [value, setValue] = useState(selected)
  const toggle = (id: string) => setValue(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id])
  return <Panel t={t} busy={busy} title={t('meals.review_shopping')} description={t('meals.shopping_hint')} onClose={onClose}
    onSave={() => onSave(value)} saveLabel={t('meals.generate')} saveDisabled={value.length === 0}>
    <div className="dt-actions">
      <Button size="sm" variant="ghost" onClick={() => setValue(entries.map(entry => entry.id))}>{t('meals.select_all')}</Button>
      <Button size="sm" variant="ghost" onClick={() => setValue([])}>{t('meals.clear')}</Button>
    </div>
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {entries.map(entry => <label key={entry.id} style={{ ...RULE, display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', cursor: 'pointer' }}>
        <input type="checkbox" checked={value.includes(entry.id)} onChange={() => toggle(entry.id)}
          style={{ width: 16, height: 16, flex: 'none', accentColor: 'var(--dsw-alias-brand-primary)' }}
          aria-label={`${entry.date} ${entry.name}`}/>
        <span style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <span style={{ fontSize: 'var(--dsw-font-xs-13-font-size)', overflowWrap: 'anywhere' }}>{entry.name}</span>
          <span style={META}><span style={NUMERIC}>{entry.date}</span> · {t(`meals.slot.${slotOf(entry.slot)}`)} · {entry.portions} {t('meals.portions')}</span>
        </span>
      </label>)}
    </div>
    {value.length === 0 && <p className="dt-error">{t('meals.empty_selection')}</p>}
  </Panel>
}

/** 身体档案：健康数据在这边落成本地档案，配额由它推导。 */
function ProfileEditor({ state, t, busy, onClose, onSave }: {
  state: MealsState; t: T; busy: boolean; onClose: () => void; onSave: (profile: MealsState['profile']) => Promise<void>
}) {
  const [value, setValue] = useState(state.profile)
  const patch = (next: Partial<MealsState['profile']>) => setValue(current => ({ ...current, ...next }))
  const number = (input: string) => input === '' ? null : Number(input)
  return <Panel t={t} busy={busy} title={t('meals.profile')} description={t('meals.profileHint')} onClose={onClose}
    onSave={() => { void onSave(value) }}>
    <div className="dt-grid3">
      <Field label={t('meals.weight')}><Input type="number" step="0.1" value={value.weightKg ?? ''}
        onChange={event => patch({ weightKg: number(event.target.value) })}/></Field>
      <Field label={t('meals.height')}><Input type="number" value={value.heightCm ?? ''}
        onChange={event => patch({ heightCm: number(event.target.value) })}/></Field>
      <Field label={t('meals.bodyFat')}><Input type="number" step="0.1" value={value.bodyFatPercent ?? ''}
        onChange={event => patch({ bodyFatPercent: number(event.target.value) })}/></Field>
    </div>
    <Field label={t('meals.goal')}><Select label={t('meals.goal')} value={value.goal}
      onChange={goal => patch({ goal: goal as MealsState['profile']['goal'] })}
      options={(['cut', 'maintain', 'bulk'] as const).map(goal => ({ value: goal as string, label: t(`meals.goal.${goal}`) }))}/></Field>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
      <Field label={t('meals.trainingDays')}><Input type="number" min={0} max={7} value={value.trainingDays}
        onChange={event => patch({ trainingDays: Number(event.target.value) })}/></Field>
      <Field label={t('meals.trainingTime')}><Select label={t('meals.trainingTime')} value={value.trainingTime}
        onChange={time => patch({ trainingTime: time as MealsState['profile']['trainingTime'] })}
        options={(['morning', 'noon', 'evening'] as const).map(time => ({ value: time as string, label: t(`meals.training.${time}`) }))}/></Field>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
      <Field label={t('meals.proteinPerKg')} hint={t('meals.optional')}><Input type="number" step="0.1" placeholder="1.6"
        value={value.proteinPerKg ?? ''} onChange={event => patch({ proteinPerKg: number(event.target.value) })}/></Field>
      <Field label={t('meals.fatPerKg')} hint={t('meals.optional')}><Input type="number" step="0.1" placeholder="0.8"
        value={value.fatPerKg ?? ''} onChange={event => patch({ fatPerKg: number(event.target.value) })}/></Field>
    </div>
  </Panel>
}
