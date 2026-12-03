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

/**
 * DSH requires a model's defaultEffort to be one of its declared efforts
 * (INVALID_MODEL_REASONING). The account catalog sometimes reports a default
 * effort that is legal in isolation but absent from its own supported list —
 * e.g. gemini-4-argon declares defaultEffort=medium with efforts=[off,low,high],
 * and gemini-3.1-pro has no reasoning (efforts=[off]) but is coerced to high.
 * Keep the legal default when it is declared, otherwise fall back to the first
 * legal effort so an exposed model can never fail adapter validation.
 */
function reconcileDefaultEffort(efforts: readonly string[] | undefined, declared: string | undefined): string | undefined {
  if (efforts === undefined || efforts.length === 0) return undefined
  const legal = legalEffort(declared)
  if (legal !== undefined && efforts.includes(legal)) return legal
  // Prefer high when the catalog applies a default most providers understand,
  // otherwise fall back to the first declared effort.
  if (efforts.includes('high')) return 'high'
  return efforts[0]
}

/** Filter the account catalog down to the exact ids this provider is meant to serve. */
export function allowedModels(models: readonly CodeBuddyModel[], allowed: readonly string[]): CodeBuddyModel[] {
  const wanted = allowed.length === 0 ? undefined : new Set(allowed.map(id => id.replace(/-ioa$/, '')))
  return models
    .filter(model => wanted === undefined || wanted.has(canonicalModelId(model.id)))
    .map(model => {
      const efforts = model.efforts?.filter(effort => legalEffort(effort) !== undefined)
      return {
        ...model,
        efforts,
        defaultEffort: reconcileDefaultEffort(efforts, legalEffort(model.defaultEffort) ?? 'high'),
      }
    })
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
