/** Read-only game index handbook: lookup Steam AppID by Chinese/English title with typo suggestions. */
import { readFileSync } from 'node:fs'

const DATA = JSON.parse(readFileSync(new URL('../data/game-index.json', import.meta.url), 'utf8'))

function normalize(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s\-_:：·・.。，,、'"“”‘’()（）\[\]【】!！?？]/g, '')
}

function distance(a, b) {
  const m = a.length; const n = b.length
  if (!m) return n; if (!n) return m
  const prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i += 1) {
    let left = i; let diag = prev[0]; prev[0] = i
    for (let j = 1; j <= n; j += 1) {
      const up = prev[j]
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      prev[j] = Math.min(prev[j] + 1, left + 1, diag + cost)
      left = prev[j]; diag = up
    }
  }
  return prev[n]
}

function allNames(entry) {
  return [entry.canonicalName, entry.englishName, ...entry.aliases].filter(Boolean)
}

/** Exact or substring matches first, then fuzzy suggestions for near-miss titles. */
export function findGames(query, { category } = {}) {
  const raw = String(query ?? '').trim()
  const needle = normalize(raw)
  const pool = DATA.entries.filter((entry) => !category || entry.category === category)
  const exact = pool.filter((entry) => allNames(entry).some((name) => normalize(name) === needle))
  if (exact.length) return { matches: exact, suggestions: [] }
  if (!needle) return { matches: [], suggestions: pool.slice(0, 8) }
  const partial = pool.filter((entry) => allNames(entry).some((name) => { const n = normalize(name); return n.includes(needle) || (needle.length >= 2 && needle.includes(n)) }))
  if (partial.length) return { matches: partial, suggestions: [] }
  const scored = pool.map((entry) => {
    const best = Math.min(...allNames(entry).map((name) => distance(normalize(name), needle)))
    return { entry, best, ratio: best / Math.max(needle.length, 1) }
  }).filter(({ best, ratio }) => best <= Math.max(2, Math.floor(needle.length * 0.45)) || ratio <= 0.45)
  scored.sort((a, b) => a.best - b.best)
  return { matches: [], suggestions: scored.slice(0, 5).map(({ entry }) => entry) }
}

export function listGames({ category } = {}) {
  const entries = DATA.entries.filter((entry) => !category || entry.category === category)
  return { meta: { ...DATA, entries: undefined }, categories: DATA.categories, entries }
}

export function getGame(idOrAppid) {
  const key = String(idOrAppid ?? '').trim().toLowerCase()
  return DATA.entries.find((entry) => entry.id === key || String(entry.steam.appid) === key) ?? null
}

export { DATA as GAME_INDEX }
