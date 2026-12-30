/** Zhuanzhuan optional adapter via the official MCP gateway (requires a user-issued Bearer token). */
import { makeOffer, parsePrice } from '../offer.mjs'

const ENDPOINT = 'https://mcp.zhuanzhuan.com/zai/zai-transfer'

function parseContentText(payload) {
  const result = payload?.result ?? payload
  const texts = Array.isArray(result?.content) ? result.content.filter((c) => c?.type === 'text').map((c) => c.text) : []
  for (const text of texts) {
    try {
      const parsed = JSON.parse(text)
      const list = parsed?.items ?? parsed?.data?.items ?? parsed?.list ?? parsed?.data?.list ?? (Array.isArray(parsed) ? parsed : null)
      if (Array.isArray(list)) return { items: list }
      if (Array.isArray(parsed?.data)) return { items: parsed.data }
      if (parsed && typeof parsed === 'object' && (parsed.code || parsed.message)) return { backendError: parsed }
    } catch (error) { if (!(error instanceof SyntaxError)) throw error }
  }
  return { items: [] }
}

function conditionOf(row) {
  const grade = row.overallCondition ?? row.qualityLevel ?? row.condition ?? row.grade ?? null
  if (grade) return String(grade)
  const chengSe = row.chengSe ?? ''
  if (!chengSe) return null
  return /^\d{2}[A-Za-z]$/.test(chengSe) ? chengSe : String(chengSe)
}

const mapRow = (row) => makeOffer({
  platform: 'zhuanzhuan', kind: 'used', title: row.title ?? row.itemTitle ?? row.name ?? '',
  price: parsePrice(row.price ?? row.salePrice ?? row.currentPrice ?? row.priceInfo),
  condition: conditionOf(row),
  location: row.cityName ?? row.location ?? row.city ?? null,
  shop: row.shopName ?? row.sellerName ?? null, sellerType: 'unknown',
  itemId: String(row.infoId ?? row.id ?? row.itemId ?? ''),
  url: row.jumpUrl ?? row.url ?? row.detailUrl ?? (row.infoId ? `https://www.zhuanzhuan.com/goods/${row.infoId}` : ''),
  source: 'search',
  ...(Array.isArray(row.serviceLabelsInfo) && row.serviceLabelsInfo.length ? { tags: row.serviceLabelsInfo.join(' · ') } : {}),
})

export const zhuanzhuan = {
  id: 'zhuanzhuan', label: '转转', kind: 'used',
  token: (config) => String(config?.zhuanzhuanToken ?? process.env.ZHUANZHUAN_MCP_TOKEN ?? '').trim(),

  async status(opencli, config) {
    const token = zhuanzhuan.token(config)
    if (!token) return { platform: 'zhuanzhuan', status: 'needs_config', message: '转转官方 MCP 搜索需要 Bearer Token（在 open.zhuanzhuan.com/mcp 登录获取）', latencyMs: 0 }
    const result = await zhuanzhuan.search(null, '键盘', { limit: 1 }, config)
    if (result.ok) return { platform: 'zhuanzhuan', status: result.data.length ? 'ok' : 'empty', message: result.data.length ? '已配置 Token，搜索可用' : '无结果', latencyMs: 0 }
    return { platform: 'zhuanzhuan', status: result.error?.status ?? 'error', message: result.error?.message ?? '', latencyMs: 0 }
  },

  async search(opencli, query, { limit = 10, signal, sort = 'default', minPrice, maxPrice } = {}, config = {}) {
    const token = zhuanzhuan.token(config)
    if (!token) return { ok: false, error: { status: 'needs_config', message: '转转官方 MCP 搜索需要 Bearer Token（在 open.zhuanzhuan.com/mcp 登录获取）' } }
    try {
      const priceOrder = sort === 'price' ? 2 : 0
      const hasMin = Number.isFinite(Number(minPrice)) && minPrice !== undefined && minPrice !== null && minPrice !== ''
      const hasMax = Number.isFinite(Number(maxPrice)) && maxPrice !== undefined && maxPrice !== null && maxPrice !== ''
      const priceRange = hasMin || hasMax ? `${hasMin ? Number(minPrice) : ''}_${hasMax ? Number(maxPrice) : ''}` : ''
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { keyword: String(query), priceOrder, priceRange } } }),
        signal: signal ?? AbortSignal.timeout(30000),
      })
      const payload = await response.json()
      if (!response.ok || payload?.error) {
        const upstreamStatus = Number(payload?.error?.code)
        const status = response.status === 401 || response.status === 403 || upstreamStatus === 401 || upstreamStatus === 403 ? 'needs_login' : response.status === 429 || upstreamStatus === 429 ? 'rate_limited' : 'error'
        return { ok: false, error: { status, message: String(payload?.error?.message ?? `HTTP ${response.status}`).slice(0, 200) } }
      }
      if (payload?.result?.isError) {
        const text = Array.isArray(payload.result.content) ? payload.result.content.map((c) => c?.text ?? '').join(' ') : ''
        const backend = (() => { try { return JSON.parse(text) } catch (error) { if (error instanceof SyntaxError) return null; throw error } })()
        const code = backend?.code
        const message = String(backend?.message ?? text ?? '转转搜索失败').slice(0, 200)
        if (code === 50203 || /未召回|无结果|没有找到/.test(message)) return { ok: true, data: [] }
        return { ok: false, error: { status: /未登录|过期|Token|token/.test(message) ? 'needs_login' : 'error', message } }
      }
      return { ok: true, data: parseContentText(payload).items.slice(0, Math.max(1, Math.min(Number(limit) || 10, 30))).map(mapRow) }
    } catch (error) {
      const status = error?.name === 'TimeoutError' ? 'timeout' : 'error'
      return { ok: false, error: { status, message: String(error?.message ?? error).slice(0, 200) } }
    }
  },
}
