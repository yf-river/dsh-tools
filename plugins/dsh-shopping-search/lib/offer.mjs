/** Normalized offer and channel status helpers shared by every platform adapter. */

/** Parse a display price such as `¥219`, `1,299.00` or `¥109.88`; ranges yield the lower bound. */
export function parsePrice(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const match = value.replace(/,/g, '').match(/\d+(?:\.\d+)?/)
  if (!match) return null
  const amount = Number(match[0])
  return Number.isFinite(amount) ? amount : null
}

/** Split a spec request (`['黑色', '三模']` or a comma/space separated string) into lowercase tokens. */
export function specTokens(specs) {
  const list = Array.isArray(specs) ? specs : typeof specs === 'string' ? specs.split(/[\s,，;；/]+/) : []
  return list.map((part) => String(part ?? '').trim().toLowerCase()).filter(Boolean)
}

/** Whether every requested token appears in the given text. */
export function matchesSpecs(text, tokens) {
  if (!tokens.length) return true
  const haystack = String(text ?? '').toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}

/** Build one normalized Offer. */
export function makeOffer(input) {
  return {
    platform: input.platform,
    channel: input.channel ?? 'opencli',
    kind: input.kind ?? 'unknown',
    title: String(input.title ?? '').trim(),
    price: input.price ?? null,
    originalPrice: input.originalPrice ?? null,
    sales: input.sales ?? null,
    shop: input.shop ?? null,
    sellerType: input.sellerType ?? 'unknown',
    condition: input.condition || null,
    location: input.location || null,
    itemId: String(input.itemId ?? ''),
    skuId: input.skuId ?? null,
    spec: input.spec ?? null,
    url: input.url ?? '',
    capturedAt: input.capturedAt ?? new Date().toISOString(),
    source: input.source ?? 'search',
    ...(input.tags ? { tags: input.tags } : {}),
    ...(input.priceUnverified ? { priceUnverified: true } : {}),
    ...(input.specStatus ? { specStatus: input.specStatus } : {}),
    ...(input.variants ? { variants: input.variants } : {}),
  }
}

/** Build one ChannelStatus. */
export function channelStatus(platform, status, message = '', latencyMs = 0) {
  return { platform, status, message: String(message ?? '').slice(0, 300), latencyMs }
}
