/** Run the OpenCLI binary against the dedicated Mac Chrome CDP endpoint. */
import { spawn } from 'node:child_process'
import { ensureWorkerTab } from './mac-browser.mjs'

const EXIT_STATUS = {
  69: 'unreachable',
  75: 'timeout',
  77: 'needs_login',
  78: 'unconfigured',
  66: 'empty',
}

const STATUS_PATTERNS = [
  { status: 'needs_login', re: /AUTH_REQUIRED|not logged in|requires a logged-in|login required|请登录|登录状态/i },
  { status: 'blocked', re: /非法访问|验证码|风控|risk control|blocked by verification|captcha/i },
  { status: 'rate_limited', re: /rate.?limit|too many requests|限流/i },
  { status: 'timeout', re: /timed? ?out|TIMEOUT|TEMPFAIL/i },
  { status: 'empty', re: /empty result|no results/i },
  { status: 'unreachable', re: /BROWSER_CONNECT|browser unavailable|SERVICE_UNAVAIL|ECONNREFUSED|cannot connect/i },
]

/** True when stderr mentions a login page URL (some OpenCLI adapters surface a generic navigation error on login redirects). */
export function looksLikeLoginWall(text) {
  return /login\.html|passport\.bilibili\.com\/login|zhihu\.com\/signin|login\.taobao\.com|goofish\.com\/login|login\.yangkeduo/i.test(String(text ?? ''))
}

/** Classify an OpenCLI failure into a channel status. */
export function classifyFailure(error = {}, stderr = '') {
  const message = String(error.message ?? stderr ?? error ?? '')
  const code = String(error.code ?? '')
  if (code === 'AUTH_REQUIRED' || code === 'NOPERM') return { status: 'needs_login', message }
  if (looksLikeLoginWall(code) || looksLikeLoginWall(message) || looksLikeLoginWall(stderr)) return { status: 'needs_login', message: message || 'login wall' }
  for (const { status, re } of STATUS_PATTERNS) {
    if (re.test(message) || re.test(code)) return { status, message }
  }
  if (error.exitCode && EXIT_STATUS[error.exitCode]) return { status: EXIT_STATUS[error.exitCode], message }
  return { status: 'error', message }
}

/** Parse the JSON object printed by OpenCLI, tolerating pretty-printed output and trailing logs. */
export function parseOpenCliOutput(stdout, stderr) {
  const text = String(stdout ?? '').trim()
  const candidates = [text, ...text.split(/\r?\n/).filter((part) => part.trim().startsWith('{')).reverse()]
  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      const parsed = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object' && 'ok' in parsed) return { ...parsed, exitCode: parsed.ok ? 0 : (parsed.error?.exitCode ?? null) }
    } catch (error) {
      if (error instanceof SyntaxError) continue
      throw error
    }
  }
  return { ok: false, error: { message: String(stderr || text || 'no output').slice(0, 500) }, exitCode: null }
}

/** Create a runner with one CDP-wide queue (OpenCLI reuses a single tab), spacing and a short success cache. */
export function createOpenCli(config) {
  const cache = new Map()
  const queues = new Map()
  const lastRun = new Map()
  const worker = { id: null }

  async function runOnce(site, args, { timeoutMs = config.requestTimeoutMs, signal } = {}) {
    let endpoint = config.cdpEndpoint
    try {
      const tab = await ensureWorkerTab(config.cdpEndpoint, worker)
      if (tab?.webSocketDebuggerUrl) endpoint = tab.webSocketDebuggerUrl
    } catch (error) {
      if (error?.name !== 'TimeoutError' && error?.name !== 'TypeError') process.stderr.write(`dsh-shopping-search: worker tab fallback: ${String(error?.message ?? error).slice(0, 160)}\n`)
    }
    return new Promise((resolve) => {
      const child = spawn(config.opencliBin, [site, ...args, '-f', 'json'], {
        cwd: '/tmp',
        env: { ...process.env, OPENCLI_CDP_ENDPOINT: endpoint },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      let settled = false
      const finish = (result) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        resolve(result)
      }
      const stop = (signalName, code, status, message) => {
        try { child.kill(signalName) } catch (error) { if (error.code !== 'ESRCH') throw error }
        finish({ ok: false, error: { code, status, message }, exitCode: null })
      }
      const onAbort = () => stop('SIGTERM', 'ABORTED', 'error', 'aborted')
      const timer = setTimeout(() => stop('SIGKILL', 'TIMEOUT', 'timeout', `opencli ${site} timed out after ${timeoutMs}ms`), timeoutMs)
      signal?.addEventListener('abort', onAbort, { once: true })
      child.stdout.on('data', (chunk) => { stdout += chunk })
      child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000) })
      child.on('error', (error) => finish({ ok: false, error: { code: error.code ?? 'SPAWN_ERROR', status: error.code === 'ENOENT' ? 'unconfigured' : 'error', message: error.message }, exitCode: null }))
      child.on('close', (code) => {
        const parsed = parseOpenCliOutput(stdout, stderr)
        if (parsed.ok) return finish({ ok: true, data: parsed.data ?? [], exitCode: 0 })
        const failure = classifyFailure({ ...(parsed.error ?? {}), exitCode: parsed.exitCode ?? code }, stderr)
        finish({ ok: false, error: { code: parsed.error?.code ?? failure.status, status: failure.status, message: failure.message, raw: String(parsed.error?.message ?? stderr).slice(-300) }, exitCode: code ?? parsed.exitCode })
      })
    })
  }

  return {
    /** Run one OpenCLI read command, serialized with min spacing and cached on success. */
    async run(site, args, options = {}) {
      const cacheKey = `${site}|${args.join(' ')}`
      const hit = cache.get(cacheKey)
      if (hit && Date.now() - hit.at < config.cacheTtlMs) return { ...hit.value, cached: true }
      const previous = queues.get('cdp') ?? Promise.resolve()
      const current = previous.catch((error) => {
        if (error) process.stderr.write(`dsh-shopping-search: previous queue item failed: ${String(error?.message ?? error)}\n`)
      }).then(async () => {
        const wait = config.minIntervalMs - (Date.now() - (lastRun.get('cdp') ?? 0))
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
        lastRun.set('cdp', Date.now())
        const result = await runOnce(site, args, options)
        if (result.ok) cache.set(cacheKey, { at: Date.now(), value: result })
        return result
      })
      queues.set('cdp', current)
      return current
    },
    clearCache() { cache.clear() },
  }
}