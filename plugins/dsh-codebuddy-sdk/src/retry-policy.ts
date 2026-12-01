import { resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { ResolvedRetryPolicy, RetryPolicyConfig } from '@deepseek-ai/dsh-llm'

/** Recoverable CodeBuddy faults: network stalls and model-output/lifecycle faults that usually clear on retry. */
const RECOVERABLE_CODES = [
  'NETWORK',
  'CODEBUDDY_UNKNOWN_TOOL',
  'INVALID_TOOL_CALL',
  'CODEBUDDY_STREAM_INCOMPLETE',
  'CODEBUDDY_WORKER_EXIT',
] as const

/**
 * DSH's transient defaults omit these CodeBuddy-specific codes; include them
 * unless the route supplies an explicit policy.
 */
export function resolveCodeBuddyRetryPolicy(config?: RetryPolicyConfig): ResolvedRetryPolicy {
  const resolved = resolveRetryPolicy(config, 'codebuddy: retryPolicy')
  if (config !== undefined || resolved.mode !== 'normal') return resolved
  return { ...resolved, retryableCodes: [...new Set([...resolved.retryableCodes, ...RECOVERABLE_CODES])] }
}
