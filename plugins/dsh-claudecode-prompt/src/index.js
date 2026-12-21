/**
 * Claude Code prompt overlay for DeepSeek Harness.
 *
 * Built like dsh-prompt-overlay (declarative, reversible, self-checking) but
 * shipping the Claude Code system prompt and tool descriptions extracted from
 * killher1/dsh-claude-preset (MIT).
 *
 * Why an overlay instead of an agent preset: a preset chooses which plugins are
 * mounted, which changes the tool set and requires copying profile wiring. This
 * plugin leaves every mounted tool alone and only rewrites the prompt text at
 * assembly time, and optionally the per-tool description attached to each tool
 * definition. Setting `enabled: false` restores stock DSH immediately.
 *
 * Text sources:
 *   - prompts/claude-code.md: the Claude Code behavioural system prompt
 *     (replaces deployment:persona-prefix; harness:identity is kept).
 *   - prompts/search-guidance.md: the glob/grep usage discipline.
 *   - src/tool-descriptions.js: Claude Code tool descriptions; appended to the
 *     original description so DSH-specific runtime contracts survive upgrades.
 *
 * @module @yf-river/dsh-claudecode-prompt
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SEARCH_TOOLS_GUIDANCE, TOOL_DESCRIPTION_BUILDERS } from './tool-descriptions.js'

export const name = 'claudecode-prompt'

/** The prompt registry and tool registry this plugin decorates. */
export const inject = ['systemPrompt']

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Resolve plugin config with defaults. */
export function resolveConfig(raw = {}) {
  const config = raw !== null && typeof raw === 'object' ? raw : {}
  const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback)
  const list = (value) => (Array.isArray(value) ? value.filter(item => typeof item === 'string' && item.length > 0) : [])
  return {
    enabled: bool(config.enabled, true),
    promptDir: typeof config.promptDir === 'string' && config.promptDir.length > 0 ? config.promptDir : '',
    rewriteToolDescriptions: bool(config.rewriteToolDescriptions, true),
    rewriteToolSections: bool(config.rewriteToolSections, true),
    appendToolDescriptions: bool(config.appendToolDescriptions, true),
    toolNames: list(config.toolNames),
    failOnMissing: bool(config.failOnMissing, false),
    sections: config.sections !== null && typeof config.sections === 'object' ? config.sections : {},
    statsFile: typeof config.statsFile === 'string' ? config.statsFile : '',
  }
}

function readText(file) {
  return readFileSync(file, 'utf8').trimEnd()
}

/** Load prompt files whose paths are configured relative to promptDir. */
export function loadPrompts(promptDir) {
  const prompt = readText(join(promptDir, 'claude-code.md'))
  const searchFile = join(promptDir, 'search-guidance.md')
  const search = existsSync(searchFile) ? readText(searchFile) : SEARCH_TOOLS_GUIDANCE
  return { prompt, search }
}

/**
 * Apply the overlay.
 * @param ctx - plugin context with systemPrompt.
 * @param rawConfig - see {@link resolveConfig}.
 */
export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig)
  if (!config.enabled) {
    ctx.logger?.info?.('claudecode-prompt: disabled by config')
    return
  }
  const promptDir = config.promptDir === ''
    ? join(PLUGIN_ROOT, 'prompts')
    : isAbsolute(config.promptDir) ? config.promptDir : resolve(config.promptDir)
  let texts
  try {
    texts = loadPrompts(promptDir)
  } catch (error) {
    throw new Error(`dsh-claudecode-prompt: cannot read prompts from ${promptDir}: ${error.message}`)
  }

  // ── Prompt sections: let every other contributor finish first.
  ctx.on('system-prompt/assemble', async (assembly, _context, next) => {
    const result = await next()
    const sections = result.sections
    if (config.rewriteToolSections) {
      const present = new Set(sections.map(section => section.name))
      const missing = ['deployment:persona-prefix', 'tool:read', 'tool:write', 'tool:edit', 'tool:bash', 'tool:glob', 'tool:grep']
        .filter(name => !present.has(name))
      if (missing.length > 0) {
        const message = `dsh-claudecode-prompt: missing expected system-prompt sections: ${missing.join(', ')}`
        if (config.failOnMissing) throw new Error(message)
        ctx.logger?.debug?.(message)
      }
    }
    const out = []
    for (const section of sections) {
      if (section.name === 'deployment:persona-prefix') {
        out.push({ ...section, text: texts.prompt })
        continue
      }
      if (config.rewriteToolSections && SHADOWED_SECTION_NAMES.has(section.name)) {
        // Claude guidance lives in the shadowed tool description; blank the
        // duplicate DSH section so the instructions are not paid for twice.
        continue
      }
      if (config.rewriteToolSections && section.name === 'claude-code:search-guidance') {
        out.push({ ...section, text: texts.search })
        continue
      }
      out.push(section)
    }
    if (config.rewriteToolSections && !out.some(section => section.name === 'claude-code:search-guidance')) {
      const anchor = out.find(section => section.name === 'tool:grep' || section.name === 'tool:glob')
      const order = anchor === undefined ? 1400 : 1400
      out.push({ name: 'claude-code:search-guidance', order, text: texts.search })
    }
    result.sections = out
    return result
  }, { prepend: true })

  // ── Tool descriptions: per-agent scoped shadowing, as dsh-claude-preset does.
  ctx.inject(['tools', 'agents'], (scopeCtx) => {
    /** @type {Map<object, { restore: Array<() => void>, tools: Map<string, () => void> }>} */
    const tracked = new Map()
    let disposed = false

    const safeDispose = (dispose) => {
      if (typeof dispose !== 'function') return
      try { dispose() } catch { /* Scope teardown continues. */ }
    }

    const targetNames = () => (config.toolNames.length > 0 ? config.toolNames : Object.keys(TOOL_DESCRIPTION_BUILDERS))

    const readToolDef = (toolName, agent) => {
      try {
        if (typeof scopeCtx.tools.registered === 'function') return scopeCtx.tools.registered(toolName, agent)
        return scopeCtx.tools.get(toolName, agent)
      } catch {
        return undefined
      }
    }

    const syncAgent = (agent) => {
      if (disposed || agent === undefined || agent?.ctx?.tools === undefined) return
      let entry = tracked.get(agent)
      if (entry === undefined) {
        entry = { tools: new Map(), restore: [] }
        tracked.set(agent, entry)
        try {
          agent.ctx.effect(() => () => {
            tracked.delete(agent)
          }, 'claudecode-prompt.agent-cleanup')
        } catch {
          tracked.delete(agent)
          return
        }
      }
      for (const toolName of targetNames()) {
        if (entry.tools.has(toolName)) continue
        const buildDescription = TOOL_DESCRIPTION_BUILDERS[toolName]
        if (typeof buildDescription !== 'function') continue
        const baseDef = readToolDef(toolName, agent)
        if (baseDef === undefined) continue
        const original = baseDef.description
        let description
        try {
          description = buildDescription(baseDef)
        } catch (error) {
          ctx.logger?.warn?.(`claudecode-prompt: failed to build description for "${toolName}": ${String(error)}`)
          continue
        }
        if (typeof description !== 'string' || description.length === 0) continue
        const nextDescription = config.appendToolDescriptions && typeof original === 'string' && original.length > 0
          ? `${original}\n\n${description}`
          : description
        const shadowed = { ...baseDef, description: nextDescription, guidance: undefined }
        const restore = baseDef.guidance
        // A guidance field points at the tool:* prompt section. When that
        // section is blanked by this plugin, drop the pointer too.
        if (config.rewriteToolSections && shadowed.guidance !== undefined) {
          const guidanceSection = baseDef.guidance?.section ?? `tool:${toolName}`
          if (!SHADOWED_SECTION_NAMES.has(guidanceSection)) shadowed.guidance = baseDef.guidance
        }
        try {
          const dispose = agent.ctx.tools.register(shadowed)
          entry.tools.set(toolName, dispose)
          entry.restore.push(restore)
        } catch (error) {
          ctx.logger?.warn?.(`claudecode-prompt: failed to shadow tool "${toolName}": ${String(error)}`)
        }
      }
    }

    const detach = (agent) => {
      const entry = tracked.get(agent)
      if (entry === undefined) return
      tracked.delete(agent)
      for (const dispose of entry.tools.values()) safeDispose(dispose)
      entry.tools.clear()
      entry.restore.length = 0
    }

    scopeCtx.on('agent/created', ({ agent }) => syncAgent(agent))
    scopeCtx.on('agent/disposed', ({ agent }) => detach(agent))
    scopeCtx.effect(() => () => {
      disposed = true
      for (const agent of [...tracked.keys()]) detach(agent)
    }, 'claudecode-prompt.cleanup')

    queueMicrotask(() => {
      if (disposed) return
      try {
        const live = scopeCtx.agents.list()
        for (const agent of live) syncAgent(agent)
      } catch {
        // No live agents at mount time.
      }
    })
  })
}

/** Sections whose DSH text is superseded by the shadowed tool descriptions. */
const SHADOWED_SECTION_NAMES = new Set(['tool:read', 'tool:write', 'tool:edit', 'tool:bash', 'tool:pwsh', 'tool:web_fetch', 'tool:web_search'])
