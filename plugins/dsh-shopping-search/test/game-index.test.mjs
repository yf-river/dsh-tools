import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { findGames, getGame, listGames, GAME_INDEX } from '../lib/game-index.mjs'
import { apply } from '../index.js'

const DATA = JSON.parse(readFileSync(new URL('../data/game-index.json', import.meta.url), 'utf8'))

test('game index data is complete and every Steam link matches its AppID', () => {
  assert.equal(DATA.schema, 1)
  assert.equal(DATA.region, 'CN')
  assert.equal(DATA.currency, 'CNY')
  assert.equal(DATA.entries.length, 16)
  assert.deepEqual(DATA.categories.map((c) => c.id), ['coop-puzzle', 'open-world-action', 'roguelike'])
  const ids = new Set()
  for (const entry of DATA.entries) {
    assert.ok(entry.id && entry.canonicalName && entry.englishName && Array.isArray(entry.aliases))
    assert.ok(entry.aliases.includes(entry.canonicalName), entry.id)
    assert.ok(Number.isInteger(entry.steam.appid) && entry.steam.appid > 0, entry.id)
    assert.equal(entry.steam.url, `https://store.steampowered.com/app/${entry.steam.appid}/`)
    assert.equal(entry.steam.exists, true)
    assert.equal(entry.steam.windows, true)
    assert.equal(ids.has(entry.steam.appid), false, `duplicate appid ${entry.steam.appid}`)
    ids.add(entry.steam.appid)
    if (entry.price) {
      assert.ok(entry.price.current > 0 && entry.price.original >= entry.price.current && entry.price.currency === 'CNY', entry.id)
    } else {
      assert.equal(entry.steam.status, 'upcoming', entry.id)
    }
  }
  assert.equal(DATA.updatedAt, '2026-12-23')
  assert.equal(new Set(DATA.entries.map((e) => e.id)).size, DATA.entries.length)
})

test('findGames resolves official names, aliases, misspellings and series names', () => {
  assert.deepEqual(findGames('负鼠大作战').matches.map((e) => e.id), ['pizza-possum'])
  assert.deepEqual(findGames('负鼠闹翻天').matches.map((e) => e.id), ['pizza-possum'])
  assert.deepEqual(findGames('多汁领域').matches.map((e) => e.id), ['juicy-realm'])
  assert.deepEqual(findGames('恶果之地').matches.map((e) => e.id), ['juicy-realm'])
  assert.deepEqual(findGames('我的世界，地下城').matches.map((e) => e.id), ['minecraft-dungeons'])
  assert.deepEqual(findGames('毛线小精灵2').matches.map((e) => e.id), ['unravel-two'])
  assert.equal(findGames('三位一体').matches.length, 6)
  assert.deepEqual(findGames('三位一体2').matches.map((e) => e.id), ['trine-2'])
  const typo = findGames('土豆兄第')
  assert.equal(typo.matches.length, 0)
  assert.deepEqual(typo.suggestions.map((e) => e.id), ['brotato'])
  assert.deepEqual(findGames('完全不存在的东西').suggestions, [])
  assert.equal(findGames('麻布仔大冒险', { category: 'roguelike' }).matches.length, 0)
})

test('getGame and listGames filter by id, appid and category', () => {
  assert.equal(getGame('1599660').canonicalName, '麻布仔大冒险')
  assert.equal(getGame('SACKBOY-A-BIG-ADVENTURE').englishName, 'Sackboy: A Big Adventure')
  assert.equal(getGame('nope'), null)
  assert.equal(listGames().entries.length, 16)
  assert.deepEqual(listGames({ category: 'roguelike' }).entries.map((e) => e.canonicalName), ['土豆兄弟', '恶果之地'])
  assert.equal(GAME_INDEX.priceNote.includes('2026-12-23'), true)
})

test('shopping_game_index tool is registered and formats lookup, list, correction and miss results', async () => {
  const tools = new Map()
  apply({ tools: { register(def) { tools.set(def.name, def) } }, inject() {} }, { cdpEndpoint: 'http://127.0.0.1:9222' })
  const tool = tools.get('shopping_game_index')
  assert.ok(tool, 'tool registered')
  const alias = await tool.execute({ query: '负鼠大作战' })
  assert.match(alias.text, /负鼠闹翻天（Pizza Possum）/)
  assert.match(alias.text, /AppID 1951230/)
  assert.match(alias.text, /参考价 ¥11\.6/)
  const list = await tool.execute({ category: 'roguelike' })
  assert.match(list.text, /【肉鸽】/)
  assert.match(list.text, /土豆兄弟（Brotato）/)
  assert.match(list.text, /恶果之地（Juicy Realm）/)
  assert.doesNotMatch(list.text, /麻布仔大冒险/)
  const all = await tool.execute({})
  assert.match(all.text, /【双人解密】/)
  assert.match(all.text, /【开放世界打怪】/)
  assert.match(all.text, /更新 2026-12-23/)
  const corrected = await tool.execute({ query: '土豆兄第' })
  assert.match(corrected.text, /没有精确匹配「土豆兄第」/)
  assert.match(corrected.text, /土豆兄弟（Brotato）/)
  const missing = await tool.execute({ query: '完全不存在的东西' })
  assert.match(missing.text, /没有找到「完全不存在的东西」/)
  const id = await tool.execute({ query: '2445690' })
  assert.match(id.text, /失落城堡 2（Lost Castle 2）/)
  const trine = await tool.execute({ query: '三位一体' })
  assert.equal((trine.text.match(/AppID /g) ?? []).length, 6)
})

test('renamed plugin exposes shopping_search and no old shopping_compare tool', () => {
  const tools = new Map()
  apply({ tools: { register(def) { tools.set(def.name, def) } }, inject() {} }, { cdpEndpoint: 'http://127.0.0.1:9222' })
  assert.deepEqual([...tools.keys()].sort(), ['shopping_channels', 'shopping_cua', 'shopping_game_index', 'shopping_login', 'shopping_research', 'shopping_search', 'shopping_video'])
  assert.equal(tools.has('shopping_compare'), false)
})
