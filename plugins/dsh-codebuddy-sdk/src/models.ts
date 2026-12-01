import type { RawLanguageModel } from '@tencent-ai/agent-sdk'

function canonicalModelId(id: string): string {
  const base = id.replace(/-ioa$/, '')
  // Hy4 账号目录使用 hy4std，实际响应使用 hy4-ioa。
  return base === 'hy4std' ? 'hy4' : base
}

export function sameModel(requested: string, reported: string): boolean {
  return canonicalModelId(requested) === canonicalModelId(reported)
}

export interface CodeBuddyModel {
  id: string
  name: string
  contextWindow?: number
  maxTokens?: number
  efforts?: string[]
  defaultEffort?: string
  supportsImages: boolean
  maxImageCount?: number
}

/** Effort ids DSH accepts. Unknown values from the account catalog must never leak through. */
export const LEGAL_EFFORTS = ['off', 'low', 'medium', 'high', 'xhigh', 'max', 'minimal'] as const

function legalEffort(value: unknown): string | undefined {
  return typeof value === 'string' && (LEGAL_EFFORTS as readonly string[]).includes(value) ? value : undefined
}

/** Filter the account catalog down to the exact ids this provider is meant to serve. */
export function allowedModels(models: readonly CodeBuddyModel[], allowed: readonly string[]): CodeBuddyModel[] {
  const wanted = allowed.length === 0 ? undefined : new Set(allowed.map(id => id.replace(/-ioa$/, '')))
  return models
    .filter(model => wanted === undefined || wanted.has(canonicalModelId(model.id)))
    .map(model => ({
      ...model,
      efforts: model.efforts?.filter(effort => legalEffort(effort) !== undefined),
      defaultEffort: legalEffort(model.defaultEffort) ?? 'high',
    }))
}

export function modelsFromRaw(models: readonly RawLanguageModel[]): CodeBuddyModel[] {
  return models.filter(model => model.id && !model.disabled).map(model => {
    // 账号目录的新字段已返回，锁定 SDK 的类型声明尚未包含它。
    const reasoning = model.reasoning as (RawLanguageModel['reasoning'] & { canDisableThinking?: boolean }) | undefined
    return {
    id: model.id, name: model.name ?? model.id,
    contextWindow: model.contextWindow?.defaultLength ?? model.maxInputTokens,
    maxTokens: model.maxOutputTokens,
    supportsImages: model.supportsImages === true && model.disabledMultimodal !== true,
    ...(model.maxImageCount > 0 ? { maxImageCount: model.maxImageCount } : {}),
    efforts: [...new Set([...(!model.onlyReasoning || reasoning?.canDisableThinking ? ['off'] : []), ...(model.reasoning?.supportedEfforts
      ?? (model.reasoning?.effort ? [model.reasoning.effort] : []))])],
    defaultEffort: model.reasoning?.defaultEffort ?? model.reasoning?.effort,
    }
  })
}
