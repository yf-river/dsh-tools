import test from 'node:test'
import assert from 'node:assert/strict'
import { pinduoduo, pddFailureStatus } from '../lib/adapters/pinduoduo.mjs'
import { smzdm } from '../lib/adapters/smzdm.mjs'
import { zhuanzhuan } from '../lib/adapters/zhuanzhuan.mjs'
import { bilibili } from '../lib/adapters/bilibili.mjs'
import { zhihu } from '../lib/adapters/zhihu.mjs'
import { xiaohongshu } from '../lib/adapters/xiaohongshu.mjs'
import { classifyFailure, looksLikeLoginWall, parseOpenCliOutput } from '../lib/opencli.mjs'
import { researchTopic } from '../lib/research.mjs'

const fake = (rows, seen) => ({ async run(s, args) { if (seen) seen.push([s, ...args]); return { ok: true, data: rows, cached: false } } })

test('pinduoduo.search maps rows, honors max 20 and falls back to group_price', async () => {
  const seen = []
  const result = await pinduoduo.search(fake([{ rank: 1, title: '键盘', price: '¥59.9', price_label: '券后', group_price: '69.90', sales: '已拼10万+件', tags: '百亿补贴', goods_id: '123456', url: 'https://mobile.yangkeduo.com/goods.html?goods_id=123456' }], seen), '机械键盘', { limit: 50 })
  assert.deepEqual(seen[0], ['pinduoduo', 'search', '机械键盘', '--limit', '20'])
  assert.equal(result.data[0].price, 59.9)
  assert.equal(result.data[0].sales, '已拼10万+件')
  const fallback = await pinduoduo.search(fake([{ title: 'x', price: '', group_price: '12.50', goods_id: '1', url: 'u' }]), '键盘')
  assert.equal(fallback.data[0].price, 12.5)
})

test('pddFailureStatus maps login redirect navigation errors to needs_login', () => {
  assert.equal(pddFailureStatus({ status: 'error', raw: 'Inspected target navigated or closed' }), 'needs_login')
  assert.equal(pddFailureStatus({ status: 'needs_login' }), 'needs_login')
  assert.equal(pddFailureStatus({ status: 'timeout', raw: 'timed out' }), 'timeout')
})

test('smzdm.search maps deal card fields with original price, mall and coupon note', async () => {
  const result = await smzdm.search(fake([{ rank: 1, title: '高斯机械键盘', price: '¥139', price_note: '（需用券）', original_price: '¥349', mall: '天猫精选', tags: '40天新低', url: 'https://www.smzdm.com/p/188095039/' }]), '键盘')
  const offer = result.data[0]
  assert.equal(offer.kind, 'promo')
  assert.equal(offer.price, 139)
  assert.equal(offer.originalPrice, 349)
  assert.equal(offer.shop, '天猫精选')
  assert.equal(offer.itemId, '188095039')
  assert.equal(offer.spec, '（需用券）')
})

test('zhuanzhuan without token returns needs_config and does not call network', async () => {
  const result = await zhuanzhuan.search(null, '键盘', {}, {})
  assert.equal(result.ok, false)
  assert.equal(result.error.status, 'needs_config')
  const status = await zhuanzhuan.status(null, { zhuanzhuanToken: '  ' })
  assert.equal(status.status, 'needs_config')
})

test('zhuanzhuan maps rows when token is configured and gateway returns MCP content', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ items: [{ infoId: 'abc', title: '二手键盘', price: 88, qualityLevel: '95新', cityName: '深圳', url: 'https://www.zhuanzhuan.com/goods/abc' }] }) }] } } } })
  try {
    const result = await zhuanzhuan.search(null, '键盘', { limit: 5 }, { zhuanzhuanToken: 'test-token' })
    assert.equal(result.ok, true)
    assert.equal(result.data[0].platform, 'zhuanzhuan')
    assert.equal(result.data[0].price, 88)
    assert.equal(result.data[0].condition, '95新')
    assert.equal(result.data[0].kind, 'used')
  } finally { globalThis.fetch = original }
})

test('zhuanzhuan maps gateway 401 to needs_login', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => ({ ok: false, status: 401, async json() { return { error: { message: 'token expired' } } } })
  try { const result = await zhuanzhuan.search(null, '键盘', {}, { zhuanzhuanToken: 'bad' }); assert.equal(result.error.status, 'needs_login') }
  finally { globalThis.fetch = original }
})

test('zhuanzhuan maps real gateway fields chengSe, serviceLabelsInfo and jumpUrl', async () => {
  const original = globalThis.fetch
  let sentBody = null
  globalThis.fetch = async (url, init) => { sentBody = JSON.parse(init.body); return { ok: true, status: 200, async json() { return { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ items: [{ infoId: '2132287425572114944', title: '95A 迈从 Ace 68 机械键盘', price: '168', chengSe: '95A', serviceLabelsInfo: ['键盘·第1名'], jumpUrl: 'https://zz3.cn/1hYe8L' }] }) }] } } } } }
  try {
    const result = await zhuanzhuan.search(null, '机械键盘', { limit: 5, sort: 'price', minPrice: 100, maxPrice: 500 }, { zhuanzhuanToken: 'test-token' })
    assert.equal(result.ok, true)
    assert.equal(result.data[0].price, 168)
    assert.equal(result.data[0].condition, '95A')
    assert.equal(result.data[0].url, 'https://zz3.cn/1hYe8L')
    assert.equal(result.data[0].itemId, '2132287425572114944')
    assert.equal(result.data[0].tags, '键盘·第1名')
    assert.equal(sentBody.params.arguments.priceOrder, 2)
    assert.equal(sentBody.params.arguments.priceRange, '100_500')
  } finally { globalThis.fetch = original }
})

test('zhuanzhuan treats backend no-model 50203 as empty instead of error', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return { jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: '后端返回 status=502, body={"code":50203,"message":"未召回到匹配的商品型号","data":null}' }] } } } })
  try { const result = await zhuanzhuan.search(null, '人体工学椅', {}, { zhuanzhuanToken: 'test-token' }); assert.equal(result.ok, true); assert.deepEqual(result.data, []) }
  finally { globalThis.fetch = original }
})

test('zhuanzhuan maps upstream JSON-RPC 401 error code to needs_login', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return { jsonrpc: '2.0', id: 1, error: { code: 401, message: '未登录或登录已过期' } } } })
  try { const result = await zhuanzhuan.search(null, '键盘', {}, { zhuanzhuanToken: 'bad' }); assert.equal(result.error.status, 'needs_login') }
  finally { globalThis.fetch = original }
})

test('bilibili.search maps videos and detail maps fields', async () => {
  const seen = []
  const result = await bilibili.search(fake([{ rank: 1, title: '人体工学椅评测', author: 'UP主', bvid: 'BV1DYht6GEUE', plays: 172914, likes: 1197, favorites: 962, danmaku: 100, duration: '4:21', pubdate_ts: 1790161200, url: 'https://www.bilibili.com/video/BV1DYht6GEUE', desc: '简介' }], seen), '工学椅', { limit: 3 })
  assert.deepEqual(seen[0], ['bilibili', 'search', '工学椅', '--limit', '3'])
  assert.equal(result.data[0].platform, 'bilibili')
  assert.equal(result.data[0].metrics.plays, 172914)
  assert.equal(result.data[0].id, 'BV1DYht6GEUE')
  const detail = await bilibili.detail(fake([{ field: 'title', value: '人体工学椅评测' }, { field: 'description', value: '详细简介' }, { field: 'view', value: '172914' }]), 'BV1DYht6GEUE')
  assert.equal(detail.data.description, '详细简介')
})

test('zhihu.search maps rows and question maps answer excerpts', async () => {
  const result = await zhihu.search(fake([{ rank: 1, title: '如何选购人体工学椅', type: 'answer', author: '答主', votes: 1200, url: 'https://www.zhihu.com/question/123/answer/456' }]), '工学椅', { limit: 3, type: 'bad' })
  assert.equal(result.data[0].votes, 1200)
  const answers = await zhihu.question(fake([{ id: '456', author: '答主', votes: 99, url: 'u', content: '白噪声 很多   空格' }]), '123')
  assert.equal(answers.data[0].excerpt, '白噪声 很多 空格')
})

test('xiaohongshu.search maps metrics and count parses Chinese units', async () => {
  assert.equal(xiaohongshu.count('1.2万'), 12000)
  assert.equal(xiaohongshu.count('3k'), 3000)
  assert.equal(xiaohongshu.count(''), null)
  const result = await xiaohongshu.search(fake([{ rank: 1, title: '工学椅避坑', author: '博主', url: 'https://www.xiaohongshu.com/explore/abc123', likes: '1.2万', collects: '300', comments: '20' }]), '工学椅')
  assert.equal(result.data[0].metrics.likes, 12000)
  assert.equal(result.data[0].id, 'abc123')
})

test('researchTopic isolates one channel failure and enriches Bilibili top items', async () => {
  const adapters = {
    bilibili: {
      async search() { return { ok: true, data: [{ platform: 'bilibili', id: 'BV1', title: '视频', url: 'https://www.bilibili.com/video/BV1' }, { platform: 'bilibili', id: 'BV2', title: '视频2', url: 'u2' }] } },
      async detail() { return { ok: true, data: { description: '描述', stats: { view: '10' } } } },
      async comments() { return { ok: true, data: [{ author: 'a', text: '评论', likes: 5 }] } },
    },
    xiaohongshu: { async search() { return { ok: true, data: [] } } },
    zhihu: { async search() { return { ok: false, error: { status: 'needs_login', message: 'login' } } } },
  }
  const result = await researchTopic({ query: '工学椅', options: { enrichTop: 1 }, adapters, opencli: {}, platforms: ['bilibili', 'xiaohongshu', 'zhihu'] })
  assert.equal(result.byPlatform.bilibili[0].description, '描述')
  assert.equal(result.byPlatform.bilibili[0].topComments.length, 1)
  assert.equal(result.byPlatform.bilibili[1].description, undefined)
  assert.deepEqual(result.channels.map((c) => [c.platform, c.status]), [['bilibili', 'ok'], ['xiaohongshu', 'empty'], ['zhihu', 'needs_login']])
})

test('login wall URL detection complements OpenCLI error classification', () => {
  assert.equal(looksLikeLoginWall('https://mobile.yangkeduo.com/login.html?from=x'), true)
  assert.equal(looksLikeLoginWall('about:blank'), false)
  assert.equal(classifyFailure({ code: 'UNKNOWN', message: 'x' }, 'at https://passport.bilibili.com/login').status, 'needs_login')
  assert.equal(parseOpenCliOutput('{"ok":false,"error":{"code":"AUTH_REQUIRED","message":"no","exitCode":77}}').exitCode, 77)
})
