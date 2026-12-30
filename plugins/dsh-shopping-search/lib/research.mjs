/** Fan out a research query across content platforms (Bilibili, Xiaohongshu, Zhihu) and enrich top hits with detail/comments. */
import { channelStatus } from './offer.mjs'

function questionIdFromUrl(url) {
  const match = String(url ?? '').match(/zhihu\.com\/question\/(\d+)/)
  return match ? match[1] : null
}

/** Run search on each research platform; one channel failing never hides another. */
export async function researchTopic({ query, options = {}, adapters, opencli, platforms, signal }) {
  const byPlatform = {}
  const channels = []
  await Promise.all(platforms.map(async (platform) => {
    const adapter = adapters[platform]
    const started = Date.now()
    let result
    try {
      result = await adapter.search(opencli, query, { limit: options.limit, sort: options.sort, type: options.type, signal })
    } catch (error) {
      result = { ok: false, error: { status: 'error', message: String(error?.message ?? error) } }
    }
    if (!result?.ok) {
      byPlatform[platform] = []
      channels.push(channelStatus(platform, result?.error?.status ?? 'error', result?.error?.raw ?? result?.error?.message ?? '', Date.now() - started))
      return
    }
    let items = Array.isArray(result.data) ? result.data.map((item) => ({ ...item })) : []
    const enrichTop = Math.min(Math.max(Number.isFinite(Number(options.enrichTop)) ? Math.trunc(Number(options.enrichTop)) : 2, 0), 4)
    for (let index = 0; index < Math.min(enrichTop, items.length); index += 1) {
      items[index] = await enrichItem({ platform, adapter, opencli, item: items[index], options, signal })
    }
    byPlatform[platform] = items
    channels.push(channelStatus(platform, items.length ? 'ok' : 'empty', result.cached ? 'cached' : '', Date.now() - started))
  }))
  const orderedByPlatform = Object.fromEntries(platforms.map((platform) => [platform, byPlatform[platform] ?? []]))
  const orderedChannels = platforms.map((platform) => channels.find((channel) => channel.platform === platform)).filter(Boolean)
  return { byPlatform: orderedByPlatform, channels: orderedChannels }
}

/** Best-effort detail/comments for one hit; a detail failure keeps the search row usable. */
async function enrichItem({ platform, adapter, opencli, item, options, signal }) {
  try {
    if (platform === 'bilibili' && adapter.detail) {
      const detail = await adapter.detail(opencli, item.id, { signal })
      if (detail.ok) {
        item.description = String(detail.data.description ?? '').slice(0, 500)
        item.detailStats = detail.data.stats ?? null
      } else {
        item.detailStatus = detail.error?.status ?? 'error'
      }
      if (adapter.comments) {
        const comments = await adapter.comments(opencli, item.id, { limit: options.commentLimit ?? 3, signal })
        if (comments.ok) item.topComments = comments.data.slice(0, 5)
        else item.commentsStatus = comments.error?.status ?? 'error'
      }
    }
    if (platform === 'zhihu' && adapter.question) {
      const questionId = item.type === 'question' ? item.id : questionIdFromUrl(item.url)
      if (questionId) {
        const answers = await adapter.question(opencli, questionId, { limit: options.answerLimit ?? 2, signal })
        if (answers.ok) item.answerExcerpts = answers.data.slice(0, 3)
        else item.detailStatus = answers.error?.status ?? 'error'
      }
    }
    if (platform === 'xiaohongshu' && adapter.note) {
      const note = await adapter.note(opencli, item.url, { signal })
      if (note.ok) {
        item.description = String(note.data.desc ?? note.data.content ?? note.data.description ?? '').slice(0, 500)
        item.detailStatus = 'ok'
      } else {
        item.detailStatus = note.error?.status ?? 'error'
      }
    }
  } catch (error) {
    item.detailStatus = 'error'
    item.detailError = String(error?.message ?? error).slice(0, 160)
  }
  return item
}
