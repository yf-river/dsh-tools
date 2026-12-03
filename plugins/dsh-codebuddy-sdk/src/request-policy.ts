import { LlmError } from '@deepseek-ai/dsh-llm'

// 官方 HTTP 宿主策略在发送前限制模型请求，防止 SDK 截断恢复绕过 DSH 步骤。
//
// The policy outlives a single request once workers are reused, so the request
// limit must be resettable and the controller read per call: a stale
// AbortController would keep aborting the worker after the previous step ended.

/**
 * Transient failures may be retried by the SDK as long as no complete response
 * was produced. Reasoning models (gemini variants) on long/compacted contexts
 * can need several retries before a step succeeds, so the ceiling is generous;
 * it still bounds runaway loops. Only the 9th model request in one step is
 * blocked as a CODEBUDDY_RETRY_BLOCKED.
 */
const MAX_ATTEMPTS = 8

export function requestPolicy(controller: AbortController | (() => AbortController)) {
  const signalOf = typeof controller === 'function' ? controller : () => controller
  let requests = 0
  /** Whether the current step already produced model output. */
  let streaming = false
  let failure: LlmError | undefined
  return {
    get failure() { return failure },
    /** Start a new request: the one-model-request rule applies per request, not per worker. */
    reset() {
      requests = 0
      streaming = false
      failure = undefined
    },
    /**
     * Called once the upstream starts returning content. After that point any
     * further request in the same step means the SDK is continuing on its own
     * — a truncation recovery that would bypass DSH's step accounting.
     */
    markStreaming() { streaming = true },
    resolve(url: string, environment: Readonly<NodeJS.ProcessEnv>) {
      const target = new URL(url)
      if (/\/(chat\/completions|messages|responses)\/?$/.test(target.pathname)) {
        requests += 1
        // A retry before any output is a transient upstream failure, not the
        // SDK continuing a finished response; blocking it only turns a
        // recoverable network error into a user-visible step failure.
        if (streaming || requests > MAX_ATTEMPTS) {
          failure ??= new LlmError('SDK 尝试追加模型请求，插件已阻止；本次生成未完成，请重试。上游原始错误不可用。', 'CODEBUDDY_RETRY_BLOCKED')
          signalOf().abort()
          throw failure
        }
      }
      const proxyUrl = target.protocol === 'https:'
        ? environment.https_proxy ?? environment.HTTPS_PROXY ?? environment.all_proxy ?? environment.ALL_PROXY ?? environment.http_proxy ?? environment.HTTP_PROXY
        : environment.http_proxy ?? environment.HTTP_PROXY ?? environment.all_proxy ?? environment.ALL_PROXY
      return { proxyUrl, noProxy: environment.no_proxy ?? environment.NO_PROXY }
    },
  }
}
