/** Xianyu (Goofish) adapter over OpenCLI (`opencli xianyu`). */
import { makeOffer, parsePrice } from '../offer.mjs'

export const xianyu = {
  id: 'xianyu',
  label: '闲鱼',
  kind: 'used',

  async status(opencli) {
    const started = Date.now()
    const result = await opencli.run('xianyu', ['whoami'])
    const latencyMs = Date.now() - started
    if (result.ok) return { platform: 'xianyu', status: result.data?.logged_in ? 'ok' : 'needs_login', message: result.data?.logged_in ? '已登录' : '', latencyMs }
    return { platform: 'xianyu', status: result.error?.status ?? 'error', message: result.error?.raw ?? result.error?.message ?? '', latencyMs }
  },

  async search(opencli, query, { limit = 10, minPrice, maxPrice, province, city, signal } = {}) {
    const args = ['search', String(query), '--limit', String(Math.min(Math.max(Number(limit) || 10, 1), 60))]
    if (Number.isFinite(Number(minPrice))) args.push('--min-price', String(Number(minPrice)))
    if (Number.isFinite(Number(maxPrice))) args.push('--max-price', String(Number(maxPrice)))
    if (province) args.push('--province', String(province))
    if (city) args.push('--city', String(city))
    const result = await opencli.run('xianyu', args, { signal })
    if (!result.ok) return result
    const offers = result.data.map((row) => makeOffer({
      platform: 'xianyu', kind: 'used', title: row.title, price: parsePrice(row.price),
      condition: row.condition || null, location: row.location || null, shop: row.brand || null,
      sellerType: 'personal', itemId: row.item_id, url: row.url || `https://www.goofish.com/item?id=${row.item_id}`,
      source: 'search',
    }))
    return { ok: true, data: offers, cached: result.cached === true }
  },

  async item(opencli, itemId, { signal } = {}) {
    const result = await opencli.run('xianyu', ['item', String(itemId)], { signal })
    if (!result.ok) return result
    const row = result.data?.[0] ?? {}
    return { ok: true, data: {
      itemId: String(row.item_id ?? itemId), title: row.title ?? '', price: parsePrice(row.price), originalPrice: parsePrice(row.original_price),
      condition: row.condition || null, brand: row.brand || null, category: row.category || null, location: row.location || null,
      sellerName: row.seller_name || null, sellerScore: row.seller_score || null, status: row.status ?? '',
      wantCount: row.want_count || null, collectCount: row.collect_count || null, browseCount: row.browse_count || null,
      url: row.item_url || `https://www.goofish.com/item?id=${itemId}`,
    } }
  },
}
