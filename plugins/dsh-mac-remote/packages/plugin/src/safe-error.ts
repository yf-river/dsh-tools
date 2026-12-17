import { z } from 'zod'

export class RpcError extends Error {
  constructor(readonly code: string, message: string, readonly details?: unknown, readonly retryable = false) { super(message) }
}

export function safeErrorCode(error: unknown): string {
  if (error instanceof RpcError) return error.code
  if (error instanceof z.ZodError) return 'INVALID_MESSAGE'
  // Backend domains throw typed errors (for example OPENCODE_HISTORY_BUSY).
  // Preserve only codes from those domains; generic Node/OS codes such as
  // ENOENT or EACCES must stay INTERNAL_ERROR so no runtime detail leaks.
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? (error as { code?: unknown }).code
    : undefined
  if (typeof code === 'string' && /^(?:OPENCODE|ACP|CURSOR|PI|CLAUDE|CODEX)_[A-Z0-9_]{2,63}$/.test(code)) return code
  return 'INTERNAL_ERROR'
}
