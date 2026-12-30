/** Taobao adapter over OpenCLI (`opencli taobao`). */
import { makeOffer, parsePrice, matchesSpecs, specTokens } from '../offer.mjs'

function sellerTypeFor(shop) {
  const name = String(shop ?? '')
  if (name.includes('官方')) return 'official'
  if (name.includes('旗舰店')) return 'flagship'
  return 'unknown'
}

export const taobao = {
  id: 'taobao',
  label: '淘宝',
  kind: 'new',

  async status(opencli) {
    const started = Date.now()
    const result = await opencli.run('taobao', ['whoami'])
    const latencyMs = Date.now() - started
    if (result.ok) return { platform: 'taobao', status: result.data?.logged_in ? 'ok' : 'needs_login', message: result.data?.logged_in ? '已登录' : '', latencyMs }
    return { platform: 'taobao', status: result.error?.status ?? 'error', message: result.error?.raw ?? result.error?.message ?? '', latencyMs }
  },

  async search(opencli, query, { limit = 10, sort = 'default', signal } = {}) {
    const args = ['search', String(query), '--limit', String(Math.min(Math.max(Number(limit) || 10, 1), 40))]
    if (sort && sort !== 'default') args.push('--sort', sort)
    const result = await opencli.run('taobao', args, { signal })
    if (!result.ok) return result
    const offers = result.data.map((row) => makeOffer({
      platform: 'taobao', kind: 'new', title: row.title, price: parsePrice(row.price), sales: row.sales || null,
      shop: row.shop || null, sellerType: sellerTypeFor(row.shop), location: row.location || null,
      itemId: row.item_id, url: row.url, source: 'search',
    }))
    return { ok: true, data: offers, cached: result.cached === true }
  },

  async sku(opencli, itemId, { signal } = {}) {
    const result = await opencli.run('taobao', ['sku', String(itemId)], { signal })
    if (!result.ok) return result
    const variants = result.data.map((row) => {
      const price = parsePrice(row.price)
      return {
        itemId: String(row.item_id), skuId: String(row.sku_id), spec: row.spec ?? null,
        price, subPrice: parsePrice(row.sub_price), stock: row.stock ?? null, saleable: row.saleable ?? null,
        priceUnverified: price == null,
      }
    })
    return { ok: true, data: variants }
  },

  async detail(opencli, itemId, { signal } = {}) {
    const result = await opencli.run('taobao', ['detail', String(itemId)], { signal })
    if (!result.ok) return result
    const fields = Object.fromEntries(result.data.map((row) => [row.field, row.value]))
    return { ok: true, data: { itemId: String(itemId), title: fields['商品名称'] ?? '', priceStatus: fields['价格状态'] ?? '', shop: fields['店铺'] ?? '', shipFrom: fields['发货地'] ?? '', specs: fields['可选规格'] ?? '', url: fields['链接'] ?? '' } }
  },

  /** Keep only variants matching the requested spec tokens (when given). */
  filterVariants(variants, specs) {
    const tokens = specTokens(specs)
    if (!tokens.length) return variants
    return variants.filter((variant) => matchesSpecs(`${variant.spec ?? ''} ${variant.skuId}`, tokens))
  },
}
