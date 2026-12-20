/**
 * 独立标签页路由：/dsh-design-studio/app?session=…
 *   node test/test-standalone.mjs
 *
 * 不起 DSH：假 ctx 注册路由，直接调 handler 看状态码、响应头和 HTML。
 * 关注点：准入沿用主人规则、只认 GET/HEAD、缺 session 有明确提示、模块图缺失有明确提示、
 * boot 数据安全嵌入（不能把 </script> 带进页面）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsp-standalone-home-'))
process.env.HOME = home
process.env.USERPROFILE = home

const routes = new Map()
const disposers = []
let graph = {
  rev: 'rev-1',
  release: { version: '0.0.0-test' },
  entries: [
    { id: '@deepseek-ai/dsh-client-ui-react', url: 'plugins/??@deepseek-ai/dsh-client-ui-react/client.js&rev=r1', rev: 'r1', immediately: true },
    { id: 'dsh-design-studio', url: 'plugins/??dsh-design-studio/client.js&rev=r2', rev: 'r2', inject: ['@deepseek-ai/dsh-client-ui-locale'] },
  ],
  batches: [],
}
const ctx = {
  logger: { warn() {} },
  effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return () => {} },
  get(k) {
    if (k === 'clientModules') return { graph: () => graph }
    if (k === 'sessionController') return sessionController
    if (k === 'sessionQuery') return sessionQueryMock
    if (k === 'workspaceRegistry') return registryMock
    return null
  },
  on() {},
  webServer: {
    getOrigin: () => 'http://127.0.0.1:8081',
    register: (r) => { routes.set(r.path, r.handler); return () => {} },
  },
}
let prompts = []
let sessionQueryMock = null
let registryMock = null
const sessionController = {
  prompt(request, signal) {
    if (!signal || typeof signal.throwIfAborted !== 'function') throw new Error('prompt requires a signal')
    prompts.push(request)
    return Promise.resolve({ accepted: true })
  },
}

const { apply } = await import('../lib/index.js')
apply(ctx)
const handler = routes.get('/dsh-design-studio/app')
if (!handler) {
  console.log('✗ 插件没有注册 /dsh-design-studio/app 路由')
  process.exit(1)
}

function call({ method = 'GET', url = '/dsh-design-studio/app?session=session-1', headers = {}, peer } = {}) {
  return new Promise((resolve) => {
    const res = {
      headersSent: false,
      writeHead(code, h) { this.status = code; this.headers = h || {}; this.headersSent = true },
      setHeader() {}, getHeader() {},
      end(b) { resolve({ status: this.status, headers: this.headers, body: b ? String(b) : '' }) },
    }
    const req = { url, method, headers: { 'accept-language': 'zh-CN', ...headers }, socket: { remoteAddress: '127.0.0.1' } }
    Promise.resolve(handler(req, res, peer)).catch((e) => resolve({ status: 0, headers: {}, body: '', error: e.message }))
  })
}
const owner = { id: 'peer-1', principal: { kind: 'owner' } }
const app = await call({ peer: owner })

check('主人 GET 带 session：200 HTML', app.status === 200 && app.headers['Content-Type'] === 'text/html; charset=utf-8', `${app.status} ${app.headers['Content-Type']}`)
check('HTML 禁止缓存和嗅探', app.headers['Cache-Control'] === 'no-store' && app.headers['X-Content-Type-Options'] === 'nosniff')
check('页面标题与加载提示存在', app.body.includes('<title>设计工作台</title>') && app.body.includes('正在打开设计台'))
check('页面挂在 #root 上', app.body.includes('<div id="root">'))
check('boot 字段带 session、lang 和当前模块图 rev', app.body.includes('"session":"session-1"') && app.body.includes('"lang":"zh"') && app.body.includes('"rev"') && app.body.includes('"rev":"r2"'))
check('boot 数据不把 </script> 带进页面', !/application\/json">[^<]*<\/script>/.test(app.body.replace(/<\/script><script>[\s\S]*$/, '')) && app.body.split('</script>').length > 2)
check('加载器只拉设计台和 React 的模块', app.body.includes("ensureModule('dsh-design-studio')") && app.body.includes("ensureModule('@deepseek-ai/dsh-client-ui-react')"))
check('主题脚本按系统深浅色切换', app.body.includes("prefers-color-scheme: dark") && app.body.includes('data-ds-dark-theme'))

const head = await call({ method: 'HEAD', peer: owner })
check('HEAD 返回同样的 200 且没有正文', head.status === 200 && head.body === '' && head.headers['Content-Type'] === 'text/html; charset=utf-8')

const post = await call({ method: 'POST', peer: owner })
check('POST 返回 405 并带 Allow', post.status === 405 && post.headers.Allow === 'GET, HEAD', `${post.status} ${post.headers.Allow}`)

const noSession = await call({ url: '/dsh-design-studio/app', peer: owner })
check('缺 session：明确的提示而不是白屏', noSession.status === 400 && noSession.body.includes('缺少会话参数') && noSession.body.includes('?session='))

const guest = await call({ peer: { id: 'peer-g', principal: { kind: 'guest' } } })
check('非主人：403', guest.status === 403, String(guest.status))

const noPeer = await call({ url: '/dsh-design-studio/app?session=session-1', headers: { host: '192.168.168.226:3080' } })
check('局域网来源没有 Peer：仍然 403', noPeer.status === 403, String(noPeer.status))

const en = await call({ headers: { 'accept-language': 'en-US,en;q=0.9' }, peer: owner })
check('英文浏览器得到英文页面', en.status === 200 && en.body.includes('<html lang="en">') && en.body.includes('<title>Design Studio</title>') && en.body.includes('"lang":"en"'))

const saved = graph
graph = null
const noGraph = await call({ peer: owner })
check('拿不到模块图：明确的错误页', noGraph.status === 503 && noGraph.body.includes('当前 DSH 版本不支持独立页面'), String(noGraph.status))
graph = { ...saved, entries: saved.entries.filter((row) => row.id !== 'dsh-design-studio') }
const noEntry = await call({ peer: owner })
check('模块图里没有设计台：明确的错误页', noEntry.status === 503 && noEntry.body.includes('设计台客户端还没准备好'), String(noEntry.status))
graph = saved

for (const d of disposers) { try { d() } catch { /* 收尾 */ } }

// ── 独立页「加入对话」：POST /dsh-design-studio/api/ask ────────────────────
const askHandler = routes.get('/dsh-design-studio/api/ask')
if (!askHandler) {
  check('插件注册了独立页的发送消息路由', false)
} else {
  const askCall = (body, { method = 'POST', peer, headers = {} } = {}) => new Promise((resolve) => {
    const raw = body === undefined ? '' : JSON.stringify(body)
    const req = {
      url: '/dsh-design-studio/api/ask', method,
      headers: { 'accept-language': 'zh-CN', host: '127.0.0.1:8081', 'content-type': 'application/json', ...headers },
      socket: { remoteAddress: '127.0.0.1' },
      on(event, fn) {
        if (event === 'data') fn(Buffer.from(raw))
        if (event === 'end') fn()
      },
    }
    const res = {
      headersSent: false,
      writeHead(code, h) { this.status = code; this.headers = h || {}; this.headersSent = true },
      setHeader() {}, getHeader() {},
      end(b) { resolve({ status: this.status, headers: this.headers, body: b ? String(b) : '' }) },
    }
    Promise.resolve(askHandler(req, res, peer)).catch((e) => resolve({ status: 0, headers: {}, body: '', error: e.message }))
  })

  prompts = []
  const ok = await askCall({ session: 'session-1', text: '把标题改大一点', requestId: 'req-1' }, { peer: owner })
  check('主人 POST 文字：200 并交给 sessionController.prompt', ok.status === 200 && ok.body.includes('"ok":true') && prompts.length === 1, `${ok.status} ${ok.body.slice(0, 120)}`)
  check('发送内容：queue 模式、带 requestId 的文本段', prompts[0]?.sessionId === 'session-1' && prompts[0]?.mode === 'queue' && prompts[0]?.requestId === 'req-1' && prompts[0]?.content?.[0]?.type === 'text' && prompts[0]?.content?.[0]?.text === '把标题改大一点')

  const blank = await askCall({ session: 'session-1', text: '   ' }, { peer: owner })
  check('空白消息：400 不发给会话', blank.status === 400 && prompts.length === 1, `${blank.status}`)
  const noSid = await askCall({ text: 'hi' }, { peer: owner })
  check('缺 session：400', noSid.status === 400, `${noSid.status}`)
  const getAsk = await askCall({ session: 'session-1', text: 'hi' }, { method: 'GET', peer: owner })
  check('GET 发送：405', getAsk.status === 405, `${getAsk.status}`)
  const guestAsk = await askCall({ session: 'session-1', text: 'hi' }, { peer: { id: 'peer-g', principal: { kind: 'guest' } } })
  check('非主人发送：403', guestAsk.status === 403 && prompts.length === 1, `${guestAsk.status}`)
  const noPeerAsk = await askCall({ session: 'session-1', text: 'hi' }, { headers: { host: '192.168.168.226:3080' } })
  check('局域网来源没有 Peer 发送：403', noPeerAsk.status === 403, `${noPeerAsk.status}`)

  // 旧页面仍带着已封卷会话 id 时，应自动转给存活的继任会话
  sessionQueryMock = { listSessions: async () => [
    { header: { id: 'session-1' }, live: false },
    { header: { id: 'session-live', parentSession: 'session-1' }, live: true },
  ] }
  registryMock = { archivedSessionIds: ['session-1'] }
  const mapped = await askCall({ session: 'session-1', text: '继续改标题' }, { peer: owner })
  check('已封卷会话的发送自动转到继任会话', mapped.status === 200 && prompts.length === 2 && prompts[1]?.sessionId === 'session-live', `${mapped.status} ${prompts[1]?.sessionId}`)
  sessionQueryMock = null
  registryMock = null


  // 独立页携带的 inputActions 会把文字送进这个接口
  const page = await call({ peer: owner })
  check('独立页给 PreviewTab 传了 inputActions', page.body.includes('inputActions:makeInputActions()') && page.body.includes("fetch('/dsh-design-studio/api/ask'"))
}


// 封卷：独立页拿到旧会话 id 时，应使用仍存活的继任会话
{
  const { liveSessionOf } = await import('../lib/standalone.js')
  const rows = [
    { header: { id: 'old', origin: undefined }, live: false },
    { header: { id: 'new', parentSession: 'old', origin: undefined }, live: true },
    { header: { id: 'fork', parentSession: 'new', origin: undefined }, live: true },
  ]
  const fakeCtx = { get: (k) => k === 'sessionQuery' ? { listSessions: async () => rows } : k === 'workspaceRegistry' ? { archivedSessionIds: ['old'] } : null }
  check('已封卷会话：直接映射到存活的继任会话', await liveSessionOf(fakeCtx, 'old') === 'new')
  check('未封卷会话：保持原会话 id', await liveSessionOf(fakeCtx, 'new') === 'new')
  check('普通 fork 不被误跳转', await liveSessionOf(fakeCtx, 'fork') === 'fork')
}

fs.rmSync(home, { recursive: true, force: true })

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
