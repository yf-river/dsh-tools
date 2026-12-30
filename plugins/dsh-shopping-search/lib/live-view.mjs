/** Live read-only preview of the page the dedicated Mac Chrome is currently operating on. */

import { loginTabPlatform } from './mac-browser.mjs'

const DEVTOOLS_URL = /^devtools:\/\//i
const CHROME_UI_URL = /^chrome(?:-untrusted)?:\/\/[^/]*\.top-chrome(?:\/|$)/i

/** Score a CDP page target the same way OpenCLI does when it picks the page it operates. */
export function scoreLiveTarget(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return Number.NEGATIVE_INFINITY
  const url = String(target.url ?? '').toLowerCase()
  const title = String(target.title ?? '').toLowerCase()
  if (DEVTOOLS_URL.test(url) || CHROME_UI_URL.test(url)) return Number.NEGATIVE_INFINITY
  if (!url && !title) return Number.NEGATIVE_INFINITY
  let score = 80
  if (title) score += 25
  if (url && url !== 'about:blank' && !url.startsWith('chrome')) score += 10
  if (url === 'about:blank' || !url) score -= 50
  return score
}

/** Pick the page currently being operated; an explicit preferred target (login tab) wins. */
export function chooseLiveTarget(targets, preferredTargetId = null, { allowLoginTabs = false } = {}) {
  const candidates = (Array.isArray(targets) ? targets : [])
  if (preferredTargetId) {
    const preferred = candidates.find((target) => target.id === preferredTargetId && target.type === 'page' && target.webSocketDebuggerUrl)
    if (preferred) return preferred
  }
  let best = null
  let bestScore = Number.NEGATIVE_INFINITY
  for (const target of candidates) {
    if (!allowLoginTabs && loginTabPlatform(target.url) !== null) continue
    const score = scoreLiveTarget(target)
    if (score > bestScore) { best = target; bestScore = score }
  }
  return best
}

function rawFrame(cdpEndpoint, targetId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(cdpEndpoint.ws)
    const finish = (fn, value) => { try { socket.close() } catch (error) { if (error?.name !== 'InvalidStateError') reject(error) } fn(value) }
    const timer = setTimeout(() => finish(reject, new Error('live frame timed out')), timeoutMs)
    const fail = (error) => { clearTimeout(timer); finish(reject, error) }
    socket.addEventListener('error', () => fail(new Error('live preview socket error')), { once: true })
    socket.addEventListener('open', () => {
      let nextId = 0
      const pending = new Map()
      socket.addEventListener('message', (event) => {
        const message = JSON.parse(event.data)
        if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id) }
      })
      const send = (method, params = {}) => new Promise((res, rej) => {
        const id = ++nextId
        pending.set(id, (message) => message.error ? rej(new Error(message.error.message ?? method)) : res(message.result ?? {}))
        socket.send(JSON.stringify({ id, method, params }))
      })
      send('Page.enable').then(() => send('Page.captureScreenshot', { format: 'jpeg', quality: 55, fromSurface: true }))
        .then((result) => {
          if (!result?.data) throw new Error('empty frame')
          clearTimeout(timer)
          finish(resolve, { data: result.data, targetId })
        })
        .catch((error) => { clearTimeout(timer); finish(reject, error) })
    }, { once: true })
  })
}

/** Create the in-memory live preview state and capture function. */
export function createLiveView({ cdpEndpoint, timeoutMs = 4000, holdMs = 900000, frameReader = rawFrame, now = () => Date.now(), fetchJson = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(1500) }); return r.ok ? r.json() : null } } = {}) {
  const base = String(cdpEndpoint ?? '').replace(/\/$/, '')
  let current = { token: 0, running: false, tool: null, query: '', preferredTargetId: null, startedAt: null }
  const loginHolds = new Map()

  async function readTargets() {
    try {
      const data = await fetchJson(`${base}/json/list`)
      return Array.isArray(data) ? data : []
    } catch (error) {
      if (error?.name !== 'TimeoutError' && error?.name !== 'TypeError') throw error
      return []
    }
  }

  function pruneLogins() {
    const stamp = now()
    for (const [platform, hold] of loginHolds) {
      if (stamp >= hold.expiresAt) loginHolds.delete(platform)
    }
  }

  return {
    begin({ tool = null, query = '' } = {}) {
      const token = current.token + 1
      current = { token, running: true, tool, query: String(query ?? '').slice(0, 120), preferredTargetId: null, startedAt: now() }
      return token
    },
    setTarget(targetId) {
      if (current.running && targetId) current.preferredTargetId = String(targetId)
    },
    end(token) {
      if (token !== undefined && token !== current.token) return false
      current.running = false
      current.preferredTargetId = null
      return true
    },
    isRunning() { return current.running },
    /** Remember a login tab the user may still be scanning after the tool returns. */
    holdLogin(platform, targetId, { label = '', title = '' } = {}) {
      if (!platform || !targetId) return false
      const stamp = now()
      loginHolds.set(String(platform), { targetId: String(targetId), label: String(label || platform), title: String(title || '').slice(0, 120), openedAt: stamp, expiresAt: stamp + holdMs })
      return true
    },
    listLoginTabs() {
      pruneLogins()
      return [...loginHolds.entries()].map(([platform, hold]) => ({ platform, label: hold.label, title: hold.title, openedAt: hold.openedAt }))
    },
    releaseLogin(platform) {
      pruneLogins()
      return loginHolds.delete(String(platform ?? ''))
    },
    async capturePlatform(platform) {
      pruneLogins()
      const hold = loginHolds.get(String(platform ?? ''))
      if (!hold) return { ok: false, error: 'NO_LOGIN_TAB' }
      try {
        const targets = await readTargets()
        const target = targets.find((item) => item.id === hold.targetId && item.type === 'page' && item.webSocketDebuggerUrl)
        if (!target) { loginHolds.delete(String(platform)); return { ok: false, error: 'LOGIN_TAB_GONE' } }
        const frame = await frameReader({ ws: target.webSocketDebuggerUrl }, target.id, timeoutMs)
        return {
          ok: true, platform: String(platform), label: hold.label,
          page: { title: String(target.title || hold.title || '').slice(0, 120), url: String(target.url ?? '').slice(0, 300), host: hostOf(target.url) },
          mimeType: 'image/jpeg', imageBase64: frame.data, capturedAt: now(),
        }
      } catch (error) {
        return { ok: false, error: '预览暂不可用' }
      }
    },
    async capture() {
      if (!current.running) return { ok: true, running: false }
      const snapshot = { ...current }
      try {
        const targets = await readTargets()
        const target = chooseLiveTarget(targets, snapshot.preferredTargetId, { allowLoginTabs: snapshot.tool === 'login' })
        if (!target) return { ok: false, running: current.running, tool: snapshot.tool, query: snapshot.query, error: '正在打开页面…' }
        const frame = await frameReader({ ws: target.webSocketDebuggerUrl }, target.id, timeoutMs)
        const page = { title: String(target.title ?? '').slice(0, 120), url: String(target.url ?? '').slice(0, 300), host: hostOf(target.url) }
        return { ok: true, running: current.running && snapshot.token === current.token, tool: snapshot.tool, query: snapshot.query, page, mimeType: 'image/jpeg', imageBase64: frame.data, capturedAt: now() }
      } catch (error) {
        return { ok: false, running: current.running, tool: snapshot.tool, query: snapshot.query, error: '预览暂不可用' }
      }
    },
  }
}

/** Host name of a page URL without protocol noise. */
export function hostOf(url) {
  try { return new URL(String(url)).host }
  catch (error) { if (error instanceof TypeError) return ''; throw error }
}
