/**
 * 饮食规划的数据契约，对齐 Multica 的 meals 模块。
 *
 * 网络字段用 snake_case，包内对象用 camelCase；`mealsWire()` 负责两者之间的转换，与
 * Multica 的 `mealWire` 同一套映射，便于以后互导数据。
 */
import { z } from 'zod'

const FoodSchema = z.object({
  name: z.string(),
  quantity: z.number().finite().positive().nullable().default(null),
  unit: z.string().default(''),
  basis: z.string().default(''),
  origin: z.string().default('manual'),
  original: z.string().default(''),
})
export type MealFood = z.infer<typeof FoodSchema>

export const MealEntrySchema = z.object({
  id: z.string().default(''), date: z.string(), slot: z.string(), name: z.string(),
  portions: z.number().int().positive(), mode: z.string().default('home'),
  recipe_id: z.string().default(''), batch_id: z.string().default(''),
  foods: z.array(FoodSchema).default([]), note: z.string().default(''),
}).transform(({ recipe_id, batch_id, ...entry }) => ({ ...entry, recipeId: recipe_id, batchId: batch_id }))
export type MealEntry = z.output<typeof MealEntrySchema>

const IngredientSchema = FoodSchema.extend({
  group_key: z.string().default(''), id: z.string(), week: z.string(), status: z.string(),
  manual: z.boolean().default(false),
  sources: z.array(z.object({ key: z.string(), name: z.string(), original: z.string().default('') })).default([]),
  stale: z.boolean().default(false),
}).transform(({ group_key, ...food }) => ({ ...food, groupKey: group_key }))
export type MealIngredient = z.infer<typeof IngredientSchema>

const UseSchema = z.object({ id: z.string(), date: z.string(), portions: z.number().int().positive() })

export const BatchSchema = z.object({
  id: z.string().default(''), name: z.string(), portions: z.number().int().positive(),
  made_at: z.string(), storage: z.string(), planned_dates: z.array(z.string()).default([]),
  recipe_id: z.string().default(''), plan_id: z.string().default(''), uses: z.array(UseSchema).default([]),
}).transform(({ made_at, planned_dates, recipe_id, plan_id, ...batch }) => ({ ...batch, madeAt: made_at, plannedDates: planned_dates, recipeId: recipe_id, planId: plan_id }))
export type MealBatch = z.output<typeof BatchSchema>

const PreferencesSchema = z.object({
  goal: z.string().default(''), activity: z.string().default(''), restrictions: z.string().default(''),
  people: z.number().int().positive().default(1), prep_time: z.string().default(''), notes: z.string().default(''),
}).transform(({ prep_time, ...rest }) => ({ ...rest, prepTime: prep_time }))
export type MealPreferences = z.output<typeof PreferencesSchema>

export const DraftSchema = z.object({
  preferences: PreferencesSchema.optional(), version: z.number().int().default(0), id: z.string(), week: z.string(),
  health_revision: z.number().int().default(0), rationale: z.string().default(''),
  entries: z.array(MealEntrySchema).default([]), prep_steps: z.string().default(''), status: z.string(),
}).transform(({ health_revision, prep_steps, ...draft }) => ({ ...draft, healthRevision: health_revision, prepSteps: prep_steps }))
export type MealDraft = z.output<typeof DraftSchema>

const PlanSchema = z.object({
  stale: z.boolean().default(false), id: z.string(), week: z.string(), name: z.string(),
  portions: z.number().int().positive(), recipe_id: z.string().default(''), steps: z.string().default(''),
  entry_ids: z.array(z.string()).default([]),
}).transform(({ recipe_id, entry_ids, ...plan }) => ({ ...plan, recipeId: recipe_id, entryIds: entry_ids }))
export type MealPrep = z.output<typeof PlanSchema>

/**
 * 身体档案：教练建议的输入，带版本号。
 *
 * 与 Multica 的 `health_revision` 对应：档案改动后，旧草稿会被标记为过期，提示重新生成。
 */
export const BodyProfileSchema = z.object({
  weightKg: z.number().finite().positive().nullable().default(null),
  heightCm: z.number().finite().positive().nullable().default(null),
  bodyFatPercent: z.number().finite().positive().nullable().default(null),
  goal: z.enum(['cut', 'maintain', 'bulk']).default('maintain'),
  trainingDays: z.number().int().min(0).max(7).default(3),
  trainingTime: z.enum(['morning', 'noon', 'evening']).default('evening'),
  // 按体重计算的每日配额，单位克。空值表示按默认公式推导。
  proteinPerKg: z.number().finite().positive().nullable().default(null),
  fatPerKg: z.number().finite().positive().nullable().default(null),
})
export type BodyProfile = z.output<typeof BodyProfileSchema>

export const MealsStateSchema = z.object({
  preferences: PreferencesSchema,
  /** 收藏的菜谱 id；菜谱本身随包发布，这里只存用户的选择。 */
  favorites: z.array(z.string()).default([]),
  entries: z.array(MealEntrySchema),
  shopping: z.array(IngredientSchema),
  plans: z.array(PlanSchema),
  batches: z.array(BatchSchema),
  drafts: z.array(DraftSchema),
  profile: BodyProfileSchema,
})

export const MealsSchema = z.object({
  revision: z.number().int().nonnegative(),
  health_revision: z.number().int().nonnegative().default(0),
  task_statuses: z.record(z.string(), z.string()).default({}),
  state: MealsStateSchema,
}).transform(({ health_revision, task_statuses, ...rest }) => ({ ...rest, healthRevision: health_revision, taskStatuses: task_statuses }))
export type MealsData = z.output<typeof MealsSchema>

export type MealCommand =
  | { action: 'preferences'; preferences: MealPreferences; revision?: number }
  | { action: 'entry_save'; entry: MealEntry; revision?: number }
  | { action: 'entry_remove'; id: string; revision?: number }
  | { action: 'shopping_generate'; week: string; entryIds?: string[]; revision?: number }
  | { action: 'ingredient_save'; ingredient: Partial<MealIngredient>; revision?: number }
  | { action: 'ingredient_status'; id: string; ingredient: { status: string }; revision?: number }
  | { action: 'ingredient_remove'; id: string; revision?: number }
  | { action: 'batch_save'; batch: MealBatch; revision?: number }
  | { action: 'batch_use'; id: string; use: { date: string; portions: number }; revision?: number }
  | { action: 'draft_start'; week: string; revision?: number }
  | { action: 'draft_save'; draft: MealDraft; revision?: number }
  | { action: 'draft_confirm'; id: string; draftVersion: number; revision?: number }
  | { action: 'profile_save'; profile: BodyProfile; revision?: number }
  | { action: 'recipe_favorite'; id: string; favorite: boolean; revision?: number }

/** 只在网络层出现的字段名，包内统一用 camelCase。 */
const WIRE: Record<string, string> = {
  groupKey: 'group_key', draftVersion: 'draft_version', recipeId: 'recipe_id', batchId: 'batch_id',
  healthRevision: 'health_revision', prepSteps: 'prep_steps', madeAt: 'made_at', plannedDates: 'planned_dates',
  planId: 'plan_id', entryIds: 'entry_ids',
}

/**
 * 把包内 camelCase 对象转成 zod 的输入字段名（snake_case）。
 *
 * zod 的 `transform` 把网络字段翻译成包内字段，所以校验之前必须先把对象写回网络格式，
 * 否则 `madeAt` 这类字段会被当成未知键丢掉，校验时报 `made_at` 缺失。
 */
export function mealsUnwire(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(mealsUnwire)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [WIRE[name] ?? name, mealsUnwire(item)]))
  return value
}

export function mealsWire(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(mealsWire)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [WIRE[name] ?? name, mealsWire(item)]))
  return value
}

/** 备餐还剩几份：总量减去已取用的。 */
export function remaining(batch: MealBatch): number {
  return batch.portions - batch.uses.reduce((sum, use) => sum + use.portions, 0)
}

/** 本地日期，`YYYY-MM-DD`。 */
export function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** 某个日期所在周的周一。 */
export function weekOf(value: string): string {
  const date = new Date(`${value}T12:00:00`)
  date.setDate(date.getDate() - (date.getDay() + 6) % 7)
  return localDate(date)
}

/** 日期加减天数。 */
export function dateOffset(value: string, offset: number): string {
  const date = new Date(`${value}T12:00:00`)
  date.setDate(date.getDate() + offset)
  return localDate(date)
}

export function emptyEntry(date = localDate(), slot = 'lunch'): MealEntry {
  return { id: '', date, slot, name: '', portions: 1, mode: 'home', recipeId: '', batchId: '', foods: [], note: '' }
}

/** 一条空的采购项：手工补充清单时用。 */
export const EMPTY_INGREDIENT: MealIngredient = { groupKey: '', id: '', week: '', name: '', quantity: null, unit: '', basis: '', origin: 'manual', original: '', status: 'needed', manual: true, sources: [], stale: false }

export function emptyBatch(): MealBatch {
  return { id: '', name: '', portions: 1, madeAt: localDate(), storage: 'frozen', plannedDates: [], recipeId: '', planId: '', uses: [] }
}

export const EMPTY_MEALS: MealsState = {
  preferences: { goal: '', activity: '', restrictions: '', people: 1, prepTime: '', notes: '' },
  favorites: [],
  entries: [], shopping: [], plans: [], batches: [], drafts: [],
  profile: { weightKg: null, heightCm: null, bodyFatPercent: null, goal: 'maintain', trainingDays: 3, trainingTime: 'evening', proteinPerKg: null, fatPerKg: null },
}
export type MealsState = z.output<typeof MealsStateSchema>
