/** Xiaohongshu research adapter over OpenCLI (`xiaohongshu search / note`), requires login. */

const count = (value) => {
  if (typeof value === 'number') return value
  const text = String(value ?? '').trim()
  const match = text.match(/([\d.]+)\s*([万wWkK]?)/)
  if (!match) return null
  const base = Number(match[1])
  if (!Number.isFinite(base)) return null
  const unit = match[2]
  return unit === '万' || unit === 'w' || unit === 'W' ? Math.round(base * 10000) : unit === 'k' || unit === 'K' ? Math.round(base * 1000) : Math.round(base)
}

export const xiaohongshu = {
  id: 'xiaohongshu', label: '小红书', kind: 'research',

  async status(opencli) {
    const started = Date.now()
    const result = await opencli.run('xiaohongshu', ['search', '选购', '--limit', '1'])
    const latencyMs = Date.now() - started
    if (result.ok) return { platform: 'xiaohongshu', status: 'ok', message: '已登录，搜索可用', latencyMs }
    return { platform: 'xiaohongshu', status: result.error?.status ?? 'error', message: result.error?.raw ?? result.error?.message ?? '', latencyMs }
  },

  async search(opencli, query, { limit = 8, sort = 'comprehensive', signal } = {}) {
    const safeSort = ['comprehensive', 'latest', 'most-liked', 'most-commented', 'most-collected'].includes(sort) ? sort : 'comprehensive'
    const result = await opencli.run('xiaohongshu', ['search', String(query), '--limit', String(Math.min(Math.max(Number(limit) || 8, 1), 20)), '--sort', safeSort], { signal })
    if (!result.ok) return result
    return { ok: true, data: result.data.map((row) => ({
      platform: 'xiaohongshu', type: 'note', id: String(row.url ?? '').match(/\/explore\/([a-f0-9]+)|\/discovery\/item\/([a-f0-9]+)/)?.[1] ?? '',
      title: String(row.title ?? '').trim(), author: row.author ?? '', url: row.url ?? '', publishedAt: row.published_at ?? '',
      metrics: { likes: count(row.likes), collects: count(row.collects), comments: count(row.comments) },
    })), cached: result.cached === true }
  },

  async note(opencli, noteId, { signal } = {}) {
    const result = await opencli.run('xiaohongshu', ['note', String(noteId)], { signal })
    if (!result.ok) return result
    const data = Object.fromEntries(result.data.map((row) => [row.field, row.value]))
    return { ok: true, data }
  },

  count,
}
