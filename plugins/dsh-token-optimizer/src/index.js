/**
 * DSH token optimizer: request-boundary and prompt-boundary reductions that
 * keep the durable session transcript and tool capabilities intact.
 *
 * Modules, each switchable from config:
 *   1. stripHistoricalReasoning — omit old assistant reasoning from requests.
 *      Signed or redacted thinking blocks stay; the session log keeps everything.
 *   2. toolResultMaxChars — shrink oversized tool results at post-execute time,
 *      saving the full text to the session spill store so the middle stays reachable.
 *   3. compressPtcSdkDocs — shorten JSDoc prose in the PTC SDK declarations.
 *   4. outputBudgetRules — append one fixed operating-budget section to the prompt.
 *
 * Statistics are optional (statsFile) and contain sizes, counters, and usage
 * numbers only, never message or tool text.
 *
 * @module @yf-river/dsh-token-optimizer
 */

import { appendFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { compressSdkDocs, dedupeSdkOutputTypes, fullText, textLength, truncateContent } from './content.js'
import { stripHistoricalReasoning } from './reasoning.js'

export const name = 'token-optimizer'

/** Services used on demand. */
export const inject = ['llm']

/** Default excluded tools for eager result truncation (their content is the deliverable). */
export const DEFAULT_TRUNCATE_EXCLUDE = ['read', 'edit', 'apply_patch', 'todo_write']

/** Concise operating rules appended to the system prompt when outputBudgetRules is on. */
export const BUDGET_RULES = [
  'TURN AND OUTPUT BUDGET (token-optimizer)',
  '- Budget turns, not steps: fold independent calls into one step; aim for a short task within ~20 turns.',
  '- One cheap probe first, then act; skip exhaustive design before touching the files.',
  '- Smallest artifact that satisfies the stated constraints wins; refine only while under budget.',
  '- Keep tool output small: grep/head instead of dumping whole files; never re-read a file you already read.',
  '- One consolidated acceptance pass per stated criterion, then deliver; do not re-run passing checks.',
  '- If the same approach fails twice, change approach once, then report the blocker.',
].join('\n')

/** SHA-256 hex digest for a string. */
function digest(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/** Fingerprint of the fixed request head: system prompt plus tool declarations. */
function headFingerprint(options) {
  try {
    const systems = Array.isArray(options?.messages)
      ? options.messages.filter(message => message?.role === 'system' || message?.role === 'developer')
      : []
    return digest(JSON.stringify({ system: systems, tools: options?.tools ?? null, model: options?.model ?? null }))
  } catch {
    return ''
  }
}

/** Per-message fingerprints used to measure the stable shared prefix between two requests. */
function messageFingerprints(messages) {
  if (!Array.isArray(messages)) return []
  return messages.map(message => digest(JSON.stringify(message)))
}

/** Length of the common prefix of two fingerprint lists. */
function commonPrefixLength(previous, current) {
  const limit = Math.min(previous.length, current.length)
  let index = 0
  while (index < limit && previous[index] === current[index]) index += 1
  return index
}

/** Validate and fill defaults for the plugin config. */
export function resolveConfig(raw = {}) {
  const config = raw !== null && typeof raw === 'object' ? raw : {}
  const number = (value, fallback, min = 0) => (
    Number.isFinite(value) && value >= min ? Math.floor(value) : fallback
  )
  const list = (value) => (Array.isArray(value) ? value.filter(item => typeof item === 'string' && item.length > 0) : [])
  return {
    configName: typeof config.configName === 'string' && config.configName.length > 0 ? config.configName : 'default',
    enabled: config.enabled !== false,
    stripHistoricalReasoning: config.stripHistoricalReasoning !== false,
    toolResultMaxChars: number(config.toolResultMaxChars, 8000),
    toolResultHeadChars: number(config.toolResultHeadChars, 4000, 1),
    toolResultTailChars: number(config.toolResultTailChars, 1200),
    toolResultExcludeTools: Array.isArray(config.toolResultExcludeTools) && config.toolResultExcludeTools.length > 0
      ? list(config.toolResultExcludeTools)
      : [...DEFAULT_TRUNCATE_EXCLUDE],
    compressPtcSdkDocs: config.compressPtcSdkDocs !== false,
    ptcSdkDocMaxChars: number(config.ptcSdkDocMaxChars, 160, 20),
    statsFile: typeof config.statsFile === 'string' ? config.statsFile : '',
    cacheTelemetry: config.cacheTelemetry !== false,
    outputBudgetRules: config.outputBudgetRules !== false,
  }
}

/** Append one compact statistics row; failures never affect a model call. */
function writeStats(file, row) {
  if (file.length === 0) return
  try {
    appendFileSync(file, JSON.stringify(row) + '\n')
  } catch {
    // Statistics are best-effort and must never fail a request.
  }
}

/**
 * Install the optimizer.
 * @param ctx - plugin context with the `llm` service.
 * @param rawConfig - plugin config; see {@link resolveConfig}.
 */
export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig)
  if (!config.enabled) {
    ctx.logger?.info?.('token-optimizer: disabled by config')
    return
  }
  const statsOn = config.statsFile.length > 0
  const baseStats = () => ({ ts: Date.now(), config: config.configName })

  // ── 1. Request-boundary reasoning removal, usage accounting and prefix telemetry.
  {
    const llm = ctx.llm
    /** @type {Map<string, {head: string, fps: string[], count: number}>} */
    const history = new Map()
    const rewrite = (options, phase) => {
      const before = options?.messages
      const stats = {
        ...baseStats(),
        phase,
        sessionId: options?.sessionId,
        provider: options?.provider,
        model: options?.model,
        purpose: options?.purpose,
        messages: Array.isArray(before) ? before.length : 0,
      }
      let messages = before
      let changed = false
      if (config.stripHistoricalReasoning && Array.isArray(messages)) {
        const result = stripHistoricalReasoning(messages)
        stats.reasoningBlocks = result.strippedBlocks
        stats.droppedMessages = result.droppedMessages
        if (result.strippedBlocks > 0 || result.droppedMessages > 0) {
          messages = result.messages
          changed = true
        }
      }
      if (config.cacheTelemetry && phase === 'prepared' && options?.purpose === undefined) {
        const head = headFingerprint({ ...options, messages })
        const fps = messageFingerprints(messages)
        const key = typeof options?.sessionId === 'string' ? options.sessionId : ''
        const previous = key.length > 0 ? history.get(key) : undefined
        if (previous !== undefined) {
          const reused = commonPrefixLength(previous.fps, fps)
          stats.headStable = previous.head === head
          stats.prefixReusedMessages = reused
          stats.prefixReuseRatio = previous.fps.length > 0 ? Number((reused / previous.fps.length).toFixed(3)) : 1
          stats.cacheBreak = !stats.headStable || (previous.fps.length > 0 && stats.prefixReuseRatio < 0.8)
        } else {
          stats.firstRequest = true
        }
        if (key.length > 0) history.set(key, { head, fps })
      }
      if (statsOn) {
        writeStats(config.statsFile, {
          ...stats,
          charsBefore: Array.isArray(before) ? JSON.stringify(before).length : 0,
          charsAfter: Array.isArray(messages) ? JSON.stringify(messages).length : 0,
        })
      }
      return changed ? { ...options, messages } : options
    }
    /** Attach a usage-accounting wrapper to one raw adapter stream. */
    const observed = (stream, options) => (async function* tracked() {
      let lastUsage
      for await (const chunk of stream) {
        if (chunk?.type === 'usage' && chunk.usage !== null && typeof chunk.usage === 'object') {
          lastUsage = chunk.usage
        }
        yield chunk
      }
      if (statsOn && lastUsage !== undefined) {
        const hit = lastUsage.cacheReadTokens ?? 0
        const miss = lastUsage.inputTokens ?? 0
        const write = lastUsage.cacheWriteTokens ?? 0
        const denominator = hit + miss + write
        writeStats(config.statsFile, {
          ...baseStats(),
          phase: 'usage',
          sessionId: options?.sessionId,
          provider: options?.provider,
          model: options?.model,
          purpose: options?.purpose,
          inputTokens: lastUsage.inputTokens,
          outputTokens: lastUsage.outputTokens,
          cacheReadTokens: hit,
          cacheWriteTokens: write,
          reasoningTokens: lastUsage.reasoningTokens ?? 0,
          totalTokens: lastUsage.totalTokens ?? 0,
          hitRate: denominator > 0 ? Number((hit / denominator).toFixed(4)) : 0,
        })
      }
    })()
    const originalPrepare = llm.prepareCall
    const originalStream = llm.stream
    if (typeof originalPrepare === 'function' && typeof originalStream === 'function') {
      llm.prepareCall = async function patchedPrepareCall(options, signal) {
        const prepared = await originalPrepare.call(this, options, signal)
        if (prepared === null || typeof prepared !== 'object' || typeof prepared.stream !== 'function') return prepared
        const originalPreparedStream = prepared.stream
        const wrapped = {
          ...prepared,
          stream(request) {
            return observed(originalPreparedStream.call(prepared, rewrite(request, 'prepared')), request)
          },
        }
        return wrapped
      }
      llm.stream = function patchedStream(options) {
        const rewritten = rewrite(options, 'direct')
        return observed(originalStream.call(this, rewritten), rewritten)
      }
      ctx.effect(() => () => {
        if (llm.prepareCall === patchedPrepareCall) delete llm.prepareCall
        if (llm.stream === patchedStream) delete llm.stream
      }, 'token-optimizer.request')
    }
  }

  // ── 2. Bounded tool results at post-execute; the full text goes to the session spill store.
  if (config.toolResultMaxChars > 0) {
    const excluded = new Set(config.toolResultExcludeTools)
    ctx.on('tools/post-execute', async (exec, result, next) => {
      if (excluded.has(exec.name) || result === null || typeof result !== 'object') return next()
      const content = result.content
      if (!Array.isArray(content)) return next()
      if (textLength(content) <= config.toolResultMaxChars) return next()
      const sessionId = exec.agent?.session?.id
      const full = fullText(content)
      let locator = ''
      let hint = ''
      let spilled = false
      if (typeof sessionId === 'string' && sessionId.length > 0) {
        try {
          const store = ctx.get?.('spillStore')
          if (store !== undefined && typeof store.saveText === 'function') {
            const ref = await store.saveText({
              owner: { sessionId },
              source: { kind: 'tool', toolName: exec.name, callId: exec.callId, label: 'result' },
              suggestedName: `${exec.name}.txt`,
              content: full,
            })
            if (ref !== null && typeof ref === 'object' && typeof ref.locator === 'string' && ref.locator.length > 0) {
              locator = ref.locator
              hint = typeof ref.retrievalHint === 'string' ? ref.retrievalHint : ''
              spilled = true
            }
          }
        } catch (error) {
          ctx.logger?.warn?.(`token-optimizer: spill failed; falling back to plain truncation: ${String(error)}`)
        }
      }
      const fullLength = Array.from(full).length
      const notice = (omitted) => (spilled
        ? `\n[token-optimizer: omitted ${omitted} of ${fullLength} chars; full output: ${locator} ${hint}]\n`
        : `\n[token-optimizer: omitted ${omitted} of ${fullLength} chars; rerun with a narrower command (grep/head/tail) if you need the middle]\n`)
      const truncated = truncateContent(content, {
        maxChars: config.toolResultMaxChars,
        headChars: config.toolResultHeadChars,
        tailChars: config.toolResultTailChars,
        notice,
      })
      if (truncated === null) return next()
      if (statsOn) {
        const before = JSON.stringify(content).length
        const after = JSON.stringify(truncated).length
        writeStats(config.statsFile, {
          ...baseStats(),
          sessionId,
          tool: exec.name,
          phase: 'post-execute',
          maxChars: config.toolResultMaxChars,
          charsBefore: before,
          charsAfter: after,
          removedChars: Math.max(0, before - after),
          spilled,
        })
      }
      return { kind: 'accept', content: truncated }
    })
  }

  // ── 4. PTC SDK prompt compression.
  if (config.compressPtcSdkDocs) {
    ctx.on('system-prompt/assemble', async (assembly, _context, next) => {
      const result = await next()
      for (const section of result.sections) {
        if (section.name !== 'tools:sdk' || typeof section.text !== 'string') continue
        const before = section.text.length
        const deduped = dedupeSdkOutputTypes(section.text)
        const docs = compressSdkDocs(deduped.text, config.ptcSdkDocMaxChars)
        if (docs.text.length < before) {
          section.text = docs.text
          if (statsOn) {
            writeStats(config.statsFile, {
              ...baseStats(),
              phase: 'ptc-sdk',
              changedDocs: docs.changed,
              sharedTypes: deduped.changed,
              charsBefore: before,
              charsAfter: docs.text.length,
              removedChars: before - docs.text.length,
            })
          }
        }
      }
      return result
    }, { prepend: true })
  }

  // ── 5. Concise turn/output budget rules appended as one stable prompt section.
  if (config.outputBudgetRules) {
    ctx.on('system-prompt/assemble', async (assembly, _context, next) => {
      const result = await next()
      if (!Array.isArray(result.sections)) return result
      if (result.sections.some(section => section.name === 'optimizer:budget-rules')) return result
      result.sections.push({ name: 'optimizer:budget-rules', order: 10100, text: BUDGET_RULES, interpolate: false })
      if (statsOn) {
        writeStats(config.statsFile, { ...baseStats(), phase: 'budget-rules', chars: BUDGET_RULES.length })
      }
      return result
    }, { prepend: true })
  }
}
