/** Zhihu research adapter over OpenCLI (`zhihu search / question`), requires login cookie. */

const mapRow = (row) => ({
  platform: 'zhihu', type: row.type ?? 'answer', id: String(row.url ?? '').match(/\/(?:answer|question)\/(?:\d+\/answer\/)?(\d+)/)?.[1] ?? '',
  title: String(row.title ?? '').trim(), author: row.author ?? '', votes: row.votes ?? 0, url: row.url ?? '',
})

export const zhihu = {
  id: 'zhihu', label: '知乎', kind: 'research',

  async status(opencli) {
    const started = Date.now()
    const result = await opencli.run('zhihu', ['whoami'])
    const latencyMs = Date.now() - started
    if (result.ok) return { platform: 'zhihu', status: 'ok', message: '已登录', latencyMs }
    return { platform: 'zhihu', status: result.error?.status ?? 'error', message: result.error?.raw ?? result.error?.message ?? '', latencyMs }
  },

  async search(opencli, query, { limit = 8, type = 'all', signal } = {}) {
    const safeType = ['all', 'answer', 'article', 'question'].includes(type) ? type : 'all'
    const result = await opencli.run('zhihu', ['search', String(query), '--limit', String(Math.min(Math.max(Number(limit) || 8, 1), 20)), '--type', safeType], { signal })
    if (!result.ok) return result
    return { ok: true, data: result.data.map(mapRow), cached: result.cached === true }
  },

  async question(opencli, id, { limit = 3, sort = 'default', signal } = {}) {
    const result = await opencli.run('zhihu', ['question', String(id), '--limit', String(Math.min(Math.max(Number(limit) || 3, 1), 10)), '--sort', sort === 'created' ? 'created' : 'default'], { signal })
    if (!result.ok) return result
    return { ok: true, data: result.data.map((row) => ({ id: String(row.id ?? ''), author: row.author ?? '', votes: row.votes ?? 0, url: row.url ?? '', excerpt: String(row.content ?? '').replace(/\s+/g, ' ').slice(0, 240) })) }
  },
}
