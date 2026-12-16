/**
 * DSH memory monitor, Host half.
 *
 * Samples the Host process's V8 heap and RSS, the systemd service cgroup's
 * memory counters, and the total RSS of direct child processes on an interval.
 * The settings page reads these samples through an authenticated JSON route.
 *
 * Why this exists: the Host process previously crashed with
 * `JavaScript heap out of memory` while long-lived Sessions and child workers
 * held memory. The Node heap limit is now raised and session-seal restarts the
 * process after sealing; this plugin makes growth visible before it becomes an
 * outage instead of discovering it from a crash log.
 *
 * @module @yf-river/dsh-memory-monitor
 */
import { appendFileSync, mkdirSync, statSync, truncateSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { createMemoryMonitor, resolveMonitorConfig } from './sampler.js'
import { createNotifier, resolveNotifyConfig } from './notifier.js'

/** Route the settings page reads snapshots from. */
const ROUTE_PATH = '/plugin/memory-monitor'

/** Maximum size of the durable journal before it is truncated. */
const MAX_JOURNAL_BYTES = 1024 * 1024

/** Resolved directory for the monitor journal. */
function journalDir() {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
    ? process.env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
  return join(home, 'storages', 'memory-monitor')
}

/** Append one line to the bounded durable journal. */
function appendJournal(level, message) {
  try {
    const dir = journalDir()
    mkdirSync(dir, { recursive: true })
    const path = join(dir, 'journal.log')
    try {
      if (statSync(path).size > MAX_JOURNAL_BYTES) truncateSync(path, 0)
    } catch {
      // A missing file needs no truncation.
    }
    appendFileSync(path, `${new Date().toISOString()} ${level} ${message}\n`)
  } catch {
    // The journal is diagnostics; a failure to write must not stop monitoring.
  }
}

/**
 * Wrap the sampler logger so every status line also lands in the durable
 * journal. The deployment's logger exporter does not print to the journal, so
 * an operator otherwise had no record before a crash.
 * @param ctx - Host context for the optional logger mirror.
 * @returns {{ info: (message: string) => void, warn: (message: string) => void }} the logger.
 */
function createMonitorLogger(ctx) {
  const write = (level, message) => {
    if (level === 'warn') ctx.logger?.warn?.(message)
    else ctx.logger?.info?.(message)
    appendJournal(level, message)
  }
  return {
    info: (message) => { write('info', message) },
    warn: (message) => { write('warn', message) },
  }
}

/**
 * Mount the memory monitor and its status route.
 * @param ctx - Host context.
 * @param config - optional plugin configuration.
 */
export function apply(ctx, config) {
  const resolved = resolveMonitorConfig(config)
  const notifyConfig = resolveNotifyConfig(config?.notify)
  const logger = createMonitorLogger(ctx)
  const notifier = createNotifier({ config: notifyConfig, logger })
  let lastNotify = null
  const monitor = createMemoryMonitor({
    config: resolved,
    logger,
    appReady: ctx.get?.('appReady'),
    onSample: async (sample) => {
      lastNotify = await notifier.observe(sample)
    },
  })

  ctx.effect(() => {
    monitor.start()
    return () => { monitor.dispose() }
  }, 'memory-monitor: sampler')

  if (resolved.enabled) {
    logger.info(
      `memory-monitor: enabled (every ${String(Math.round(resolved.intervalMs / 1000))} s, `
      + `warn ${String(Math.round(resolved.heapWarnRatio * 100))}%, critical ${String(Math.round(resolved.heapCriticalRatio * 100))}%, `
      + `notify ${notifyConfig.enabled ? `${notifyConfig.channel} -> ${notifyConfig.channel === 'wecom' ? notifyConfig.chatId : 'command'}` : 'disabled'})`,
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
        if (path === `${ROUTE_PATH}/sample` && request.method === 'POST') {
          const fresh = await monitor.sample()
          send(response, 200, { ok: true, latest: fresh, history: monitor.history(), notify: lastNotify })
          return
        }
        if (path === `${ROUTE_PATH}/notify-test` && request.method === 'POST') {
          const result = await notifier.sendTest(monitor.latest())
          send(response, result.skipped !== undefined ? 409 : 200, result.skipped !== undefined
            ? { ok: false, error: 'NOTIFY_DISABLED' }
            : { ok: result.ok, result })
          return
        }
        if (request.method === 'GET') {
          send(response, 200, {
            ...monitor.snapshot(),
            notify: {
              enabled: notifyConfig.enabled,
              channel: notifyConfig.channel,
              target: notifyConfig.channel === 'wecom' ? notifyConfig.chatId : notifyConfig.command,
              cooldownMs: notifyConfig.cooldownMs,
              timeoutMs: notifyConfig.timeoutMs,
            },
          })
          return
        }
        response.writeHead(405, { Allow: 'GET, POST' })
        response.end()
      },
    })
    host.effect(() => () => { unregister() }, 'memory-monitor: route')
    host.effect(() => host.reflect.provide('memoryMonitor', {
      snapshot: monitor.snapshot,
      sample: monitor.sample,
    }), 'memory-monitor: service')
  })
}

/** Services this half reads; all are optional so a degraded Host still loads. */
export const inject = []
