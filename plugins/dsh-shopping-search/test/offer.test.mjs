import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePrice, specTokens, matchesSpecs, makeOffer, channelStatus } from '../lib/offer.mjs'

test('parsePrice handles currency symbols, commas, ranges and junk', () => {
  assert.equal(parsePrice('¥219'), 219)
  assert.equal(parsePrice('¥251.1'), 251.1)
  assert.equal(parsePrice('¥1,299.00'), 1299)
  assert.equal(parsePrice('¥55-¥88'), 55)
  assert.equal(parsePrice(99), 99)
  assert.equal(parsePrice('面议'), null)
  assert.equal(parsePrice(null), null)
})

test('spec tokens split on separators and match case-insensitively', () => {
  assert.deepEqual(specTokens('黑色 三模，静音'), ['黑色', '三模', '静音'])
  assert.deepEqual(specTokens(['Black', 'Pro']), ['black', 'pro'])
  assert.equal(matchesSpecs('青提/静音轴/黑色 104键', specTokens('黑色 静音')), true)
  assert.equal(matchesSpecs('白色 有线', specTokens('黑色')), false)
  assert.equal(matchesSpecs('anything', []), true)
})

test('makeOffer fills defaults and keeps optional verification flags', () => {
  const offer = makeOffer({ platform: 'taobao', kind: 'new', title: ' 键盘 ', price: 99, itemId: 123, url: 'https://x' })
  assert.equal(offer.title, '键盘')
  assert.equal(offer.itemId, '123')
  assert.equal(offer.channel, 'opencli')
  assert.equal(offer.sellerType, 'unknown')
  assert.ok(offer.capturedAt)
  const variant = makeOffer({ platform: 'taobao', title: 't', price: null, priceUnverified: true })
  assert.equal(variant.priceUnverified, true)
})

test('channelStatus truncates long messages', () => {
  const status = channelStatus('taobao', 'blocked', 'x'.repeat(500), 12)
  assert.equal(status.message.length, 300)
  assert.equal(status.latencyMs, 12)
})
