/** Bilibili research adapter over OpenCLI (`bilibili search / video / comments`). */

const mapVideo = (row) => ({
  platform: 'bilibili', type: 'video', id: row.bvid, title: String(row.title ?? '').trim(), author: row.author ?? '',
  url: row.url ?? `https://www.bilibili.com/video/${row.bvid}`,
  metrics: { plays: row.plays ?? null, likes: row.likes ?? null, favorites: row.favorites ?? null, danmaku: row.danmaku ?? null, duration: row.duration ?? '' },
  publishedTs: Number.isFinite(Number(row.pubdate_ts)) && Number(row.pubdate_ts) > 0 ? Number(row.pubdate_ts) : null,
  ...(row.desc ? { summary: String(row.desc).slice(0, 300) } : {}),
})

export const bilibili = {
  id: 'bilibili', label: 'B站', kind: 'research',

  async status(opencli) {
    const started = Date.now()
    const result = await opencli.run('bilibili', ['search', '评测', '--limit', '1'])
    const latencyMs = Date.now() - started
    if (result.ok) {
      const login = await opencli.run('bilibili', ['whoami'], { timeoutMs: 15000 }).catch(() => null)
      const loggedIn = login?.ok === true
      return { platform: 'bilibili', status: 'ok', message: loggedIn ? '已登录：搜索、视频详情、字幕、AI 总结可用' : '未登录：搜索与视频详情可用；字幕/AI 总结需登录（可用 shopping_login 扫码）', latencyMs }
    }
    return { platform: 'bilibili', status: result.error?.status ?? 'error', message: result.error?.raw ?? result.error?.message ?? '', latencyMs }
  },

  async search(opencli, query, { limit = 8, signal } = {}) {
    const result = await opencli.run('bilibili', ['search', String(query), '--limit', String(Math.min(Math.max(Number(limit) || 8, 1), 30))], { signal })
    if (!result.ok) return result
    return { ok: true, data: result.data.map(mapVideo), cached: result.cached === true }
  },

  async detail(opencli, bvid, { signal } = {}) {
    const result = await opencli.run('bilibili', ['video', String(bvid)], { signal })
    if (!result.ok) return result
    const fields = Object.fromEntries(result.data.map((row) => [row.field, row.value]))
    return { ok: true, data: { id: String(bvid), title: fields.title ?? '', author: fields.author ?? '', publishedAt: fields.publish_time ?? '', duration: fields.duration ?? '', description: fields.description ?? fields.desc ?? '', stats: { view: fields.view ?? null, like: fields.like ?? null, coin: fields.coin ?? null, favorite: fields.favorite ?? null, reply: fields.reply ?? null } } }
  },

  async comments(opencli, bvid, { limit = 5, signal } = {}) {
    const result = await opencli.run('bilibili', ['comments', String(bvid), '--limit', String(Math.min(Math.max(Number(limit) || 5, 1), 20))], { signal })
    if (!result.ok) return result
    return { ok: true, data: result.data.map((row) => ({ author: row.author ?? '', text: String(row.text ?? '').slice(0, 240), likes: row.likes ?? 0, time: row.time ?? '' })) }
  },
}
