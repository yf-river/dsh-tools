/**
 * Profile preset guard, Host half.
 *
 * On startup and on an interval, compares every agent preset saved in the
 * profile's cordis.patch.yml with the shipped web-app templates. A saved preset
 * overrides the whole shipped plugin list by id, so a DSH upgrade that renames
 * or adds a row leaves it silently stale. When drift appears, the guard emails
 * the operator (WeCom mail by default) and records the result on a Settings page.
 *
 * @module @yf-river/dsh-profile-guard
 */
import { appendFileSync, mkdirSync, readFileSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { checkProfilePresets, resolveProfileDir, resolveTemplateDir } from './lib/checker.js'
import { createNotifier, resolveNotifyConfig } from './lib/notifier.js'

const ROUTE_PATH = '/plugin/profile-guard'
const MAX_JOURNAL_BYTES = 1024 * 1024

/** Resolved DSH home directory. */
function resolveHome() {
  return typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
    ? process.env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
}

/** Directory for the durable state and journal. */
function storageDir() {
  return join(resolveHome(), 'storages', 'profile-guard')
}

function appendJournal(level, message) {
  try {
    const dir = storageDir()
    mkdirSync(dir, { recursive: true })
    const path = join(dir, 'journal.log')
    try {
      if (statSync(path).size > MAX_JOURNAL_BYTES) truncateSync(path, 0)
    } catch {
      // A missing file needs no truncation.
    }
    appendFileSync(path, `${new Date().toISOString()} ${level} ${message}\n`)
  } catch {
    // The journal is diagnostics; a failure to write must not stop guarding.
  }
}

function createGuardLogger(ctx) {
  const write = (level, message) => {
    if (level === 'warn') ctx.logger?.warn?.(message)
    else ctx.logger?.info?.(message)
    appendJournal(level, message)
  }
  return {
    info: message => { write('info', message) },
    warn: message => { write('warn', message) },
  }
}

/**
 * Resolve guard configuration.
 * @param {unknown} raw - plugin config.
 * @returns {{ enabled: boolean, intervalMs: number, profileDir?: string, templateDir?: string, notify: object }} resolved config.
 */
function resolveConfig(raw) {
  const value = raw !== null && typeof raw === 'object' ? raw : {}
  const enabled = value.enabled === undefined ? true : value.enabled
  if (typeof enabled !== 'boolean') throw new Error('profile-guard: config.enabled must be a boolean')
  const intervalMs = value.intervalMs === undefined ? 3600000 : value.intervalMs
  if (typeof intervalMs !== 'number' || !Number.isFinite(intervalMs) || intervalMs < 10000) {
    throw new Error('profile-guard: config.intervalMs must be a number >= 10000')
  }
  const profileDir = typeof value.profileDir === 'string' && value.profileDir.trim() !== '' ? value.profileDir.trim() : undefined
  const templateDir = typeof value.templateDir === 'string' && value.templateDir.trim() !== '' ? value.templateDir.trim() : undefined
  return { enabled, intervalMs, profileDir, templateDir, notify: resolveNotifyConfig(value.notify) }
}

/** Load the durable notifier state. */
function loadState() {
  try {
    const parsed = JSON.parse(readFileSync(join(storageDir(), 'state.json'), 'utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function saveState(state) {
  try {
    mkdirSync(storageDir(), { recursive: true })
    writeFileSync(join(storageDir(), 'state.json'), JSON.stringify(state, null, 2))
  } catch {
    // Persistence failure only risks a duplicate email after restart.
  }
}

/**
 * Build the checker loaders from the running profile's installed dsh-app-boot.
 * @param {object | undefined} profileContext - Host profile context.
 * @returns {{ loadPatch: (file: string) => unknown[], boot: object | undefined }} loaders.
 */
function createLoaders(profileContext) {
  const anchor = profileContext?.dir ?? resolveHome()
  let boot
  try {
    const requireFromProfile = createRequire(join(anchor, 'package.json'))
    boot = requireFromProfile('@deepseek-ai/dsh-app-boot')
  } catch {
    boot = undefined
  }
  if (boot === undefined) {
    // Fall back to js-yaml from the profile when dsh-app-boot is not resolvable.
    const requireFromProfile = createRequire(join(anchor, 'package.json'))
    const yaml = requireFromProfile('js-yaml')
    const jsType = new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: text => `!!js ${text}` })
    const schema = yaml.DEFAULT_SCHEMA.extend([jsType])
    return { boot: undefined, loadPatch: file => yaml.load(readFileSync(file, 'utf8'), { schema }) }
  }
  return {
    boot,
    loadPatch: file => {
      const patches = boot.loadOverlayPatches('profile-guard', file)
      return Array.isArray(patches) ? patches : []
    },
  }
}

/**
 * Mount the profile guard.
 * @param ctx - Host context.
 * @param config - optional plugin configuration.
 */
export function apply(ctx, config) {
  const resolved = resolveConfig(config)
  const logger = createGuardLogger(ctx)
  const profileContext = ctx.get?.('profileContext')
  const profileDir = resolveProfileDir(profileContext, resolved.profileDir)
  const templateDir = resolveTemplateDir({
    installAnchor: profileContext?.installAnchor,
    extraDirs: resolved.templateDir === undefined ? [] : [resolved.templateDir],
  })
  const { loadPatch } = createLoaders(profileContext)
  const state = loadState()
  const notifier = createNotifier({
    config: resolved.notify,
    state,
    saveState,
    logger,
  })

  let lastReport = null
  let lastRunAt = null
  let lastNotify = null
  let running = false
  let timer

  async function runCheck() {
    if (running) return { skipped: 'busy' }
    if (profileDir === undefined) {
      logger.warn('profile-guard: profile directory is unknown; check skipped')
      return { skipped: 'no-profile' }
    }
    running = true
    try {
      const report = checkProfilePresets({ profileDir, templateDir, loadPatch, loadProfilePatch: loadPatch })
      lastReport = report
      lastRunAt = Date.now()
      if (report.problems.length > 0) {
        logger.warn(`profile-guard: ${String(report.problems.length)} preset(s) drifted: ${report.problems.map(p => p.preset).join(', ')}`)
      } else {
        logger.info(`profile-guard: checked ${String(report.checked)} preset(s), no drift`)
      }
      lastNotify = await notifier.observe(report, profileDir)
      return { report, notify: lastNotify }
    } catch (error) {
      logger.warn(`profile-guard: check failed: ${String(error?.message ?? error)}`)
      return { error: String(error?.message ?? error) }
    } finally {
      running = false
    }
  }

  function start() {
    if (!resolved.enabled) return
    void runCheck()
    timer = setInterval(() => { void runCheck() }, resolved.intervalMs)
    timer.unref?.()
  }

  ctx.effect(() => {
    const ready = ctx.get?.('appReady')
    if (ready !== undefined && typeof ready.onReady === 'function') ready.onReady(start)
    else start()
    return () => {
      if (timer !== undefined) {
        clearInterval(timer)
        timer = undefined
      }
    }
  }, 'profile-guard: scheduler')

  if (resolved.enabled) {
    logger.info(
      `profile-guard: enabled (every ${String(Math.round(resolved.intervalMs / 1000))} s, profile ${profileDir ?? 'unknown'}, template ${templateDir ?? 'unknown'}, `
      + `notify ${resolved.notify.enabled ? `${resolved.notify.channel} -> ${resolved.notify.channel === 'wecom-mail' ? resolved.notify.to.join(',') : 'command'}` : 'disabled'})`,
    )
  }

  ctx.inject(['webServer', 'connection'], (host) => {
    const webServer = host.webServer
    const connection = host.connection
    const send = (response, status, body) => {
      const payload = `${JSON.stringify(body)}\n`
      response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': String(Buffer.byteLength(payload)),
      })
      response.end(payload)
    }
    const unregister = webServer.register({
      kind: 'prefix',
      path: ROUTE_PATH,
      auth: 'required',
      handler: async (request, response, peer) => {
        if (peer !== undefined && peer.principal?.kind !== 'owner') {
          send(response, 403, { ok: false, error: 'FORBIDDEN' })
          return
        }
        if (peer === undefined) {
          const admission = connection?.admit?.({ headers: request.headers })
          if (admission === undefined || 'rejection' in admission) {
            send(response, admission !== undefined && 'rejection' in admission ? admission.rejection : 401, { ok: false, error: 'UNAUTHORIZED' })
            return
          }
        }
        const path = (request.url ?? '').split('?')[0]
        if (path === `${ROUTE_PATH}/check` && request.method === 'POST') {
          const result = await runCheck()
          send(response, 200, { ok: true, ...result, lastRunAt, notify: lastNotify })
          return
        }
        if (path === `${ROUTE_PATH}/notify-test` && request.method === 'POST') {
          const result = await notifier.sendTest(lastReport ?? { checked: 0, problems: [] }, profileDir ?? 'unknown')
          send(response, result.skipped !== undefined ? 409 : 200, result.skipped !== undefined
            ? { ok: false, error: 'NOTIFY_DISABLED' }
            : { ok: result.ok, result })
          return
        }
        if (request.method === 'GET') {
          send(response, 200, {
            ok: true,
            config: {
              enabled: resolved.enabled,
              intervalMs: resolved.intervalMs,
              profileDir: profileDir ?? null,
              templateDir: templateDir ?? null,
              notify: {
                enabled: resolved.notify.enabled,
                channel: resolved.notify.channel,
                target: resolved.notify.channel === 'wecom-mail' ? resolved.notify.to : resolved.notify.command,
                repeatMs: resolved.notify.repeatMs,
              },
            },
            report: lastReport,
            lastRunAt,
            lastNotify,
          })
          return
        }
        response.writeHead(405, { Allow: 'GET, POST' })
        response.end()
      },
    })
    host.effect(() => () => { unregister() }, 'profile-guard: route')
    host.effect(() => host.reflect.provide('profileGuard', {
      check: runCheck,
      report: () => lastReport,
      lastRunAt: () => lastRunAt,
    }), 'profile-guard: service')
  })
}

/** Services this half reads; all are optional so a degraded Host still loads. */
export const inject = []
