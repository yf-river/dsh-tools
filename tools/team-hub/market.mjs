/**
 * Shared plugin market for the Team Hub.
 *
 * Each team owns fragments instead of one shared file: a team writes its own
 * `*.json` into the market directory and never touches another team's file, so
 * contributions merge without conflicts (the same property a Git-hosted market
 * needs). The hub merges every fragment into one index document and serves it,
 * so every team's Discover page reads the same catalogue.
 *
 * A fragment is either a complete index (`format`, `title`, `plugins`) or a
 * bare `{ "plugins": [...] }` list; the hub supplies the envelope. Duplicate
 * package names across fragments are refused loudly: the same plugin claimed by
 * two teams is a decision someone has to make, not something to merge quietly.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Market title used when no fragment declares one. */
const DEFAULT_TITLE = { en: 'Team Market', zh: '团队共享插件市场' }

/**
 * Read every fragment in the market directory, in filename order.
 * @param dir - market directory; missing or empty yields no fragments.
 * @returns parsed fragment documents.
 */
function readFragments(dir) {
  let entries
  try {
    entries = readdirSync(dir).filter(name => name.endsWith('.json')).sort()
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  const fragments = []
  for (const name of entries) {
    const path = join(dir, name)
    let document
    try {
      document = JSON.parse(readFileSync(path, 'utf8'))
    } catch (error) {
      throw new Error(`team-hub market: ${name} is not valid JSON (${error.message})`)
    }
    if (document === null || typeof document !== 'object' || Array.isArray(document)) {
      throw new Error(`team-hub market: ${name} must be a JSON object`)
    }
    fragments.push({ name, document })
  }
  return fragments
}

/**
 * Build the merged index document from the market fragments.
 *
 * The result is validated for the fields this hub owns (a `plugins` array, one
 * object per plugin with a string `name`); DSH itself re-validates the whole
 * document against the format when it fetches it.
 * @param dir - market directory.
 * @returns `{ index, sources }` where `sources` names each contributing fragment.
 */
export function buildMarketIndex(dir) {
  const fragments = readFragments(dir)
  const plugins = []
  const owner = new Map()
  let title
  let description

  for (const { name, document } of fragments) {
    if (title === undefined && document.title !== undefined) title = document.title
    if (description === undefined && document.description !== undefined) description = document.description
    const declared = document.plugins ?? []
    if (!Array.isArray(declared)) throw new Error(`team-hub market: ${name} has a non-array "plugins"`)
    for (const plugin of declared) {
      if (plugin === null || typeof plugin !== 'object' || typeof plugin.name !== 'string') {
        throw new Error(`team-hub market: ${name} has a plugin without a string "name"`)
      }
      const previous = owner.get(plugin.name)
      if (previous !== undefined) {
        throw new Error(`team-hub market: "${plugin.name}" is claimed by both ${previous} and ${name}`)
      }
      owner.set(plugin.name, name)
      plugins.push(plugin)
    }
  }

  return {
    index: {
      format: 1,
      title: title ?? DEFAULT_TITLE,
      ...(description === undefined ? {} : { description }),
      plugins,
    },
    sources: fragments.map(fragment => fragment.name),
  }
}

/**
 * Fingerprint the market directory so a serving cache can tell when to rebuild.
 * @param dir - market directory.
 * @returns a string that changes whenever a fragment is added, removed, or edited.
 */
export function marketFingerprint(dir) {
  let entries
  try {
    entries = readdirSync(dir).filter(name => name.endsWith('.json')).sort()
  } catch (error) {
    if (error.code === 'ENOENT') return 'missing'
    throw error
  }
  return entries.map((name) => {
    const stats = statSync(join(dir, name))
    return `${name}:${String(stats.mtimeMs)}:${String(stats.size)}`
  }).join('|')
}
