import test from 'node:test'
import assert from 'node:assert/strict'
import { compareOffers } from '../lib/compare.mjs'

const offer = (platform, price, title = '商品') => ({ platform, kind: platform === 'xianyu' ? 'used' : 'new', title, price, itemId: '1', url: 'https://example.test/1', specStatus: undefined })

test('compareOffers merges both channels and keeps failures explicit', async () => {
  const adapters = {
    taobao: { async search() { return { ok: true, data: [offer('taobao', 219, '狼蛛 机械键盘 黑色 三模')] } } },
    xianyu: { async search() { return { ok: false, error: { status: 'needs_login', message: 'not logged in' } } } },
  }
  const result = await compareOffers({ query: '机械键盘', adapters, opencli: {}, platforms: ['taobao', 'xianyu'] })
  assert.equal(result.byPlatform.taobao.length, 1)
  assert.deepEqual(result.byPlatform.xianyu, [])
  assert.deepEqual(result.channels.map((c) => [c.platform, c.status]), [['taobao', 'ok'], ['xianyu', 'needs_login']])
  assert.deepEqual(Object.keys(result.byPlatform), ['taobao', 'xianyu'])
})

test('compareOffers turns thrown adapter errors into error statuses', async () => {
  const adapters = {
    taobao: { async search() { throw new Error('boom') } },
    xianyu: { async search() { return { ok: true, data: [] } } },
  }
  const result = await compareOffers({ query: '键盘', adapters, opencli: {}, platforms: ['taobao', 'xianyu'] })
  assert.equal(result.channels.find((c) => c.platform === 'taobao').status, 'error')
  assert.equal(result.channels.find((c) => c.platform === 'xianyu').status, 'empty')
})

test('compareOffers tags title matches against requested specs', async () => {
  const adapters = { taobao: { async search() { return { ok: true, data: [offer('taobao', 219, '狼蛛 机械键盘 黑色 三模'), offer('taobao', 199, '狼蛛 机械键盘 白色')] } } } }
  const result = await compareOffers({ query: '机械键盘', options: { specs: '黑色 三模' }, adapters, opencli: {}, platforms: ['taobao'] })
  assert.equal(result.byPlatform.taobao[0].specStatus, 'title_match')
  assert.equal(result.byPlatform.taobao[1].specStatus, 'spec_unverified')
})

test('compareOffers attaches verified and unverified SKU variants for Taobao', async () => {
  const adapters = { taobao: {
    async search() { return { ok: true, data: [{ ...offer('taobao', 219, '键盘A'), itemId: '1' }, { ...offer('taobao', 199, '键盘B'), itemId: '2' }, { ...offer('taobao', 99, '键盘C'), itemId: '3' }] } },
    async sku(opencli, itemId) {
      if (itemId === '1') return { ok: true, data: [{ itemId: '1', skuId: '11', spec: '颜色: 黑色/三模', price: null, subPrice: null, priceUnverified: true }, { itemId: '1', skuId: '12', spec: '颜色: 白色/三模', price: null, priceUnverified: true }] }
      return { ok: false, error: { status: 'timeout', message: 'timed out' } }
    },
    filterVariants(variants, tokens) { return variants.filter((v) => tokens.every((t) => v.spec.includes(t))) },
  } }
  const result = await compareOffers({ query: '键盘', options: { verifySku: true, skuTopN: 2, specs: '黑色' }, adapters, opencli: {}, platforms: ['taobao'] })
  const [first, second, third] = result.byPlatform.taobao
  assert.equal(first.specStatus, 'variant_matched')
  assert.equal(first.variantPriceStatus, 'unverified')
  assert.ok(first.skuStatus === 'ok' && second.skuStatus === 'timeout')
  assert.equal(first.variants.length, 1)
  assert.equal(first.variants[0].price, null)
  assert.equal(second.skuStatus, 'timeout')
  assert.equal(third.skuStatus, undefined)
})
