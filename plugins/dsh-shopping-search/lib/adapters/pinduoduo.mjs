/** Pinduoduo adapter over OpenCLI (`opencli pinduoduo search`, H5 first screen, max 20). */
import { makeOffer, parsePrice } from '../offer.mjs'

/** PDD's login redirect can surface as a generic CDP navigation error; treat it as needing login. */
export function pddFailureStatus(error) {
  const status = error?.status ?? 'error'
  if (status === 'needs_login') return status
  const text = `${error?.raw ?? ''} ${error?.message ?? ''}`
  if (/Inspected target navigated|login\.html|登录/.test(text)) return 'needs_login'
  return status
}

export const pinduoduo = {
  id: 'pinduoduo', label: '拼多多', kind: 'new',
  async status(opencli) {
    const started = Date.now()
    const result = await opencli.run('pinduoduo', ['search', '键盘', '--limit', '1'])
    if (result.ok) return { platform: 'pinduoduo', status: result.data.length ? 'ok' : 'empty', message: result.data.length ? '搜索可用' : '无结果', latencyMs: Date.now() - started }
    const status = pddFailureStatus(result.error)
    return { platform: 'pinduoduo', status, message: status === 'needs_login' ? '拼多多搜索需要登录态' : (result.error?.raw ?? result.error?.message ?? ''), latencyMs: Date.now() - started }
  },
  async search(opencli, query, { limit = 10, signal } = {}) {
    const args = ['search', String(query), '--limit', String(Math.min(Math.max(Number(limit) || 10, 1), 20))]
    const result = await opencli.run('pinduoduo', args, { signal })
    if (!result.ok) { const status = pddFailureStatus(result.error); if (status !== result.error?.status) return { ok: false, error: { ...result.error, status } }; return result }
    return { ok: true, data: result.data.map((row) => makeOffer({
      platform: 'pinduoduo', kind: 'new', title: row.title, price: parsePrice(row.price) ?? parsePrice(row.group_price),
      sales: row.sales || null, shop: null, sellerType: 'unknown', itemId: row.goods_id, url: row.url, source: 'search',
      ...(row.price_label ? { spec: row.price_label } : {}),
      ...(row.tags ? { tags: row.tags } : {}),
    })), cached: result.cached === true }
  },
}