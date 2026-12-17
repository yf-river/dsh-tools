import { LlmError, LLM_FAILURE_CODES, ProviderRequestId, isContextWindowExceededError, isQuotaExceededError } from '@deepseek-ai/dsh-llm'
import type { BuiltinLlmFailureCode } from '@deepseek-ai/dsh-llm'

export interface Failure {
  code: string
  message: string
  status?: number
  providerRetryAfterMs?: number
  requestId?: string
}

// 只传递公开错误中的诊断字段；不序列化请求、响应、headers 或认证对象。
export function failureOf(value: unknown): Failure {
  const seen = new Set<unknown>()
  const facts: Record<string, unknown>[] = []
  function visit(current: unknown, depth = 0): void {
    if (depth > 6 || current == null || seen.has(current)) return
    seen.add(current)
    if (typeof current === 'string') {
      try { visit(JSON.parse(current), depth + 1) } catch { facts.push({ message: current }) }
    } else if (typeof current === 'object') {
      const item = current as Record<string, unknown>
      facts.push(item)
      for (const key of ['error', 'data', 'cause', 'failure']) visit(item[key], depth + 1)
      if (typeof item.message === 'string' && item.message.trim().startsWith('{')) visit(item.message, depth + 1)
    }
  }
  visit(value)
  const string = (key: string) => facts.map(item => item[key]).find(v => typeof v === 'string' && v.length) as string | undefined
  const number = (...keys: string[]) => facts.flatMap(item => keys.map(key => item[key])).find(v => typeof v === 'number' && Number.isFinite(v)) as number | undefined
  const message = string('message') ?? 'CodeBuddy 请求失败'
  const original = string('code')
  const rawStatus = number('status', 'statusCode', 'httpStatusCode')
  const status = rawStatus !== undefined && Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599 ? rawStatus : undefined
  const detail = facts.flatMap(item => ['code', 'type', 'message'].map(key => typeof item[key] === 'string' ? item[key] : '')).join(' ')
  let code = original ?? 'CODEBUDDY_ERROR'
  if (isContextWindowExceededError(detail)) code = 'CONTEXT_WINDOW_EXCEEDED'
  else if (isQuotaExceededError(detail) || status === 402) code = 'QUOTA'
  else if (status === 401 || status === 403 || /\b(authentication_error|permission_error|AuthenticationRequiredError)\b/i.test(detail)) code = 'AUTH'
  else if (status === 429 || /\brate_limit_error\b/i.test(detail)) code = 'RATE_LIMIT'
  else if (status !== undefined && status >= 500) code = 'SERVER'
  // 499 是上游 CodeBuddy 在流中断时返回的非标准码；这类中断通常重试即可恢复，
  // 归到 SERVER（可重试）而不是落到 UNKNOWN（不可重试）。
  else if (status === 499) code = 'SERVER'
  else if (status === 400 || status === 413) code = 'INVALID_REQUEST'
  else if (facts.some(item => item.isStreamTimeout === true)) code = 'TIMEOUT'
  else if (facts.some(item => item.isNetworkError === true)) code = 'NETWORK'
  else if (/\b(ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN)\b/.test(detail) || message === 'fetch failed') code = 'NETWORK'
  // CodeBuddy SDK 内部取消（不是 DSH 侧的取消）会抛出裸 Error("aborted") 或名为
  // AbortError 且 message 为 "aborted" 的错误；这类取消来自 SDK 内部错误恢复，
  // 不是用户中断，归到可重试的自定义码，由 runtime 映射为 SERVER 重试。
  else if (/^aborted$/i.test(message.trim()) || (facts.some(item => item.name === 'AbortError') && /^abort(ed)?$/i.test(message.trim()))) code = 'CODEBUDDY_ABORTED'
  else if (/模型调用了未声明的工具/.test(message)) code = 'CODEBUDDY_UNKNOWN_TOOL'
  else if (/Session event queue exceeded/i.test(message)) code = 'CODEBUDDY_QUEUE_OVERFLOW'
  else if (/worker 提前退出/.test(message)) code = 'CODEBUDDY_WORKER_EXIT'
  else if (/模型输出未完整结束/.test(message)) code = 'CODEBUDDY_STREAM_INCOMPLETE'
  const retry = number('providerRetryAfterMs')
  const requestId = string('requestId') ?? string('requestID')
  return { code, message,
    ...(status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599 ? { status } : {}),
    ...(retry !== undefined && retry > 0 ? { providerRetryAfterMs: retry } : {}),
    ...(requestId ? { requestId } : {}),
  }
}

/** SDK interrupts and DSH cancellation surface as ordinary errors; treat them as aborts, not failures. */
export function isAbortLike(value: unknown): boolean {
  const { message, code } = failureOf(value)
  return code === 'ABORT_ERR'
    || /\b(Interrupted by user|This operation was aborted|The operation was aborted|AbortError)\b/i.test(message)
}

/**
 * 把插件自定义的失败码映射到语义等价的内置码。
 *
 * 这些码在 DSH 的重试策略里是可重试项，但 `LlmError` 只接受内置码；过去统一降级到
 * `UNKNOWN`（不可重试），导致 worker 退出、流中断这类临时故障直接终结整轮。
 */
const CODE_ALIASES: Record<string, BuiltinLlmFailureCode> = {
  CODEBUDDY_WORKER_EXIT: 'SERVER',
  CODEBUDDY_STREAM_INCOMPLETE: 'SERVER',
  CODEBUDDY_UNKNOWN_TOOL: 'INVALID_TOOL_ARGUMENTS',
  CODEBUDDY_QUEUE_OVERFLOW: 'TRANSPORT',
  CODEBUDDY_ABORTED: 'SERVER',
}

/**
 * 归一到一个 LlmError 接受的失败码。SDK 的原始 code 可能是任意字符串，
 * 而 alpha.4 起 LlmError 只接受内置码；内置码原样保留，自定义码按语义取等价内置码，
 * 其余归到 UNKNOWN。原始 code 已经拼进 message，诊断信息不丢失。
 */
function builtinCode(code: string): BuiltinLlmFailureCode {
  if (Object.hasOwn(LLM_FAILURE_CODES, code) || /^HTTP_\d+$/.test(code)) return code as BuiltinLlmFailureCode
  return CODE_ALIASES[code] ?? 'UNKNOWN'
}

export function llmError(value: unknown): LlmError {
  if (value instanceof LlmError) return value
  const { message, code, requestId, ...options } = failureOf(value)
  return new LlmError(message, builtinCode(code), { ...options, ...(requestId ? { requestId: ProviderRequestId(requestId) } : {}) })
}
