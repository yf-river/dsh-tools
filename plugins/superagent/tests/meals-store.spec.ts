import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/app/store.ts'
import { Meals, MealsError } from '../src/app/meals/store.ts'
import { EMPTY_MEALS, emptyEntry, localDate, weekOf, type MealPreferences } from '../src/app/meals/model.ts'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).reverse().forEach(cleanup => cleanup()))

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'superagent-meals-'))
  const store = new Store(join(dir, 'state.sqlite'))
  cleanups.push(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  return { dir, store, meals: new Meals(store) }
}

const week = '2026-11-16'
const preferences: MealPreferences = { goal: '减脂', activity: '每周三练', restrictions: '不吃香菜', people: 1, prepTime: '周日两小时', notes: '' }

it('starts from an empty state with revision zero', () => {
  const { meals } = fixture()
  expect(meals.read()).toMatchObject({ revision: 0, healthRevision: 0, state: EMPTY_MEALS })
})

it('saves a meal entry and bumps the revision', () => {
  const { meals } = fixture()
  const saved = meals.apply({ action: 'entry_save', entry: emptyEntry(week, 'lunch'), revision: 0 })
  expect(saved.revision).toBe(1)
  expect(saved.state.entries).toHaveLength(1)
  expect(saved.state.entries[0]!.id).not.toBe('')
})

it('rejects a write whose revision is stale', () => {
  const { meals } = fixture()
  const first = meals.apply({ action: 'preferences', preferences, revision: 0 })
  expect(first.revision).toBe(1)
  // 用旧 revision 再写会被拒绝，避免覆盖别人的修改。
  expect(() => meals.apply({ action: 'preferences', preferences, revision: 0 })).toThrow(MealsError)
})

it('removes an entry and its generated shopping lines', () => {
  const { meals } = fixture()
  const food = { name: '鸡胸', quantity: 150, unit: 'g', basis: '生重', origin: 'manual', original: '' }
  let data = meals.apply({ action: 'entry_save', entry: { ...emptyEntry(week), foods: [food] }, revision: 0 })
  data = meals.apply({ action: 'shopping_generate', week, revision: data.revision })
  expect(data.state.shopping).toHaveLength(1)
  data = meals.apply({ action: 'entry_remove', id: data.state.entries[0]!.id, revision: data.revision })
  data = meals.apply({ action: 'shopping_generate', week, revision: data.revision })
  expect(data.state.shopping[0]!.stale).toBe(true)
})

it('marks a purchased ingredient without losing its identity on regeneration', () => {
  const { meals } = fixture()
  const food = { name: '米', quantity: 100, unit: 'g', basis: '生重', origin: 'manual', original: '' }
  let data = meals.apply({ action: 'entry_save', entry: { ...emptyEntry(week), foods: [food] }, revision: 0 })
  data = meals.apply({ action: 'shopping_generate', week, revision: data.revision })
  const id = data.state.shopping[0]!.id
  data = meals.apply({ action: 'ingredient_status', id, ingredient: { status: 'purchased' }, revision: data.revision })
  expect(data.state.shopping[0]).toMatchObject({ id, status: 'purchased' })
  data = meals.apply({ action: 'shopping_generate', week, revision: data.revision })
  expect(data.state.shopping.find(item => item.id === id)).toMatchObject({ status: 'purchased' })
})

it('takes portions from a batch and refuses to overdraw it', () => {
  const { meals } = fixture()
  let data = meals.apply({ action: 'batch_save', batch: { id: '', name: '鸡胸饭', portions: 3, madeAt: week,
    storage: 'frozen', plannedDates: [], recipeId: '', planId: '', uses: [] }, revision: 0 })
  const batch = data.state.batches[0]!
  data = meals.apply({ action: 'batch_use', id: batch.id, use: { date: week, portions: 2 }, revision: data.revision })
  expect(data.state.batches[0]!.uses).toHaveLength(1)
  expect(() => meals.apply({ action: 'batch_use', id: batch.id, use: { date: week, portions: 5 }, revision: data.revision }))
    .toThrow('取用份数超过剩余')
})

it('turns a confirmed draft into the real week plan', () => {
  const { meals } = fixture()
  let data = meals.apply({ action: 'draft_start', week, revision: 0 })
  const draft = data.state.drafts[0]!
  const entry = { ...emptyEntry(week), id: 'draft-entry', name: '牛肉饭' }
  data = meals.apply({ action: 'draft_save', draft: { ...draft, entries: [entry] }, revision: data.revision })
  const saved = data.state.drafts[0]!
  expect(saved.version).toBe(1)
  data = meals.apply({ action: 'draft_confirm', id: draft.id, draftVersion: saved.version, revision: data.revision })
  expect(data.state.entries.map(item => item.name)).toEqual(['牛肉饭'])
  expect(data.state.drafts[0]!.status).toBe('confirmed')
})

it('refuses to confirm a draft that moved on', () => {
  const { meals } = fixture()
  let data = meals.apply({ action: 'draft_start', week, revision: 0 })
  const draft = data.state.drafts[0]!
  data = meals.apply({ action: 'draft_save', draft: { ...draft, entries: [] }, revision: data.revision })
  expect(() => meals.apply({ action: 'draft_confirm', id: draft.id, draftVersion: 0, revision: data.revision }))
    .toThrow(MealsError)
})

it('bumps the profile revision so older drafts read as stale', () => {
  const { meals } = fixture()
  let data = meals.apply({ action: 'draft_start', week, revision: 0 })
  expect(data.healthRevision).toBe(0)
  data = meals.apply({ action: 'profile_save', profile: { ...EMPTY_MEALS.profile, weightKg: 70 }, revision: data.revision })
  expect(data.healthRevision).toBe(1)
  // 草稿记录的版本仍是 0，与当前 1 不同即为过期。
  expect(data.state.drafts[0]!.healthRevision).toBe(0)
})

it('adds a manually supplemented ingredient', () => {
  const { meals } = fixture()
  const data = meals.apply({ action: 'ingredient_save', ingredient: { name: '厨房纸', week, quantity: 1, unit: '包' }, revision: 0 })
  expect(data.state.shopping[0]).toMatchObject({ name: '厨房纸', manual: true, status: 'needed' })
})

it('marks shopping and prep stale when their source meal changes', () => {
  const { meals } = fixture()
  const week = weekOf(localDate())
  // 先排一餐、生成采购与备餐，再把这一餐的份数改掉。
  const entry = emptyEntry(week, 'lunch')
  const saved = meals.apply({ action: 'entry_save', entry: { ...entry, name: '鸡胸糙米饭', foods: [
    { name: '鸡胸', quantity: 150, unit: 'g', basis: '', origin: 'manual', original: '' },
  ] }, revision: 0 })
  const id = saved.state.entries[0]!.id
  const generated = meals.apply({ action: 'shopping_generate', week, revision: saved.revision })
  expect(generated.state.shopping.length).toBeGreaterThan(0)
  expect(generated.state.shopping.every(item => !item.stale)).toBe(true)

  // 改动这一餐：由它派生的采购项应标为过期，而不是被删掉。
  const changed = meals.apply({ action: 'entry_save', entry: { ...saved.state.entries[0]!, portions: 3 }, revision: generated.revision })
  expect(changed.state.shopping.every(item => item.stale)).toBe(true)
  expect(changed.state.entries[0]!.id).toBe(id)
})
