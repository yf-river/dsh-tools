/**
 * 采购清单合并与备餐分组，移植自 Multica 的 `server/internal/meals/generate.go`。
 *
 * 两条规则保持原样，它们是这套算法正确性的关键：
 * - 只有「单位 + 口径」都明确且一致时，两条食材才允许合并数量；否则各自保留原文，
 *   因为「2 个」和「300 克」加在一起是没有意义的。
 * - 食材数量是**每份**用量，合并时乘以该餐次的份数。
 */
import { randomUUID } from 'node:crypto'
import type { MealEntry, MealFood, MealIngredient, MealPrep, MealsState } from './model.ts'
import { weekOf } from './model.ts'

/** 食材的合并键。用量口径不完整时退化成来源唯一键，永不与他人合并。 */
export function foodKey(food: MealFood, source: string): string {
  if (food.quantity === null || food.unit === '' || food.basis === '') return `source:${source}`
  return JSON.stringify([food.name, food.unit, food.basis])
}

/**
 * 重新生成某一周的采购清单。
 *
 * 已存在的同名同口径条目保留 id、状态与手工编辑内容，所以用户勾过的「已购买」不会丢。
 * 本周不再出现的条目若之前有来源，会被标为 `stale` 而不是直接删除，避免误删用户补录的东西。
 */
export function generateShopping(state: MealsState, week: string, selection: readonly string[] = []): MealIngredient[] {
  const desired: MealIngredient[] = []
  const index = new Map<string, number>()
  const chosen = new Set(selection)
  for (const entry of state.entries) {
    if (weekOf(entry.date) !== week || entry.mode !== 'home' || entry.batchId !== '') continue
    if (selection.length > 0 && !chosen.has(entry.id)) continue
    entry.foods.forEach((food, at) => {
      const source = `${entry.id}:${at}`
      const key = foodKey(food, source)
      // 每份用量乘以份数，才是这次要买的总量。
      const quantity = food.quantity === null ? null : food.quantity * entry.portions
      const existing = index.get(key)
      if (existing === undefined) {
        index.set(key, desired.length)
        desired.push({ ...food, quantity, groupKey: key, id: randomUUID(), week, status: 'needed',
          manual: false, sources: [{ key: source, name: entry.name, original: food.original }], stale: false })
        return
      }
      const item = desired[existing]!
      item.quantity = (item.quantity ?? 0) + (quantity ?? 0)
      item.sources.push({ key: source, name: entry.name, original: food.original })
    })
  }

  const used = new Set<number>()
  for (const item of desired) {
    const key = foodKey(item, item.sources[0]!.key)
    for (const [at, old] of state.shopping.entries()) {
      if (old.week !== week || old.sources.length === 0 || used.has(at)) continue
      if ((old.groupKey || foodKey(old, old.sources[0]!.key)) !== key) continue
      // 沿用旧条目的身份与用户改动：勾选状态、手工补录的数量。
      item.id = old.id
      item.status = old.status
      item.manual = old.manual
      if (old.manual) {
        item.name = old.name; item.original = old.original; item.quantity = old.quantity
        item.unit = old.unit; item.basis = old.basis; item.origin = old.origin
      }
      used.add(at)
      break
    }
  }

  const retained: MealIngredient[] = []
  for (const [at, old] of state.shopping.entries()) {
    if (old.week !== week || old.sources.length === 0) retained.push(old)
    else if (!used.has(at)) retained.push({ ...old, stale: true })
  }
  return [...retained, ...desired]
}

/**
 * 按菜谱或菜名把本周要做的餐次归并成备餐批次。
 *
 * 已存在的同名批次保留 id，因为实际库存可能引用它；不再出现的批次若被库存或任务引用，
 * 会标 `stale` 而不是消失。
 */
export function generatePlans(state: MealsState, week: string, steps = ''): MealPrep[] {
  const groups = new Map<string, number>()
  const plans: MealPrep[] = []
  for (const entry of state.entries) {
    if (weekOf(entry.date) !== week || entry.mode !== 'home' || entry.batchId !== '') continue
    const key = entry.recipeId || entry.name
    const at = groups.get(key)
    if (at !== undefined) {
      plans[at]!.portions += entry.portions
      plans[at]!.entryIds.push(entry.id)
      continue
    }
    groups.set(key, plans.length)
    plans.push({ id: randomUUID(), week, name: entry.name, recipeId: entry.recipeId,
      portions: entry.portions, entryIds: [entry.id], steps, stale: false })
  }
  for (const plan of plans) {
    const old = state.plans.find(item => item.week === week
      && ((item.recipeId !== '' && item.recipeId === plan.recipeId) || (item.recipeId === '' && item.name === plan.name)))
    if (old) plan.id = old.id
  }
  const kept: MealPrep[] = []
  for (const old of state.plans) {
    if (old.week !== week) { kept.push(old); continue }
    const present = plans.some(next => next.id === old.id)
    const referenced = state.batches.some(batch => batch.planId === old.id)
    if (!present && referenced) kept.push({ ...old, stale: true })
  }
  return [...kept, ...plans]
}

/**
 * 从菜谱的 Markdown 原料表提取食材。
 *
 * `#` 标题切换可选区段，含「可选」的行不计入采购；其余 `- ` / `* ` 列表项按原文保留，
 * 因为菜谱里写的是「适量」「一把」，并没有标准克数。
 */
export function recipeFoods(raw: string): MealFood[] {
  const foods: MealFood[] = []
  let optional = false
  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim()
    if (line.startsWith('#')) { optional = line.includes('可选'); continue }
    if (optional || line.includes('可选')) continue
    if (!line.startsWith('- ') && !line.startsWith('* ')) continue
    const name = line.slice(2).trim()
    if (name) foods.push({ name, quantity: null, unit: '', basis: '', origin: 'recipe', original: name })
  }
  return foods
}

/** 一周的七天日期。 */
export function weekDates(week: string): string[] {
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(`${week}T12:00:00`)
    date.setDate(date.getDate() + index)
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  })
}

/** 每份用量换算成一餐的总量，供营养面板汇总。 */
export function entryFoods(entry: MealEntry): MealFood[] {
  return entry.foods.map(food => ({ ...food, quantity: food.quantity === null ? null : food.quantity * entry.portions }))
}
