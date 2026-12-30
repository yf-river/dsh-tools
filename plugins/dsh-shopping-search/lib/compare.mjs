/** Fan out one query across platform adapters and merge results without letting one channel hide another's failure. */
import { channelStatus, matchesSpecs, specTokens } from './offer.mjs'

/** Run search on each platform in parallel; failures become channel statuses, never empty success. */
export async function compareOffers({ query, options = {}, adapters, opencli, platforms, signal }) {
  const byPlatform = {}
  const channels = []
  await Promise.all(platforms.map(async (platform) => {
    const adapter = adapters[platform]
    const started = Date.now()
    let result
    try {
      result = await adapter.search(opencli, query, { limit: options.limit, minPrice: options.minPrice, maxPrice: options.maxPrice, province: options.province, city: options.city, sort: options.sort, signal }, options.config)
    } catch (error) {
      result = { ok: false, error: { status: 'error', message: String(error?.message ?? error) } }
    }
    const latencyMs = Date.now() - started
    if (!result?.ok) {
      byPlatform[platform] = []
      channels.push(channelStatus(platform, result?.error?.status ?? 'error', result?.error?.raw ?? result?.error?.message ?? '', latencyMs))
      return
    }
    let offers = Array.isArray(result.data) ? result.data : []
    if (platform !== 'xianyu') {
      const min = Number.isFinite(Number(options.minPrice)) && options.minPrice !== undefined && options.minPrice !== null && options.minPrice !== '' ? Number(options.minPrice) : null
      const max = Number.isFinite(Number(options.maxPrice)) && options.maxPrice !== undefined && options.maxPrice !== null && options.maxPrice !== '' ? Number(options.maxPrice) : null
      if (min !== null || max !== null) offers = offers.filter((offer) => offer.price != null && (min === null || offer.price >= min) && (max === null || offer.price <= max))
    }
    const tokens = specTokens(options.specs)

    if (tokens.length) {
      offers = offers.map((offer) => ({ ...offer, specStatus: matchesSpecs(`${offer.title} ${offer.spec ?? ''}`, tokens) ? 'title_match' : 'spec_unverified' }))
    }
    if (platform === 'taobao' && options.verifySku && adapter.sku && offers.length) {
      offers = await verifyTaobaoSkus({ adapter, opencli, offers, tokens, topN: options.skuTopN, signal })
    }
    byPlatform[platform] = offers
    channels.push(channelStatus(platform, offers.length ? 'ok' : 'empty', result.cached ? 'cached' : '', latencyMs))
  }))
  const orderedByPlatform = Object.fromEntries(platforms.map((platform) => [platform, byPlatform[platform] ?? []]))
  const orderedChannels = platforms.map((platform) => channels.find((channel) => channel.platform === platform)).filter(Boolean)
  return { byPlatform: orderedByPlatform, channels: orderedChannels }
}

/** Attach matched SKU variants to the top N Taobao offers; null prices stay explicitly unverified. */
async function verifyTaobaoSkus({ adapter, opencli, offers, tokens, topN, signal }) {
  const count = Math.min(offers.length, Math.min(Math.max(Math.trunc(Number(topN)) || 2, 1), 5))
  const enriched = []
  for (let index = 0; index < offers.length; index += 1) {
    const offer = offers[index]
    if (index >= count) { enriched.push(offer); continue }
    let sku
    try {
      sku = await adapter.sku(opencli, offer.itemId, { signal })
    } catch (error) {
      sku = { ok: false, error: { status: 'error', message: String(error?.message ?? error) } }
    }
    if (!sku?.ok) { enriched.push({ ...offer, skuStatus: sku?.error?.status ?? 'error' }); continue }
    const matched = tokens.length ? adapter.filterVariants(sku.data, tokens) : sku.data
    if (!matched.length) { enriched.push({ ...offer, skuStatus: 'ok', specStatus: 'spec_not_found' }); continue }
    enriched.push({
      ...offer,
      skuStatus: 'ok',
      specStatus: 'variant_matched',
      variants: matched.slice(0, 8),
      variantsTotal: matched.length,
      variantPriceStatus: matched.some((variant) => variant.price != null) ? 'prices_returned' : 'unverified',
    })
  }
  return enriched
}