import { describe, expect, it } from 'vitest'
import { foodKey, generatePlans, generateShopping, recipeFoods, weekDates } from '../src/app/meals/generate.ts'
import { EMPTY_MEALS, type MealEntry, type MealsState } from '../src/app/meals/model.ts'

const week = '2026-11-16'
function state(over: Partial<MealsState> = {}): MealsState {
  return { ...EMPTY_MEALS, preferences: { ...EMPTY_MEALS.preferences }, profile: { ...EMPTY_MEALS.profile }, ...over }
}
function entry(over: Partial<MealEntry> = {}): MealEntry {
  return { id: 'e1', date: week, slot: 'lunch', name: '鸡胸饭', portions: 2, mode: 'home', recipeId: '', batchId: '', foods: [], note: '', ...over }
}

describe('foodKey', () => {
  it('merges only when unit and basis are both stated', () => {
    const full = { name: '鸡胸', quantity: 200, unit: 'g', basis: '生重', origin: 'manual', original: '' }
    expect(foodKey(full, 'src')).toBe(JSON.stringify(['鸡胸', 'g', '生重']))
    // 任一字段缺失就退化成来源唯一键，永不合并。
    for (const missing of [{ unit: '' }, { basis: '' }, { quantity: null }]) {
      expect(foodKey({ ...full, ...missing }, 'src')).toBe('source:src')
    }
  })

  it('treats a different basis as a different ingredient', () => {
    const raw = { name: '米', quantity: 100, unit: 'g', basis: '生重', origin: 'manual', original: '' }
    const cooked = { ...raw, basis: '熟重' }
    expect(foodKey(raw, 'a')).not.toBe(foodKey(cooked, 'b'))
  })
})

describe('generateShopping', () => {
  it('multiplies each serving amount by the entry portions', () => {
    const s = state({ entries: [entry({ foods: [{ name: '鸡胸', quantity: 150, unit: 'g', basis: '生重', origin: 'manual', original: '' }] })] })
    const shopping = generateShopping(s, week)
    expect(shopping).toHaveLength(1)
    expect(shopping[0]).toMatchObject({ name: '鸡胸', quantity: 300, status: 'needed' })
  })

  it('sums the same ingredient across meals and keeps every source', () => {
    const food = { name: '鸡胸', quantity: 100, unit: 'g', basis: '生重', origin: 'manual', original: '' }
    const s = state({ entries: [
      entry({ id: 'a', foods: [food] }),
      entry({ id: 'b', date: '2026-11-17', foods: [food] }),
    ] })
    const shopping = generateShopping(s, week)
    expect(shopping).toHaveLength(1)
    expect(shopping[0]!.quantity).toBe(400)
    expect(shopping[0]!.sources.map(item => item.key)).toEqual(['a:0', 'b:0'])
  })

  it('keeps unmergeable amounts as separate lines', () => {
    const s = state({ entries: [entry({ foods: [
      { name: '鸡蛋', quantity: 2, unit: '个', basis: '个数', origin: 'manual', original: '' },
      { name: '鸡蛋', quantity: 100, unit: 'g', basis: '生重', origin: 'manual', original: '' },
    ] })] })
    expect(generateShopping(s, week)).toHaveLength(2)
  })

  it('ignores food eaten out and meals already backed by a batch', () => {
    const food = { name: '鸡胸', quantity: 100, unit: 'g', basis: '生重', origin: 'manual', original: '' }
    const s = state({ entries: [
      entry({ id: 'out', mode: 'delivery', foods: [food] }),
      entry({ id: 'batch', batchId: 'b1', foods: [food] }),
    ] })
    expect(generateShopping(s, week)).toHaveLength(0)
  })

  it('keeps a purchased ingredient checked and marks disappeared ones stale', () => {
    const food = { name: '米', quantity: 100, unit: 'g', basis: '生重', origin: 'manual', original: '' }
    const first = generateShopping(state({ entries: [entry({ foods: [food] })] }), week)
    const purchased = first.map(item => ({ ...item, status: 'purchased' }))
    // 同一条目再次生成：身份与勾选状态保留。
    const again = generateShopping(state({ entries: [entry({ foods: [food] })], shopping: purchased }), week)
    expect(again[0]).toMatchObject({ id: first[0]!.id, status: 'purchased' })
    // 餐次被去掉后，旧的采购条目变 stale，不参与本周合并。
    const gone = generateShopping(state({ entries: [], shopping: purchased }), week)
    expect(gone.find(item => item.id === first[0]!.id)).toMatchObject({ stale: true })
  })

  it('leaves other weeks and manual lines untouched', () => {
    const manual = { name: '纸巾', quantity: 1, unit: '包', basis: '', origin: 'manual', original: '', id: 'm1',
      week, status: 'needed', manual: true, groupKey: '', sources: [], stale: false }
    const other = { ...manual, id: 'o1', week: '2026-11-23' }
    const s = state({ shopping: [manual, other] })
    const result = generateShopping(s, week)
    expect(result.map(item => item.id)).toEqual(expect.arrayContaining(['m1', 'o1']))
  })

  it('honours an explicit selection of entries', () => {
    const food = { name: '米', quantity: 100, unit: 'g', basis: '生重', origin: 'manual', original: '' }
    const s = state({ entries: [entry({ id: 'a', foods: [food] }), entry({ id: 'b', foods: [food] })] })
    const shopping = generateShopping(s, week, ['a'])
    expect(shopping).toHaveLength(1)
    expect(shopping[0]!.quantity).toBe(200)
  })
})

describe('generatePlans', () => {
  it('groups meals of the same recipe and sums their portions', () => {
    const s = state({ entries: [
      entry({ id: 'a', recipeId: 'r1', portions: 2 }),
      entry({ id: 'b', date: '2026-11-18', recipeId: 'r1', portions: 3 }),
    ] })
    const plans = generatePlans(s, week, '先解冻')
    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({ recipeId: 'r1', portions: 5, steps: '先解冻' })
    expect(plans[0]!.entryIds).toEqual(['a', 'b'])
  })

  it('groups by name when a meal has no recipe', () => {
    const s = state({ entries: [entry({ id: 'a', name: '自制沙拉' }), entry({ id: 'b', name: '自制沙拉' })] })
    expect(generatePlans(s, week)).toHaveLength(1)
  })

  it('keeps the plan id so batches that reference it survive regeneration', () => {
    const s = state({ entries: [entry({ id: 'a', recipeId: 'r1' })] })
    const first = generatePlans(s, week)
    const again = generatePlans(state({ entries: s.entries, plans: first }), week)
    expect(again[0]!.id).toBe(first[0]!.id)
  })

  it('marks a plan stale when a batch still references it but the meals are gone', () => {
    const s = state({ entries: [entry({ id: 'a', recipeId: 'r1' })] })
    const plans = generatePlans(s, week)
    const batch = { id: 'b1', name: '鸡胸饭', portions: 4, madeAt: week, storage: 'frozen',
      plannedDates: [], recipeId: 'r1', planId: plans[0]!.id, uses: [] }
    const next = generatePlans(state({ entries: [], plans, batches: [batch] }), week)
    expect(next.find(plan => plan.id === plans[0]!.id)).toMatchObject({ stale: true })
  })
})

describe('recipeFoods', () => {
  it('reads list items and skips the optional section', () => {
    const raw = ['# 主料', '- 鸡胸 200g', '* 米 100g', '# 可选', '- 香菜', '- 辣椒'].join('\n')
    expect(recipeFoods(raw).map(food => food.name)).toEqual(['鸡胸 200g', '米 100g'])
  })

  it('skips one line marked optional inside the main section', () => {
    expect(recipeFoods('- 鸡胸 200g\n- 香菜（可选）')).toHaveLength(1)
  })

  it('keeps the original text because recipes give no standard weights', () => {
    expect(recipeFoods('- 盐 适量')[0]).toMatchObject({ name: '盐 适量', original: '盐 适量', quantity: null, origin: 'recipe' })
  })
})

describe('weekDates', () => {
  it('returns the seven days starting on the week value', () => {
    expect(weekDates(week)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'])
  })
})
