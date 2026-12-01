import { LlmError } from '@deepseek-ai/dsh-llm'

/**
 * Preflight below CodeBuddy's 4096-frame session queue cap. DSH compaction
 * should keep the history below this; if it does not, fail into the existing
 * context-overflow recovery instead of sending a request that must overflow.
 */
export const DEFAULT_MAX_FRAMES = 3800

/**
 * The summarization call replays the very history that just hit the preflight
 * limit, so applying the same limit there makes compaction permanently
 * impossible: it would refuse to summarize the history it exists to shrink.
 * Summaries therefore only need to stay under the SDK's hard cap.
 */
export const COMPACTION_MAX_FRAMES = 4000

export function assertFrameBudget(input: readonly unknown[], maxFrames: number, purpose?: 'compaction' | 'session-title'): void {
  const limit = purpose === 'compaction' ? Math.max(maxFrames, COMPACTION_MAX_FRAMES) : maxFrames
  if (limit <= 0 || input.length <= limit) return
  throw new LlmError(
    `CodeBuddy 会话历史 ${input.length} 帧，超过 ${limit} 帧预检上限；需要 DSH 先压缩`,
    'CONTEXT_WINDOW_EXCEEDED',
  )
}
