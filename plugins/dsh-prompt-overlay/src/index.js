/**
 * System-prompt overlay: rewrites registered sections at assembly time.
 *
 * The plugin hooks the `system-prompt/assemble` waterfall, lets every other
 * contributor run first, then applies a declarative overlay table to the
 * resulting section list. Two guards protect against DSH upgrades:
 *
 *   1. Presence self-check — every name in the overlay table and in
 *      REQUIRED_SECTIONS must exist in the assembly. A missing name throws, so
 *      a silent upstream rename turns into a loud startup failure instead of a
 *      quietly ignored override.
 *   2. Content-drift warning — when a section carries `expectSha256`, the hash
 *      of the ORIGINAL (pre-overlay) text is compared. A mismatch logs a
 *      warning naming the section, because the upstream wording changed and the
 *      override may now conflict with it.
 *
 * Sessions using a `buddy` or `consult` agent preset keep stock DSH sections:
 * their preset omits coding-only plugins, so the presence self-check would fail
 * and the coding persona would replace their own instructions.
 *
 * Set `enabled: false` in the plugin config to fall back to stock DSH without
 * uninstalling. Set `failOnMissing: false` only when a section is legitimately
 * absent in some preset — the default is to fail loudly.
 *
 * @module @yf-river/dsh-prompt-overlay
 */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import z from '@deepseek-ai/schemastery'
import { OVERRIDES, REQUIRED_SECTIONS } from './overrides.js'

export const name = 'prompt-overlay'

/** The prompt registry this plugin decorates. */
export const inject = ['systemPrompt']

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Presets whose system prompt stays stock DSH, without the coding overlay. */
const UNOVERRIDDEN_PRESETS = new Set(['buddy', 'consult'])

/** Stable hash used for drift detection. */
function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * Plugin configuration.
 * - `enabled`: master switch; false leaves stock DSH untouched.
 * - `failOnMissing`: throw when a required section is missing (default true).
 * - `warnOnDrift`: warn when a section's original text no longer matches expectSha256.
 * - `promptDir`: directory holding the override markdown files.
 */
export const Config = z.object({
  enabled: z.boolean().default(true),
  failOnMissing: z.boolean().default(true),
  warnOnDrift: z.boolean().default(true),
  promptDir: z.string().default(''),
})

/** One resolved override ready to apply. */
function actionOf(table) {
  if (table === null) return { kind: 'remove' }
  if (typeof table !== 'object') return undefined
  if (typeof table.text === 'string') return { kind: 'replace', text: table.text }
  if (typeof table.file === 'string') return { kind: 'replace', file: table.file }
  if (typeof table.append === 'string') return { kind: 'append', file: table.append }
  if (typeof table.prepend === 'string') return { kind: 'prepend', file: table.prepend }
  return undefined
}

/**
 * Load every referenced prompt file once, at apply time.
 * Failing here keeps a typo in the table from surfacing mid-conversation.
 */
async function loadPromptFiles(promptDir) {
  const cache = new Map()
  for (const [section, table] of Object.entries(OVERRIDES)) {
    const action = actionOf(table)
    if (action === undefined) {
      throw new Error(`dsh-prompt-overlay: override for "${section}" has no recognised action (use null, {file}, {append}, {prepend}, or {text})`)
    }
    if (action.file === undefined) continue
    const target = isAbsolute(action.file) ? action.file : join(promptDir, action.file)
    try {
      cache.set(target, (await readFile(target, 'utf8')).trimEnd())
    } catch (error) {
      throw new Error(`dsh-prompt-overlay: cannot read ${target} for section "${section}": ${error.message}`)
    }
  }
  return cache
}

/** Resolve the effective action, substituting file contents from the cache. */
function resolveAction(table, promptDir, cache) {
  const action = actionOf(table)
  if (action.file === undefined) return action
  const target = isAbsolute(action.file) ? action.file : join(promptDir, action.file)
  const text = cache.get(target)
  if (text === undefined) {
    throw new Error(`dsh-prompt-overlay: ${target} was not loaded`)
  }
  return { ...action, text }
}

export function apply(ctx, config) {
  const settings = config
  if (settings.enabled === false) {
    ctx.logger?.info?.('prompt-overlay: disabled by config')
    return
  }

  const promptDir = settings.promptDir === '' ? join(PLUGIN_ROOT, 'prompts') : resolve(settings.promptDir)
  let cache
  let loadError
  const loading = loadPromptFiles(promptDir).then(
    (value) => { cache = value },
    (error) => {
      loadError = error
      throw error
    },
  )

  // Names verified once per preset; a later assembly reuses the result so the
  // check does not cost anything per step but still fires on the first turn
  // after boot. Presets have different section sets, so each is checked on its
  // own first assembly.
  const verified = new Set()

  ctx.on(
    'system-prompt/assemble',
    async (assembly, context, next) => {
      const preset = context.session?.header?.agentPreset
      if (UNOVERRIDDEN_PRESETS.has(preset)) return await next()

      try {
        await loading
      } catch {
        throw loadError
      }

      // Let every other contributor finish first: the overlay decorates the
      // final section list, so it must run after all of them.
      const result = await next()
      const sections = result.sections

      if (!verified.has(preset)) {
        verified.add(preset)
        const present = new Set(sections.map((section) => section.name))
        // A section targeted for removal is not required to exist: dropping a
        // section that a preset already omits is the desired end state, not a
        // broken upgrade. Only sections we rewrite or merely depend on must be
        // present.
        const removed = new Set(
          Object.entries(OVERRIDES)
            .filter(([, table]) => table === null)
            .map(([sectionName]) => sectionName),
        )
        const required = new Set(
          [...Object.keys(OVERRIDES), ...REQUIRED_SECTIONS].filter((entry) => !removed.has(entry)),
        )
        const missing = [...required].filter((entry) => !present.has(entry))
        if (missing.length > 0) {
          const message = `dsh-prompt-overlay: ${missing.length} expected system-prompt section(s) are missing: ${missing.join(', ')}. DSH 可能升级后重命名或移除了它们；请复核 overrides.js 与 REQUIRED_SECTIONS，或临时设置 enabled: false 回到原生提示词。`
          if (settings.failOnMissing !== false) throw new Error(message)
          ctx.logger?.warn?.(message)
          console.warn(message)
        }
      }

      if (settings.warnOnDrift !== false) {
        for (const section of sections) {
          const expected = OVERRIDES[section.name]?.expectSha256
          if (expected === undefined) continue
          const actual = sha256(section.text)
          if (actual !== expected) {
            const message = `dsh-prompt-overlay: section "${section.name}" 的原始文本已变化（期望 ${expected.slice(0, 12)}…，实际 ${actual.slice(0, 12)}…）。你的覆盖可能已过时，建议复核 prompts/ 下对应文件。`
            ctx.logger?.warn?.(message)
            console.warn(message)
          }
        }
      }

      // Apply the overlay in place. Removal uses a fresh array so the
      // underlying assembly array is never mutated while being iterated.
      const kept = []
      for (const section of sections) {
        const table = OVERRIDES[section.name]
        if (table === undefined) {
          kept.push(section)
          continue
        }
        const action = resolveAction(table, promptDir, cache)
        if (action.kind === 'remove') continue
        if (action.kind === 'replace') {
          kept.push({ ...section, text: action.text })
          continue
        }
        // append / prepend keep the official text and add our clause, so an
        // upstream improvement is never silently discarded.
        const combined = action.kind === 'append'
          ? `${section.text}\n\n${action.text}`
          : `${action.text}\n\n${section.text}`
        kept.push({ ...section, text: combined })
      }
      result.sections = kept
      return result
    },
    // `prepend: true` registers this listener ahead of others so that its
    // `next()` call runs every remaining contributor before the overlay logic.
    { prepend: true },
  )
}
