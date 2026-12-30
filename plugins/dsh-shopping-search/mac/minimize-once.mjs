// Minimizes the dedicated Chrome window once right after a hidden launch; no polling, no repeated state changes.
const ENDPOINT = 'http://127.0.0.1:9222'

async function main() {
  const targets = await (await fetch(`${ENDPOINT}/json/list`, { signal: AbortSignal.timeout(3000) })).json()
  const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl)
  if (!page) return
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('ws open timeout')), 3000)
    socket.addEventListener('open', () => { clearTimeout(timer); resolve() }, { once: true })
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('ws error')) }, { once: true })
  })
  let nextId = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => { const message = JSON.parse(event.data); if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id) } })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timeout`)) }, 2500)
    pending.set(id, (message) => { clearTimeout(timer); resolve(message) })
    socket.send(JSON.stringify({ id, method, params }))
  })
  try {
    const info = await send('Browser.getWindowForTarget', { targetId: page.id })
    const windowId = info.result?.windowId
    if (windowId === undefined) return
    const bounds = await send('Browser.getWindowBounds', { windowId })
    if (bounds.result?.bounds?.windowState === 'minimized') return
    await send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } })
  } finally { socket.close() }
}

main().catch((error) => { process.stdout.write(`${new Date().toISOString()} minimize-once failed: ${String(error?.message ?? error).slice(0, 160)}\n`) })
