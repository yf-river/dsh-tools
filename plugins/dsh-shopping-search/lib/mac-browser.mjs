/** Browser/CDP helpers for the dedicated Mac Chrome profile reached through the SSH reverse tunnel. */

const LOGIN_TAB_PATTERNS = {
  taobao: /^https?:\/\/login\.taobao\.com\//i,
  xianyu: /^https?:\/\/(www\.)?goofish\.com\/login/i,
  pinduoduo: /^https?:\/\/mobile\.yangkeduo\.com\/login\.html/i,
  bilibili: /^https?:\/\/passport\.bilibili\.com\/login/i,
  zhihu: /^https?:\/\/www\.zhihu\.com\/signin/i,
  xiaohongshu: /^https?:\/\/www\.xiaohongshu\.com\/explore/i,
}

/** Platform id when a tab URL is a supported site login page, otherwise null. */
export function loginTabPlatform(url) {
  const value = String(url ?? '')
  for (const [platform, pattern] of Object.entries(LOGIN_TAB_PATTERNS)) {
    if (pattern.test(value)) return platform
  }
  return null
}

/** Whether a tab URL belongs to one of the supported site login pages. */
export function isLoginTabUrl(url) {
  return loginTabPlatform(url) !== null
}

/** Choose the tab OpenCLI operates in: tracked worker first, otherwise any non-login page. */
export function pickWorkerTarget(targets, trackedId = null) {
  const pages = Array.isArray(targets) ? targets.filter((target) => target && target.type === 'page' && target.webSocketDebuggerUrl) : []
  if (trackedId) {
    const tracked = pages.find((target) => target.id === trackedId)
    if (tracked) return tracked
  }
  return pages.find((target) => loginTabPlatform(target.url) === null) ?? null
}

/** Create a background tab through the browser-level CDP endpoint; never activates the window or steals focus. */
export async function createBackgroundTab(cdpEndpoint, url = 'about:blank') {
  const base = cdpEndpoint.replace(/\/$/, '')
  const versionResponse = await fetch(`${base}/json/version`, { signal: AbortSignal.timeout(3000) })
  if (!versionResponse.ok) throw new Error(`CDP version failed: HTTP ${versionResponse.status}`)
  const version = await versionResponse.json()
  if (!version?.webSocketDebuggerUrl) throw new Error('CDP version returned no browser webSocketDebuggerUrl')
  const { socket, send } = await openCdpSocket(version.webSocketDebuggerUrl, 4000)
  try {
    const created = await send('Target.createTarget', { url, background: true }, 4000)
    if (created.error || !created.result?.targetId) throw new Error(`CDP Target.createTarget failed: ${created.error?.message ?? 'no targetId'}`)
    const id = created.result.targetId
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const pages = await listPageTargets(base)
      const target = pages.find((page) => page.id === id)
      if (target?.webSocketDebuggerUrl) return { id, webSocketDebuggerUrl: target.webSocketDebuggerUrl }
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    throw new Error('Background tab did not appear in CDP targets')
  } finally { socket.close() }
}

/** Return the dedicated OpenCLI worker tab, reusing a non-login page or creating a background tab. */
export async function ensureWorkerTab(cdpEndpoint, state = {}) {
  const base = cdpEndpoint.replace(/\/$/, '')
  const pages = await listPageTargets(base)
  const existing = pickWorkerTarget(pages, state.id)
  if (existing) { state.id = existing.id; return { id: existing.id, webSocketDebuggerUrl: existing.webSocketDebuggerUrl } }
  const target = await createBackgroundTab(base, 'about:blank')
  state.id = target.id
  return target
}

/** Return the Chrome version and devtools URL from the CDP endpoint, or an error status. */
export async function cdpStatus(cdpEndpoint, timeoutMs = 4000) {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(`${cdpEndpoint.replace(/\/$/, '')}/json/version`, { signal: controller.signal })
      if (!response.ok) return { status: 'unreachable', message: `CDP HTTP ${response.status}` }
      const info = await response.json()
      return { status: 'ok', browser: info.Browser ?? 'unknown', webSocketDebuggerUrl: info.webSocketDebuggerUrl ?? '' }
    } finally { clearTimeout(timer) }
  } catch (error) {
    return { status: 'unreachable', message: String(error?.message ?? error).slice(0, 200) }
  }
}

/** Open a short-lived CDP WebSocket session on a target URL. */
async function openCdpSocket(webSocketUrl, timeoutMs = 3000) {
  const socket = new WebSocket(webSocketUrl)
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP WebSocket open timed out')), timeoutMs)
    socket.addEventListener('open', () => { clearTimeout(timer); resolve() }, { once: true })
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP WebSocket connection failed')) }, { once: true })
  })
  let nextId = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id) }
  })
  const send = (method, params = {}, waitMs = 4000) => new Promise((resolve, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP ${method} timed out`)) }, waitMs)
    pending.set(id, (message) => { clearTimeout(timer); resolve(message) })
    socket.send(JSON.stringify({ id, method, params }))
  })
  return { socket, send }
}

/** List page targets from the CDP HTTP endpoint. */
export async function listPageTargets(cdpEndpoint) {
  try {
    const response = await fetch(`${cdpEndpoint.replace(/\/$/, '')}/json/list`, { signal: AbortSignal.timeout(3000) })
    if (!response.ok) return []
    const targets = await response.json()
    return targets.filter((target) => target.type === 'page' && target.webSocketDebuggerUrl)
  } catch (error) {
    if (error?.name !== 'TimeoutError' && error?.name !== 'TypeError') throw error
    return []
  }
}

/** Replace an earlier tab of the same login platform; other platforms' login tabs stay open for scanning. */
async function closeStaleLoginTabs(cdpEndpoint, newUrl, keepTargetId) {
  const platform = loginTabPlatform(newUrl)
  if (!platform) return
  const pages = await listPageTargets(cdpEndpoint)
  const stale = pages.filter((page) => page.id !== keepTargetId && loginTabPlatform(page.url) === platform)
  for (const page of stale) {
    try { await fetch(`${cdpEndpoint.replace(/\/$/, '')}/json/close/${page.id}`, { method: 'PUT', signal: AbortSignal.timeout(2000) }) }
    catch (error) { if (error?.name !== 'TimeoutError' && error?.name !== 'TypeError') throw error }
  }
}

/** Open a new Mac Chrome tab at `url`, wait for it to render and capture a PNG screenshot. */
export async function openLoginPage(cdpEndpoint, url, { settleMs = 7000, clickText = '', onTargetReady } = {}) {
  const base = cdpEndpoint.replace(/\/$/, '')
  const target = await createBackgroundTab(base, 'about:blank')
  if (!target.webSocketDebuggerUrl) throw new Error('CDP new tab returned no webSocketDebuggerUrl')
  if (typeof onTargetReady === 'function') onTargetReady(target.id)
  await closeStaleLoginTabs(base, url, target.id)
  const { socket, send } = await openCdpSocket(target.webSocketDebuggerUrl, 5000)
  try {
    await send('Page.enable')
    await send('Page.navigate', { url })
    await new Promise((resolve) => setTimeout(resolve, settleMs))
    if (clickText) {
      const clickExpr = `(() => { const target = ${JSON.stringify(clickText)}; const node = [...document.querySelectorAll('button,a,div,span')].find((el) => el.children.length === 0 && (el.textContent || '').trim() === target); if (!node) return 'not-found'; node.click(); return 'clicked'; })()`
      const clicked = await send('Runtime.evaluate', { expression: clickExpr, returnByValue: true })
      if (clicked.result?.result?.value === 'clicked') await new Promise((resolve) => setTimeout(resolve, 2500))
    }
    const info = await send('Runtime.evaluate', { expression: 'JSON.stringify({title:document.title,url:location.href})', returnByValue: true })
    const shot = await send('Page.captureScreenshot', { format: 'png' }, 8000)
    if (!shot.result?.data) throw new Error('CDP screenshot returned no data')
    let meta = {}
    try { meta = JSON.parse(info.result?.result?.value ?? '{}') } catch (error) { if (!(error instanceof SyntaxError)) throw error }
    return { png: Buffer.from(shot.result.data, 'base64'), title: meta.title ?? '', url: meta.url ?? url, targetId: target.id }
  } finally { socket.close() }
}