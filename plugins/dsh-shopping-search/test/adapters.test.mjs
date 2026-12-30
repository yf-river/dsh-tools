import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyFailure, parseOpenCliOutput } from '../lib/opencli.mjs'
import { taobao } from '../lib/adapters/taobao.mjs'
import { xianyu } from '../lib/adapters/xianyu.mjs'

test('classifyFailure maps OpenCLI error codes to channel statuses', () => {
  assert.equal(classifyFailure({ code: 'AUTH_REQUIRED', message: 'not logged in' }).status, 'needs_login')
  assert.equal(classifyFailure({ message: 'Xianyu blocked by verification / risk control' }).status, 'blocked')
  assert.equal(classifyFailure({ message: 'rate limited' }).status, 'rate_limited')
  assert.equal(classifyFailure({ message: 'empty result' }).status, 'empty')
  assert.equal(classifyFailure({ code: 'TIMEOUT', message: 'timed out' }).status, 'timeout')
  assert.equal(classifyFailure({ message: 'boom', exitCode: 77 }).status, 'needs_login')
  assert.equal(classifyFailure({ message: 'boom', exitCode: 69 }).status, 'unreachable')
  assert.equal(classifyFailure({ message: 'boom', exitCode: 75 }).status, 'timeout')
  assert.equal(classifyFailure({ message: 'boom', exitCode: 1 }).status, 'error')
  assert.equal(classifyFailure({ code: 'BROWSER_CONNECT', message: 'cannot reach browser' }).status, 'unreachable')
})

test('parseOpenCliOutput handles real JSON lines, pretty JSON and garbage', () => {
  const ok = parseOpenCliOutput('{"ok":true,"data":[{"a":1}]}\n', '')
  assert.equal(ok.ok, true)
  assert.equal(ok.exitCode, 0)
  const auth = parseOpenCliOutput('{"ok":false,"error":{"code":"AUTH_REQUIRED","message":"no","exitCode":77}}', '')
  assert.equal(auth.ok, false)
  assert.equal(auth.exitCode, 77)
  const pretty = parseOpenCliOutput('{\n  "ok": true,\n  "data": [1]\n}', '')
  assert.equal(pretty.ok, true)
  const prefixed = parseOpenCliOutput('some log line\n{"ok":true,"data":[]}\n', '')
  assert.equal(prefixed.ok, true)
  const missing = parseOpenCliOutput('{"unrelated":true}', 'stderr text')
  assert.equal(missing.ok, false)
  const garbage = parseOpenCliOutput('not json', 'stderr text')
  assert.equal(garbage.ok, false)
})
const fakeOpencli = (rows, seen) => ({
  async run(site, args) { if (seen) seen.push([site, ...args]); return { ok: true, data: rows, cached: false } },
})

test('taobao.search maps rows into normalized offers', async () => {
  const seen = []
  const result = await taobao.search(fakeOpencli([{ rank: 1, title: '狼途T88', price: '¥219', sales: '6000+人付款', shop: '狼途数码旗舰店', location: '中国', item_id: 848890288922, url: 'https://item.taobao.com/item.htm?id=848890288922' }], seen), '机械键盘', { limit: 5 })
  assert.equal(result.ok, true)
  assert.deepEqual(seen[0], ['taobao', 'search', '机械键盘', '--limit', '5'])
  const offer = result.data[0]
  assert.equal(offer.platform, 'taobao')
  assert.equal(offer.price, 219)
  assert.equal(offer.itemId, '848890288922')
  assert.equal(offer.sellerType, 'flagship')
  assert.equal(offer.kind, 'new')
})

test('taobao.sku keeps null price explicit and filterVariants matches specs', async () => {
  const rows = [
    { item_id: '1', sku_id: '11', spec: '颜色分类: 青提/静音轴', price: null, sub_price: null, stock: 41, saleable: null },
    { item_id: '1', sku_id: '12', spec: '颜色分类: 黑莓/静音轴', price: '¥239', sub_price: null, stock: 2, saleable: true },
  ]
  const result = await taobao.sku(fakeOpencli(rows), '1')
  assert.equal(result.data[0].price, null)
  assert.equal(result.data[0].priceUnverified, true)
  assert.equal(result.data[1].price, 239)
  assert.equal(taobao.filterVariants(result.data, '青提').length, 1)
  assert.equal(taobao.filterVariants(result.data, '不存在').length, 0)
})

test('taobao.detail maps field rows to an object', async () => {
  const rows = [{ field: '商品名称', value: '狼途T88' }, { field: '价格状态', value: '天猫页面价格未核实' }, { field: '店铺', value: '狼途数码旗舰店' }]
  const result = await taobao.detail(fakeOpencli(rows), '848890288922')
  assert.equal(result.data.title, '狼途T88')
  assert.equal(result.data.priceStatus, '天猫页面价格未核实')
})

test('xianyu.search maps rows with filters into used offers', async () => {
  const seen = []
  const result = await xianyu.search(fakeOpencli([{ item_id: 1035235027539, title: '狼蛛键盘', price: '¥55', condition: '', location: '广东', url: '' }], seen), '机械键盘', { limit: 5, minPrice: 100, maxPrice: 300, city: '广州' })
  assert.equal(result.ok, true)
  assert.deepEqual(seen[0], ['xianyu', 'search', '机械键盘', '--limit', '5', '--min-price', '100', '--max-price', '300', '--city', '广州'])
  const offer = result.data[0]
  assert.equal(offer.kind, 'used')
  assert.equal(offer.price, 55)
  assert.equal(offer.sellerType, 'personal')
  assert.equal(offer.url, 'https://www.goofish.com/item?id=1035235027539')
})

test('xianyu.item maps detail fields', async () => {
  const row = { item_id: '1035235027539', title: '狼蛛', price: '¥55', original_price: '', condition: '', brand: 'AULA/狼蛛', category: '键盘', location: '东莞', seller_name: '电脑外设供应商', status: '在线', want_count: '9522', item_url: 'https://www.goofish.com/item?id=1035235027539' }
  const result = await xianyu.item(fakeOpencli([row]), '1035235027539')
  assert.equal(result.data.price, 55)
  assert.equal(result.data.brand, 'AULA/狼蛛')
  assert.equal(result.data.sellerName, '电脑外设供应商')
})

test('adapters surface error results unchanged', async () => {
  const failing = { async run() { return { ok: false, error: { status: 'needs_login', message: 'not logged in' } } } }
  const result = await xianyu.search(failing, '键盘')
  assert.equal(result.ok, false)
  assert.equal(result.error.status, 'needs_login')
  const status = await xianyu.status(failing)
  assert.equal(status.status, 'needs_login')
})