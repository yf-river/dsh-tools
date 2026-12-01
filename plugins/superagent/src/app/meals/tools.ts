/**
 * 普通会话与 Worker 可用的饮食工具。
 *
 * 它们只读写饮食文档，不碰任务看板；把备餐变成任务由 `superagent_task_start` 负责，
 * 这样“提醒我规划备餐”就是一条普通任务，与代码改动走同一条派发路径、同一个槽位池。
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { z } from 'zod'
import type { Meals } from './store.ts'
import type { MealCommand } from './model.ts'
import { generatePlans, generateShopping } from './generate.ts'
import { weekOf, localDate } from './model.ts'

/** zod v4 的 `toJSONSchema` 返回值带 `~standard` 字段，其中 `validate` 是函数；DSH 只接受
 * lossless JSON，函数会让 schema 投影抛错、整个工具不可用。注册前做一次 JSON 往返。 */
const jsonSchema = (schema: z.ZodType): Record<string, unknown> => JSON.parse(JSON.stringify(z.toJSONSchema(schema)))

/** 工具注册表，与任务工具同样按 agent 生命周期装卸。 */
export function installMealsTools(ctx: Context, meals: Meals, masterId: string): () => void {
  const registered = new Map<Agent, (() => void)[]>()
  const install = (agent: Agent) => {
    if (registered.has(agent) || agent.id === masterId) return
    const disposers: (() => void)[] = []
    registered.set(agent, disposers)
    const add = <S extends z.ZodType>(name: string, description: string, schema: S, execute: (args: z.infer<S>) => unknown) => {
      disposers.push(agent.ctx.tools.register({ name, description, parameters: jsonSchema(schema),
        output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
        execute: (args: unknown) => Promise.resolve(execute(schema.parse(args))) }))
    }

    add('meals_read', 'Read the current meal plan, shopping list, prep stock and drafts for a week. Defaults to this week.',
      z.object({ week: z.string().optional() }).strict(),
      args => {
        const data = meals.read()
        const week = args.week ?? weekOf(localDate())
        return { revision: data.revision, healthRevision: data.healthRevision, week,
          preferences: data.state.preferences, profile: data.state.profile,
          entries: data.state.entries.filter(entry => weekOf(entry.date) === week),
          shopping: data.state.shopping.filter(item => item.week === week),
          plans: data.state.plans.filter(plan => plan.week === week),
          batches: data.state.batches,
          drafts: data.state.drafts.filter(draft => draft.week === week && draft.status !== 'confirmed') }
      })

    add('meals_draft_save', 'Save a draft menu for a week and return its id. The owner must confirm it on the meals page before it becomes the real plan.',
      z.object({ draftId: z.string(), week: z.string(), rationale: z.string().default(''), prepSteps: z.string().default(''),
        entries: z.array(z.object({ id: z.string().default(''), date: z.string(), slot: z.string(), name: z.string(),
          portions: z.number().int().positive(), mode: z.string().default('home'), recipeId: z.string().default(''),
          batchId: z.string().default(''), note: z.string().default(''),
          foods: z.array(z.object({ name: z.string(), quantity: z.number().finite().positive().nullable().default(null),
            unit: z.string().default(''), basis: z.string().default(''), origin: z.string().default('assistant'), original: z.string().default('') })).default([]) })).default([]) }).strict(),
      args => {
        const data = meals.read()
        const draft = data.state.drafts.find(item => item.id === args.draftId)
        if (!draft) return { error: `草稿不存在：${args.draftId}`, revision: data.revision }
        const next = meals.apply({ action: 'draft_save', revision: data.revision,
          draft: { ...draft, rationale: args.rationale, prepSteps: args.prepSteps,
            entries: args.entries.map(entry => ({ ...entry, id: entry.id || `draft-${entry.date}-${entry.slot}-${entry.name}` })) } })
        return { draftId: args.draftId, version: next.state.drafts.find(item => item.id === args.draftId)?.version, revision: next.revision }
      })

    add('meals_draft_start', 'Open a draft for a week so menu suggestions can be attached to it.',
      z.object({ week: z.string().optional() }).strict(),
      args => {
        const data = meals.read(), week = args.week ?? weekOf(localDate())
        const existing = data.state.drafts.find(draft => draft.week === week && draft.status === 'discussing')
        if (existing) return { draftId: existing.id, week, revision: data.revision }
        const next = meals.apply({ action: 'draft_start', week, revision: data.revision })
        const created = next.state.drafts.find(draft => draft.week === week && draft.status === 'discussing')
        return { draftId: created?.id, week, revision: next.revision }
      })

    add('meals_shopping_generate', 'Regenerate the shopping list for a week from its home-cooked meals, keeping anything already ticked.',
      z.object({ week: z.string().optional() }).strict(),
      args => {
        const data = meals.read(), week = args.week ?? weekOf(localDate())
        // 先算一遍用于回报；真正落库走同一条命令，避免两套算法。
        const preview = generateShopping(data.state, week)
        const next = meals.apply({ action: 'shopping_generate', week, revision: data.revision })
        return { week, items: preview.filter(item => item.week === week && !item.stale).length, revision: next.revision }
      })

    add('meals_prep_plan', 'Regenerate the prep-plan groups for a week: which dishes to cook in one batch and how many portions they cover.',
      z.object({ week: z.string().optional() }).strict(),
      args => {
        const data = meals.read(), week = args.week ?? weekOf(localDate())
        const preview = generatePlans(data.state, week)
        return { week, plans: preview.filter(plan => plan.week === week && !plan.stale).map(plan => ({ name: plan.name, portions: plan.portions, entryIds: plan.entryIds })) }
      })
  }
  const created = ctx.on('agent/created', ({ agent }) => { install(agent) })
  const disposed = ctx.on('agent/disposed', ({ agent }) => { registered.get(agent)?.forEach(dispose => dispose()); registered.delete(agent) })
  for (const agent of ctx.agents.list()) install(agent)
  return () => { created(); disposed(); for (const disposers of registered.values()) disposers.reverse().forEach(dispose => dispose()); registered.clear() }
}

export type { MealCommand }
