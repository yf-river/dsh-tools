/**
 * 饮食数据的持久化与命令处理。
 *
 * 一份文档 + revision 乐观锁，与 Multica 的 `meal_workspace` 同构：整份状态作为一个 JSON 文档
 * 存在 `meals` 表里，任何写入都要带上客户端读到的 revision，不匹配就拒绝，避免覆盖并发修改。
 */
import { randomUUID } from 'node:crypto'
import type { Store } from '../store.ts'
import { BatchSchema, DraftSchema, EMPTY_MEALS, MealEntrySchema, MealsSchema, mealsUnwire, type MealCommand, type MealsData, type MealsState } from './model.ts'
import { generatePlans, generateShopping } from './generate.ts'

/** 饮食命令的可报告失败。 */
export class MealsError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

/** 单用户场景只有一份饮食状态；保留 scope 列以便将来按工作区隔离。 */
const SCOPE = 'default'

/** 饮食状态的读写入口：一份文档、revision 乐观锁、所有命令在一个事务里。 */
export class Meals {
  constructor(private readonly store: Store) {}

  /** 读取整份状态；没有记录时返回空状态而不是 null。 */
  read(): MealsData {
    const row = this.store.db.prepare('SELECT revision, value FROM meals WHERE scope=?').get(SCOPE) as { revision: number; value: string } | undefined
    if (!row) return MealsSchema.parse(mealsUnwire({ revision: 0, healthRevision: 0, taskStatuses: {}, state: EMPTY_MEALS }))
    const stored = JSON.parse(row.value) as { state: MealsState; healthRevision?: number }
    return MealsSchema.parse(mealsUnwire({ revision: row.revision, healthRevision: stored.healthRevision ?? 0, taskStatuses: {}, state: stored.state }))
  }

  /**
   * 应用一条命令。
   *
   * 所有写入都在一个事务里：先校验 revision，再改文档，再写回新 revision。任何一步失败整条命令不生效。
   */
  apply(command: MealCommand): MealsData {
    return this.store.atomic(() => {
      const current = this.read()
      if (command.revision !== undefined && command.revision !== current.revision) {
        throw new MealsError('饮食数据已更新，请刷新后重试', 409)
      }
      const state: MealsState = structuredClone(current.state)
      this.change(state, command, current.healthRevision)
      const revision = current.revision + 1
      // 身体档案改动会让旧草稿过期：草稿记录的 healthRevision 与档案版本不一致即为过期。
      const healthRevision = command.action === 'profile_save' ? current.healthRevision + 1 : current.healthRevision
      this.store.db.prepare('INSERT INTO meals(scope,revision,value) VALUES (?,?,?) ON CONFLICT(scope) DO UPDATE SET revision=excluded.revision, value=excluded.value')
        .run(SCOPE, revision, JSON.stringify({ state, healthRevision }))
      return MealsSchema.parse(mealsUnwire({ revision, healthRevision, taskStatuses: {}, state }))
    })
  }

  private change(state: MealsState, command: MealCommand, currentHealth = 0): void {
    switch (command.action) {
      case 'preferences':
        state.preferences = command.preferences
        return
      case 'profile_save':
        state.profile = command.profile
        return
      case 'recipe_favorite': {
        // 收藏只是用户的选择，切换幂等：重复点同一个状态不会产生两条。
        const set = new Set(state.favorites)
        if (command.favorite) set.add(command.id)
        else set.delete(command.id)
        state.favorites = [...set]
        return
      }
      case 'entry_save': {
        const entry = MealEntrySchema.parse(mealsUnwire(command.entry))
        const at = state.entries.findIndex(item => item.id === entry.id)
        if (at >= 0) state.entries[at] = entry
        else state.entries.push({ ...entry, id: entry.id || randomUUID() })
        markStale(state, entry.id || state.entries.at(-1)?.id || '')
        return
      }
      case 'entry_remove': {
        markStale(state, command.id)
        state.entries = state.entries.filter(item => item.id !== command.id)
        return
      }
      case 'shopping_generate':
        state.shopping = generateShopping(state, command.week, command.entryIds ?? [])
        state.plans = generatePlans(state, command.week)
        return
      case 'ingredient_save': {
        const value = command.ingredient
        const at = state.shopping.findIndex(item => item.id === value.id)
        if (at < 0) {
          if (!value.name) throw new MealsError('食材名称不能为空')
          state.shopping.push({
            id: randomUUID(), week: value.week ?? '', name: value.name, quantity: value.quantity ?? null,
            unit: value.unit ?? '', basis: value.basis ?? '', origin: 'manual', original: '',
            groupKey: '', status: value.status ?? 'needed', manual: true, sources: [], stale: false,
          })
          return
        }
        state.shopping[at] = { ...state.shopping[at]!, ...value, manual: true }
        return
      }
      case 'ingredient_status': {
        const at = state.shopping.findIndex(item => item.id === command.id)
        if (at < 0) throw new MealsError('食材不存在', 404)
        state.shopping[at] = { ...state.shopping[at]!, status: command.ingredient.status }
        return
      }
      case 'ingredient_remove':
        state.shopping = state.shopping.filter(item => item.id !== command.id)
        return
      case 'batch_save': {
        const batch = BatchSchema.parse(mealsUnwire(command.batch))
        const at = state.batches.findIndex(item => item.id === batch.id)
        if (at >= 0) state.batches[at] = batch
        else state.batches.push({ ...batch, id: batch.id || randomUUID() })
        return
      }
      case 'batch_use': {
        const at = state.batches.findIndex(item => item.id === command.id)
        if (at < 0) throw new MealsError('备餐不存在', 404)
        const batch = state.batches[at]!
        const used = batch.uses.reduce((sum, use) => sum + use.portions, 0)
        if (command.use.portions > batch.portions - used) throw new MealsError('取用份数超过剩余')
        state.batches[at] = { ...batch, uses: [...batch.uses, { id: randomUUID(), ...command.use }] }
        return
      }
      case 'draft_start': {
        const draft = {
          id: randomUUID(), week: command.week, version: 0, status: 'discussing', rationale: '',
          entries: [], prepSteps: '', healthRevision: currentHealth,
        }
        state.drafts.push(draft)
        return
      }
      case 'draft_save': {
        const parsed = DraftSchema.parse(mealsUnwire(command.draft))
        const at = state.drafts.findIndex(item => item.id === parsed.id)
        if (at < 0) throw new MealsError('草稿不存在', 404)
        state.drafts[at] = { ...parsed, version: parsed.version + 1 }
        return
      }
      case 'draft_confirm': {
        const at = state.drafts.findIndex(item => item.id === command.id)
        if (at < 0) throw new MealsError('草稿不存在', 404)
        const draft = state.drafts[at]!
        if (draft.version !== command.draftVersion) throw new MealsError('草稿已更新，请刷新后重试', 409)
        // 确认草稿才成为正式餐单；草稿本身标记为已确认并保留审计。
        for (const entry of draft.entries) {
          const exists = state.entries.findIndex(item => item.id === entry.id)
          if (exists >= 0) state.entries[exists] = entry
          else state.entries.push({ ...entry, id: entry.id || randomUUID() })
        }
        // 与 Multica 的 draft_confirm 一致：确认后同时整理采购与备餐，草稿里带的偏好一并落库。
        if (draft.preferences) state.preferences = draft.preferences
        state.shopping = generateShopping(state, draft.week)
        state.plans = generatePlans(state, draft.week, draft.prepSteps)
        state.drafts[at] = { ...draft, status: 'confirmed', version: draft.version + 1 }
        return
      }
      default: {
        // 穷尽检查：新增命令必须在这里处理，否则类型检查会失败。
        const never: never = command
        throw new MealsError(`未知的饮食操作：${JSON.stringify(never)}`)
      }
    }
  }
}

/**
 * 某餐改动后，把由它算出来的采购项与备餐计划标为过期。
 *
 * 不直接删除：用户可能已经买过或做过，标过期只提示「餐单来源已变化，请检查是否仍需要」，
 * 清理由下一次重整或用户手动移除完成。与 Multica 对 `entry_save`/`entry_remove` 的处理一致。
 */
function markStale(state: MealsState, entryId: string): void {
  if (!entryId) return
  for (const plan of state.plans) {
    if (plan.entryIds.includes(entryId)) plan.stale = true
  }
  for (const item of state.shopping) {
    if (item.sources.some(source => source.key.startsWith(`${entryId}:`))) item.stale = true
  }
}
