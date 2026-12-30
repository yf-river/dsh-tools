import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createLiveView, chooseLiveTarget, scoreLiveTarget, hostOf } from '../lib/live-view.mjs'
import { isLoginTabUrl } from '../lib/mac-browser.mjs'
import { apply } from '../index.js'

const JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64')
const targets = [
  { id: 'tab1', type: 'page', url: 'https://www.taobao.com/search?q=keyboard', title: '机械键盘_淘宝搜索', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab1' },
  { id: 'tab2', type: 'page', url: 'https://www.smzdm.com/', title: '什么值得买', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab2' },
  { id: 'tab3', type: 'page', url: 'about:blank', title: '', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab3' },
  { id: 'tab4', type: 'page', url: 'devtools://devtools/bundled/inspector.html', title: 'DevTools', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab4' },
  { id: 'login', type: 'page', url: 'https://www.xiaohongshu.com/explore', title: '小红书', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/login' },
  { id: 'worker1', type: 'service_worker', url: 'https://example.com/sw.js', title: '', webSocketDebuggerUrl: 'ws://x' },
]

test('scoreLiveTarget excludes devtools, blank and non-page targets', () => {
  assert.equal(scoreLiveTarget(targets.find((t) => t.id === 'tab4')), Number.NEGATIVE_INFINITY)
  assert.equal(scoreLiveTarget(targets.find((t) => t.id === 'worker1')), Number.NEGATIVE_INFINITY)
  assert.ok(scoreLiveTarget(targets.find((t) => t.id === 'tab1')) > scoreLiveTarget(targets.find((t) => t.id === 'tab3')))
})

test('chooseLiveTarget prefers real pages and honors preferredTargetId', () => {
  assert.equal(chooseLiveTarget(targets).id, 'tab1')
  assert.equal(chooseLiveTarget(targets, 'login').id, 'login')
  assert.equal(chooseLiveTarget(targets, 'missing').id, 'tab1')
  assert.equal(chooseLiveTarget([]), null)
})

test('chooseLiveTarget skips login tabs for normal tasks and allows them for login tasks', () => {
  const onlyLogin = [targets.find((t) => t.id === 'login')]
  assert.equal(chooseLiveTarget(onlyLogin), null)
  assert.equal(chooseLiveTarget(onlyLogin, null, { allowLoginTabs: true }).id, 'login')
})

test('holdLogin survives task end and lists/platform frame captures by recorded target', async () => {
  const seen = []
  const view = createLiveView({ cdpEndpoint: 'http://127.0.0.1:9222', fetchJson: async () => targets, frameReader: async (cdp, targetId) => { seen.push(targetId); return { data: JPEG_BASE64, targetId } } })
  const token = view.begin({ tool: 'login', query: 'xiaohongshu' })
  view.holdLogin('xiaohongshu', 'login', { label: '小红书', title: '小红书 - 你的生活兴趣社区' })
  view.end(token)
  assert.equal(view.isRunning(), false)
  const tabs = view.listLoginTabs()
  assert.equal(tabs.length, 1)
  assert.equal(tabs[0].platform, 'xiaohongshu')
  assert.equal(tabs[0].label, '小红书')
  assert.equal('targetId' in tabs[0], false)
  const frame = await view.capturePlatform('xiaohongshu')
  assert.equal(frame.ok, true)
  assert.equal(frame.platform, 'xiaohongshu')
  assert.equal(frame.page.host, 'www.xiaohongshu.com')
  assert.equal(frame.imageBase64, JPEG_BASE64)
  assert.deepEqual(seen, ['login'])
})

test('login holds are isolated per platform, replaced on relogin and pruned after TTL', async () => {
  let clock = 1000
  const view = createLiveView({ cdpEndpoint: 'http://127.0.0.1:9222', holdMs: 500, now: () => clock, fetchJson: async () => targets })
  view.holdLogin('pinduoduo', 'login', { label: '拼多多' })
  view.holdLogin('zhihu', 'tab2', { label: '知乎' })
  assert.deepEqual(view.listLoginTabs().map((x) => x.platform), ['pinduoduo', 'zhihu'])
  view.holdLogin('pinduoduo', 'tab1', { label: '拼多多' })
  assert.equal(view.listLoginTabs().length, 2)
  const other = view.begin({ tool: 'compare', query: '键盘' })
  view.end(other)
  assert.equal(view.listLoginTabs().length, 2)
  clock = 1501
  assert.deepEqual(view.listLoginTabs(), [])
  assert.deepEqual(await view.capturePlatform('pinduoduo'), { ok: false, error: 'NO_LOGIN_TAB' })
})

test('capturePlatform removes hold when its tab is gone, returns unavailable on read failure, releaseLogin removes it', async () => {
  const view = createLiveView({ cdpEndpoint: 'http://127.0.0.1:9222', fetchJson: async () => targets, frameReader: async () => { throw new Error('closed') } })
  view.holdLogin('pinduoduo', 'missing-tab', { label: '拼多多' })
  assert.deepEqual(await view.capturePlatform('pinduoduo'), { ok: false, error: 'LOGIN_TAB_GONE' })
  assert.deepEqual(view.listLoginTabs(), [])
  view.holdLogin('zhihu', 'tab2', { label: '知乎' })
  assert.deepEqual(await view.capturePlatform('zhihu'), { ok: false, error: '预览暂不可用' })
  assert.equal(view.releaseLogin('zhihu'), true)
  assert.equal(view.releaseLogin('zhihu'), false)
  assert.deepEqual(view.listLoginTabs(), [])
})

test('hostOf extracts hostname from URL safely', () => {
  assert.equal(hostOf('https://www.taobao.com/search?q=1'), 'www.taobao.com')
  assert.equal(hostOf('not a url'), '')
  assert.equal(hostOf(''), '')
})

test('isLoginTabUrl matches six supported login pages and rejects normal pages', () => {
  for (const url of ['https://login.taobao.com/member/login.jhtml', 'https://www.goofish.com/login', 'https://mobile.yangkeduo.com/login.html', 'https://passport.bilibili.com/login', 'https://www.zhihu.com/signin', 'https://www.xiaohongshu.com/explore']) {
    assert.equal(isLoginTabUrl(url), true, url)
  }
  for (const url of ['https://www.taobao.com/search?q=hello', 'https://www.goofish.com/item?id=1', 'about:blank', '', undefined]) {
    assert.equal(isLoginTabUrl(url), false, String(url))
  }
})

test('capture is idle before begin and after end', async () => {
  const view = createLiveView({ cdpEndpoint: 'http://127.0.0.1:9222', fetchJson: async () => targets })
  assert.deepEqual(await view.capture(), { ok: true, running: false })
  const token = view.begin({ tool: 'compare', query: '键盘' })
  const frame = await view.capture()
  assert.equal(frame.running, true)
  assert.equal(view.end(token), true)
  assert.deepEqual(await view.capture(), { ok: true, running: false })
})

test('stale end token does not close a newer task', () => {
  const view = createLiveView({ cdpEndpoint: 'http://127.0.0.1:9222', fetchJson: async () => targets })
  const first = view.begin({ tool: 'compare', query: 'a' })
  const second = view.begin({ tool: 'research', query: 'b' })
  assert.equal(view.end(first), false)
  assert.equal(view.isRunning(), true)
  assert.equal(view.end(second), true)
  assert.equal(view.isRunning(), false)
})

test('capture returns jpeg frame with page info from chosen target', async () => {
  let seen = null
  const view = createLiveView({
    cdpEndpoint: 'http://127.0.0.1:9222',
    fetchJson: async () => targets,
    frameReader: async (cdp, targetId) => { seen = { cdp, targetId }; return { data: JPEG_BASE64, targetId } },
  })
  const token = view.begin({ tool: 'compare', query: '机械键盘' })
  const frame = await view.capture()
  assert.equal(token, 1)
  assert.equal(seen.targetId, 'tab1')
  assert.equal(frame.ok, true)
  assert.equal(frame.running, true)
  assert.equal(frame.tool, 'compare')
  assert.equal(frame.query, '机械键盘')
  assert.equal(frame.mimeType, 'image/jpeg')
  assert.equal(frame.page.host, 'www.taobao.com')
  assert.equal(frame.imageBase64, JPEG_BASE64)
  assert.equal(Buffer.from(frame.imageBase64, 'base64')[0], 0xff)
  assert.equal(typeof frame.capturedAt, 'number')
})

test('preferred login target is shown and a failing reader returns ok:false without throwing', async () => {
  const seenTargets = []
  const view = createLiveView({
    cdpEndpoint: 'http://127.0.0.1:9222',
    fetchJson: async () => targets,
    frameReader: async (cdp, targetId) => {
      seenTargets.push(targetId)
      if (seenTargets.length === 1) return { data: JPEG_BASE64, targetId }
      throw new Error('socket closed')
    },
  })
  view.begin({ tool: 'login', query: 'xiaohongshu' })
  view.setTarget('login')
  const first = await view.capture()
  assert.equal(first.ok, true)
  assert.equal(first.page.host, 'www.xiaohongshu.com')
  assert.equal(seenTargets[0], 'login')
  const second = await view.capture()
  assert.equal(second.ok, false)
  assert.equal(second.running, true)
  assert.equal(second.error, '预览暂不可用')
})

test('capture reports opening state when no page target exists and unavailable on reader error', async () => {
  const empty = createLiveView({ cdpEndpoint: 'http://127.0.0.1:9222', fetchJson: async () => [] })
  empty.begin({ tool: 'compare', query: 'x' })
  const opening = await empty.capture()
  assert.equal(opening.ok, false)
  assert.equal(opening.running, true)
  assert.equal(opening.error, '正在打开页面…')
  const broken = createLiveView({ cdpEndpoint: 'http://127.0.0.1:9222', fetchJson: async () => { throw new Error('boom') } })
  broken.begin({ tool: 'compare', query: 'x' })
  const failed = await broken.capture()
  assert.equal(failed.ok, false)
  assert.equal(failed.running, true)
  assert.equal(failed.error, '预览暂不可用')
})

function makeCtx() {
  const tools = new Map()
  let route = null
  const ctx = {
    tools: { register(def) { tools.set(def.name, def) } },
    inject(names, cb) {
      if (!names.includes('webServer')) return
      cb({ webServer: { register(spec) { route = spec; return () => { route = null } } }, effect(fn) {} })
    },
    get(name) { return undefined },
  }
  return { ctx, tools, getRoute: () => route }
}

function callRoute(route, { method = 'GET', url = '/plugin/dsh-shopping-search/live/frame', peer, body } = {}) {
  return new Promise((resolve) => {
    const chunks = []
    const response = {
      writeHead(status, headers) { this.status = status; this.headers = headers },
      end(payload) { chunks.push(String(payload ?? '')); resolve({ status: this.status, headers: this.headers, body: chunks.join(''), json: () => JSON.parse(chunks.join('')) }) },
    }
    const request = { method, url, async *[Symbol.asyncIterator]() { if (body !== undefined) yield typeof body === 'string' ? body : JSON.stringify(body) } }
    route.handler(request, response, peer)
  })
}

test('route returns 200 idle frame, enforces method, path, owner and no-store cache header', async () => {
  const { ctx, getRoute } = makeCtx()
  apply(ctx, { cdpEndpoint: 'http://127.0.0.1:9222' })
  const route = getRoute()
  assert.equal(route.kind, 'prefix')
  assert.equal(route.path, '/plugin/dsh-shopping-search')
  const ok = await callRoute(route)
  assert.equal(ok.status, 200)
  assert.equal(ok.headers['Cache-Control'], 'no-store')
  assert.match(ok.headers['Content-Type'], /application\/json; charset=utf-8/)
  assert.deepEqual(ok.json(), { ok: true, running: false })
  assert.equal((await callRoute(route, { method: 'POST' })).status, 405)
  assert.equal((await callRoute(route, { url: '/plugin/dsh-shopping-search/unknown' })).status, 404)
  assert.equal((await callRoute(route, { peer: { principal: { kind: 'guest' } } })).status, 403)
  assert.equal((await callRoute(route, { peer: { principal: { kind: 'owner' } } })).status, 200)
})

test('shopping_search failure still ends live preview and hides chrome', async () => {
  const { ctx, tools, getRoute } = makeCtx()
  const seen = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const href = String(url)
    seen.push(href)
    if (href.endsWith('/json/version')) return { ok: false, status: 503 }
    return { ok: true, status: 200, json: async () => [] }
  }
  try {
    apply(ctx, { cdpEndpoint: 'http://127.0.0.1:9222' })
    const result = await tools.get('shopping_search').execute({ query: '鼠标', platforms: ['taobao'] }, {})
    assert.match(result.text, /CDP 不可达/)
    const frame = await callRoute(getRoute()).then((r) => r.json())
    assert.deepEqual(frame, { ok: true, running: false })
  } finally { globalThis.fetch = originalFetch }
})

test('shopping_login runs inside live state and ends even when login page fails', async () => {
  const { ctx, tools, getRoute } = makeCtx()
  const originalFetch = globalThis.fetch
  let listCalls = 0
  globalThis.fetch = async (url, init) => {
    const href = String(url)
    if (href.endsWith('/json/list')) { listCalls += 1; return { ok: true, status: 200, json: async () => [] } }
    if (href.endsWith('/json/version')) return { ok: false, status: 503 }
    return { ok: false, status: 503 }
  }
  try {
    apply(ctx, { cdpEndpoint: 'http://127.0.0.1:9222' })
    const result = await tools.get('shopping_login').execute({ platform: 'taobao' })
    assert.match(result.text, /打开登录页失败/)
    const frame = await callRoute(getRoute()).then((r) => r.json())
    assert.deepEqual(frame, { ok: true, running: false })
  } finally { globalThis.fetch = originalFetch }
})

test('status route reports running flag and login tabs without touching CDP', async () => {
  const { ctx, getRoute } = makeCtx()
  const originalFetch = globalThis.fetch
  let fetchCalls = 0
  globalThis.fetch = async () => { fetchCalls += 1; return { ok: false, status: 503 } }
  try {
    apply(ctx, { cdpEndpoint: 'http://127.0.0.1:9222' })
    const route = getRoute()
    const idle = await callRoute(route, { url: '/plugin/dsh-shopping-search/live/status' })
    assert.equal(idle.status, 200)
    assert.equal(idle.headers['Cache-Control'], 'no-store')
    assert.deepEqual(idle.json(), { ok: true, running: false, loginTabs: [] })
    assert.equal(fetchCalls, 0)
    assert.equal((await callRoute(route, { method: 'POST', url: '/plugin/dsh-shopping-search/live/status' })).status, 405)
    assert.equal((await callRoute(route, { url: '/plugin/dsh-shopping-search/live/status', peer: { principal: { kind: 'guest' } } })).status, 403)
  } finally { globalThis.fetch = originalFetch }
})

test('platform frame returns 404 when no login hold exists; release validates method, json, platform and updates status', async () => {
  const { ctx, tools, getRoute } = makeCtx()
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: false, status: 503 })
  try {
    apply(ctx, { cdpEndpoint: 'http://127.0.0.1:9222' })
    const route = getRoute()
    const missing = await callRoute(route, { url: '/plugin/dsh-shopping-search/live/frame?platform=pinduoduo' })
    assert.equal(missing.status, 404)
    assert.deepEqual(missing.json(), { ok: false, error: 'NO_LOGIN_TAB' })
    const releaseUrl = '/plugin/dsh-shopping-search/live/login/release'
    assert.equal((await callRoute(route, { method: 'GET', url: releaseUrl })).status, 405)
    assert.equal((await callRoute(route, { method: 'POST', url: releaseUrl, body: '{bad' })).status, 400)
    assert.equal((await callRoute(route, { method: 'POST', url: releaseUrl, body: {} })).status, 400)
    assert.equal((await callRoute(route, { method: 'POST', url: releaseUrl, body: { platform: 'pinduoduo' } })).status, 404)
    assert.equal((await callRoute(route, { method: 'POST', url: releaseUrl, body: { platform: 'pinduoduo' }, peer: { principal: { kind: 'guest' } } })).status, 403)
    assert.equal((await callRoute(route, { method: 'POST', url: releaseUrl, body: { platform: 'x'.repeat(2000) } })).status, 413)
  } finally { globalThis.fetch = originalFetch }
})

test('shopping_login failure leaves no login hold and ends running task', async () => {
  const { ctx, tools, getRoute } = makeCtx()
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: false, status: 503 })
  try {
    apply(ctx, { cdpEndpoint: 'http://127.0.0.1:9222' })
    const result = await tools.get('shopping_login').execute({ platform: 'taobao' })
    assert.match(result.text, /打开登录页失败/)
    const status = await callRoute(getRoute(), { url: '/plugin/dsh-shopping-search/live/status' }).then((r) => r.json())
    assert.deepEqual(status, { ok: true, running: false, loginTabs: [] })
  } finally { globalThis.fetch = originalFetch }
})
