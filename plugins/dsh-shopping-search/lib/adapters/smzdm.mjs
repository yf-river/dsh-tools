/** SMZDM deal search over OpenCLI (`opencli smzdm search`), relying on the layout-fixed user adapter under `opencli-clis/smzdm/search.js`. */
import { makeOffer, parsePrice } from '../offer.mjs'

export const smzdm = {
  id: 'smzdm', label: '什么值得买', kind: 'promo',
  async status(opencli) {
    const started = Date.now()
    const result = await opencli.run('smzdm', ['search', '键盘', '--limit', '1'])
    if (result.ok) return { platform: 'smzdm', status: result.data.length ? 'ok' : 'empty', message: result.data.length ? '搜索可用（好价爆料，非实时全量报价）' : '无结果', latencyMs: Date.now() - started }
    return { platform: 'smzdm', status: result.error?.status ?? 'error', message: result.error?.raw ?? result.error?.message ?? '', latencyMs: Date.now() - started }
  },
  async search(opencli, query, { limit = 10, signal } = {}) {
    const args = ['search', String(query), '--limit', String(Math.min(Math.max(Number(limit) || 10, 1), 100))]
    const result = await opencli.run('smzdm', args, { signal })
    if (!result.ok) return result
    return { ok: true, data: result.data.map((row) => makeOffer({
      platform: 'smzdm', kind: 'promo', title: row.title, price: parsePrice(row.price), originalPrice: parsePrice(row.original_price),
      shop: row.mall || null, sellerType: 'unknown', itemId: row.url?.match(/\/p\/(\d+)/)?.[1] ?? '', url: row.url, source: 'search',
      ...(row.price_note ? { spec: row.price_note } : {}),
      ...(row.tags ? { tags: row.tags } : {}),
    })), cached: result.cached === true }
  },
}
