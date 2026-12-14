/**
 * Team Hub: one page above several DeepSeek Harness instances.
 *
 * DSH composes its browser UI per process: the host scans its own enabled
 * Loader rows and injects one `window.__DSH_BOOT__` graph into every index it
 * serves. A page therefore cannot be shown a different plugin roster than the
 * process that served it, so "switch the team's UI" cannot be answered by a
 * plugin inside one DSH. It is answered one level up: this process owns the
 * child instances, and the dropdown swaps which child the page embeds.
 *
 * Each child is an ordinary `dsh web` process with its own `DSH_HOME`, port,
 * profile and plugin set, so sessions, credentials and model defaults stay
 * separated per team. Nothing here reaches into DSH internals: the only
 * contract is the startup URL line DSH prints, which carries that process's
 * launch token.
 *
 * Node built-ins only, so the hub runs anywhere the CLI does.
 */

import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildMarketIndex, marketFingerprint } from './market.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const TEAMS_FILE = process.env.TEAM_HUB_CONFIG ?? join(HERE, 'teams.json')

/** Directory of per-team market fragments; every team's Discover reads the merged result. */
const MARKET_DIR = process.env.TEAM_HUB_MARKET_DIR ?? join(HERE, 'market')

/**
 * Whether this hub hands every team the shared market.
 *
 * On (the default) each child is started with a generated `--patch` overlay
 * that mounts the market service and points it at this hub's merged index, so
 * a team joins the shared catalogue without editing its own profile. Off keeps
 * each team's own profile exactly as written.
 */
const SHARED_MARKET = process.env.TEAM_HUB_SHARED_MARKET !== '0'

/** Generated overlay path, inside the hub directory so it survives restarts. */
const MARKET_OVERLAY = join(HERE, '.team-hub-market.patch.yml')

/** How long a child gets to print its authenticated URL before the hub calls it failed. */
const STARTUP_TIMEOUT_MS = Number(process.env.TEAM_HUB_STARTUP_TIMEOUT_MS ?? 120_000)

/** Startup log lines kept per child, so a failure is diagnosable from the page. */
const LOG_TAIL_LINES = 200

/** One managed child instance. */
class TeamInstance {
  /** @type {import('node:child_process').ChildProcess | null} */
  proc = null
  /** Authenticated URL carrying this process's launch token, once printed. */
  url = null
  status = 'stopped'
  error = null
  /** @type {string[]} */
  logTail = []
  exitCode = null

  /**
   * @param {object} team - one teams.json row.
   */
  constructor(team) {
    this.team = team
  }

  get id() { return this.team.id }

  /** Public description sent to the page; never includes another team's token. */
  describe() {
    return {
      id: this.team.id,
      name: this.team.name,
      port: this.team.port,
      status: this.status,
      error: this.error,
      // The iframe needs this exact tokenized URL to authenticate the child.
      url: this.url,
      logTail: this.logTail.slice(-40),
    }
  }

  /** Append one log line, keeping a bounded tail. */
  appendLog(line) {
    this.logTail.push(line)
    if (this.logTail.length > LOG_TAIL_LINES) this.logTail.splice(0, this.logTail.length - LOG_TAIL_LINES)
  }

  /**
   * Start the child and wait for the line naming its authenticated URL.
   * @returns {Promise<void>} resolves once the URL is known.
   */
  start() {
    if (this.proc !== null) return Promise.resolve()
    const { team } = this
    const home = resolve(team.home)
    mkdirSync(home, { recursive: true })
    this.status = 'starting'
    this.error = null
    this.url = null
    this.exitCode = null

    // `--patch` belongs to the launcher, so it must precede the app's own
    // arguments; `dsh web` is the alias form and rejects it.
    const args = ['--profile', 'web']
    const overlay = ensureMarketOverlay()
    if (overlay !== undefined) args.push('--patch', overlay)
    args.push('--no-open', '--host', team.host ?? '127.0.0.1', '--port', String(team.port))
    if (Array.isArray(team.extraArgs)) args.push(...team.extraArgs)

    this.appendLog(`$ DSH_HOME=${home} dsh ${args.join(' ')}`)
    const proc = spawn(process.env.TEAM_HUB_DSH_BIN ?? 'dsh', args, {
      cwd: team.cwd ?? home,
      env: { ...process.env, DSH_HOME: home, ...(team.env ?? {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.proc = proc

    return new Promise((resolveStart) => {
      let settled = false
      const finish = (status, error = null) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.status = status
        this.error = error
        resolveStart()
      }

      const timer = setTimeout(() => {
        finish('failed', `no authenticated URL within ${STARTUP_TIMEOUT_MS} ms`)
      }, STARTUP_TIMEOUT_MS)

      const onLine = (line) => {
        this.appendLog(line)
        // `dsh web: http://host:port/?token=...` is the startup contract this
        // hub relies on; the token is the only way a fresh iframe authenticates.
        const match = /^dsh web: (\S+\?token=\S+)/u.exec(line.trim())
        if (match && this.url === null) {
          this.url = match[1]
          finish('running')
        }
      }

      for (const stream of [proc.stdout, proc.stderr]) {
        let buffer = ''
        stream.setEncoding('utf8')
        stream.on('data', (chunk) => {
          buffer += chunk
          const lines = buffer.split('\n')
          buffer = lines.pop() ?? ''
          for (const line of lines) onLine(line)
        })
      }

      proc.on('error', (error) => finish('failed', error.message))
      proc.on('exit', (code, signal) => {
        this.proc = null
        this.exitCode = code
        finish('stopped', signal ? `exited on ${signal}` : code === 0 ? null : `exited with code ${code}`)
      })
    })
  }

  /** Stop the child, letting DSH run its own shutdown path. */
  async stop() {
    const proc = this.proc
    if (proc === null) {
      this.status = 'stopped'
      return
    }
    this.status = 'stopping'
    await new Promise((resolveStop) => {
      const timer = setTimeout(() => {
        proc.kill('SIGKILL')
        resolveStop()
      }, 20_000)
      proc.once('exit', () => {
        clearTimeout(timer)
        resolveStop()
      })
      proc.kill('SIGTERM')
    })
    this.proc = null
    this.url = null
    this.status = 'stopped'
  }

  /** Restart to pick up a changed profile, cleared state, or a new token. */
  async restart() {
    await this.stop()
    await this.start()
  }
}

/**
 * Read the team definitions.
 * @returns {any[]} team rows.
 */
function readTeams() {
  const parsed = JSON.parse(readFileSync(TEAMS_FILE, 'utf8'))
  const teams = Array.isArray(parsed) ? parsed : parsed.teams
  if (!Array.isArray(teams) || teams.length === 0) throw new Error(`${TEAMS_FILE} declares no teams`)
  const seenIds = new Set()
  const seenPorts = new Set()
  for (const team of teams) {
    if (typeof team.id !== 'string' || typeof team.name !== 'string') {
      throw new Error(`${TEAMS_FILE}: every team needs a string id and name`)
    }
    if (!Number.isInteger(team.port)) throw new Error(`${TEAMS_FILE}: team ${team.id} needs an integer port`)
    if (typeof team.home !== 'string') throw new Error(`${TEAMS_FILE}: team ${team.id} needs a home path`)
    if (seenIds.has(team.id)) throw new Error(`${TEAMS_FILE}: duplicate team id ${team.id}`)
    if (seenPorts.has(team.port)) throw new Error(`${TEAMS_FILE}: duplicate port ${team.port}`)
    seenIds.add(team.id)
    seenPorts.add(team.port)
  }
  return teams
}

if (!existsSync(TEAMS_FILE)) {
  throw new Error(`team-hub: ${TEAMS_FILE} is missing; copy teams.example.json to teams.json and edit it`)
}

const teams = readTeams().map(team => new TeamInstance(team))
const hubPort = Number(process.env.TEAM_HUB_PORT ?? 8090)
const hubHost = process.env.TEAM_HUB_HOST ?? '127.0.0.1'

/**
 * Write the overlay that joins a team to the shared market, and return its path.
 *
 * The overlay is a plain Loader patch applied after the team's own profile
 * layer, so a team that already configures the market keeps its own rows:
 * `--patch` comes last, and a later layer replaces an id it targets. Teams that
 * never configured the market gain it here.
 * @returns the overlay path, or undefined when the shared market is off.
 */
function ensureMarketOverlay() {
  if (!SHARED_MARKET) return undefined
  const indexUrl = `http://${hubHost}:${String(hubPort)}/market/index.json`
  const document = [
    '# Generated by team-hub. Do not edit: this file is rewritten on every start.',
    '# Mounts the shared plugin market so every team reads one catalogue.',
    '- insert:',
    '    - id: plugin-market',
    "      name: '@deepseek-ai/dsh-plugin-market'",
    '      config:',
    '        indexes:',
    `          - ${indexUrl}`,
    '    - id: ui-plugin-market',
    "      name: '@deepseek-ai/dsh-client-ui-plugin-market'",
    '',
  ].join('\n')
  writeFileSync(MARKET_OVERLAY, document)
  return MARKET_OVERLAY
}

/**
 * Answer one hub request.
 * @param {import('node:http').IncomingMessage} req - hub request.
 * @param {import('node:http').ServerResponse} res - hub response.
 */
async function handle(req, res) {
  const url = new URL(req.url ?? '/', 'http://hub.invalid')
  const json = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  if (url.pathname === '/api/teams') {
    return json(200, { teams: teams.map(team => team.describe()), configPath: TEAMS_FILE })
  }

  // The shared plugin index every team points its Discover page at. Serving it
  // from the hub is what makes one catalogue possible: teams contribute
  // fragments in MARKET_DIR and read the merged document through this URL,
  // so neither a shared DSH_HOME nor a published static host is required.
  if (url.pathname === '/market/index.json') {
    const built = buildMarketIndex(MARKET_DIR)
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      // The DSH market caches a document for `cacheTtlMs`; a short lifetime
      // keeps another team's contribution visible without a restart.
      'cache-control': 'no-store',
    })
    return res.end(JSON.stringify(built.index))
  }

  if (url.pathname === '/api/market') {
    const built = buildMarketIndex(MARKET_DIR)
    return json(200, {
      directory: MARKET_DIR,
      indexUrl: `http://${hubHost}:${String(hubPort)}/market/index.json`,
      sources: built.sources,
      plugins: built.index.plugins.map(plugin => plugin.name),
    })
  }

  const action = /^\/api\/teams\/([^/]+)\/(start|stop|restart)$/u.exec(url.pathname)
  if (action !== null && req.method === 'POST') {
    const team = teams.find(candidate => candidate.id === action[1])
    if (team === undefined) return json(404, { error: 'unknown team' })
    if (action[2] === 'start') await team.start()
    else if (action[2] === 'stop') await team.stop()
    else await team.restart()
    return json(200, { team: team.describe() })
  }

  if (url.pathname === '/' || url.pathname === '/index.html') {
    const page = readFileSync(join(HERE, 'public', 'index.html'), 'utf8')
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    return res.end(page)
  }

  if (url.pathname === '/health') return json(200, { ok: true })

  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
  res.end('not found')
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    if (res.headersSent) {
      res.end()
      return
    }
    res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
  })
})

/** Stop every child, then exit. */
async function shutdown() {
  await Promise.all(teams.map(team => team.stop()))
  server.close(() => { process.exit(0) })
  setTimeout(() => { process.exit(0) }, 25_000).unref()
}

process.on('SIGTERM', () => { void shutdown() })
process.on('SIGINT', () => { void shutdown() })

server.listen(hubPort, hubHost, async () => {
  console.log(`team-hub: http://${hubHost}:${hubPort}/`)
  console.log(`team-hub: ${String(teams.length)} team(s) from ${TEAMS_FILE}`)
  // Warm every enabled child so the first dropdown selection is not a cold boot.
  await Promise.all(teams.filter(team => team.team.enabled !== false).map(team => team.start()))
  for (const team of teams) {
    const state = team.status === 'running' ? 'running' : `not running (${team.error ?? team.status})`
    console.log(`team-hub: ${team.id} (${team.team.name}) on ${team.team.port}: ${state}`)
  }
})
