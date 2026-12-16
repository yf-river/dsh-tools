/**
 * Memory sampler for the DSH Host process and its service cgroup.
 *
 * The sampler reads only what the running process can observe about itself:
 * Node heap and RSS, the Linux cgroup that owns the service, and the `/proc`
 * entries for the Service's direct children. Child-process memory matters
 * because codebuddy workers and Playwright browsers can hold more RSS than the
 * Host itself while living in the same service accounting.
 *
 * @module @yf-river/dsh-memory-monitor/sampler
 */

import { readFile } from 'node:fs/promises'
import v8 from 'node:v8'

/** Default sampling interval in milliseconds. */
export const DEFAULT_INTERVAL_MS = 60 * 1000

/** Default number of samples kept for recent history. */
export const DEFAULT_HISTORY_SIZE = 120

/** Default ratio of heap used to heap limit that counts as a warning. */
export const DEFAULT_HEAP_WARN_RATIO = 0.75

/** Default ratio of heap used to heap limit that counts as critical. */
export const DEFAULT_HEAP_CRITICAL_RATIO = 0.9

/**
 * Read a boolean configuration field.
 * @param {unknown} value - supplied value.
 * @param {boolean} fallback - value used when absent.
 * @param {string} name - field name for the error.
 * @returns {boolean} the resolved value.
 */
function readBoolean(value, fallback, name) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw new Error(`memory-monitor: config.${name} must be a boolean`)
  return value
}

/**
 * Read a finite numeric configuration field.
 * @param {unknown} value - supplied value.
 * @param {number} fallback - value used when absent.
 * @param {string} name - field name for the error.
 * @param {number} minimum - smallest accepted value.
 * @param {number} maximum - largest accepted value.
 * @returns {number} the resolved value.
 */
function readNumber(value, fallback, name, minimum, maximum = Number.POSITIVE_INFINITY) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(`memory-monitor: config.${name} must be a number between ${String(minimum)} and ${String(maximum)}`)
  }
  return value
}

/**
 * Resolve the plugin configuration with defaults applied.
 * @param {unknown} config - the plugin config object.
 * @returns {{ enabled: boolean, intervalMs: number, historySize: number, heapWarnRatio: number, heapCriticalRatio: number }} resolved configuration.
 */
export function resolveMonitorConfig(config) {
  const raw = config !== null && typeof config === 'object' ? config : {}
  const heapWarnRatio = readNumber(raw.heapWarnRatio, DEFAULT_HEAP_WARN_RATIO, 'heapWarnRatio', 0.05, 0.99)
  const heapCriticalRatio = readNumber(raw.heapCriticalRatio, DEFAULT_HEAP_CRITICAL_RATIO, 'heapCriticalRatio', 0.05, 0.999)
  if (heapCriticalRatio < heapWarnRatio) {
    throw new Error('memory-monitor: config.heapCriticalRatio must be >= config.heapWarnRatio')
  }
  return {
    enabled: readBoolean(raw.enabled, true, 'enabled'),
    intervalMs: readNumber(raw.intervalMs, DEFAULT_INTERVAL_MS, 'intervalMs', 1000),
    historySize: Math.trunc(readNumber(raw.historySize, DEFAULT_HISTORY_SIZE, 'historySize', 1, 10000)),
    heapWarnRatio,
    heapCriticalRatio,
  }
}

/**
 * Read the current process's cgroup v2 mount path.
 * @param {string} procCgroup - text of `/proc/self/cgroup`.
 * @returns {string | undefined} the cgroup directory, when the unified hierarchy names one.
 */
export function cgroupPathOf(procCgroup) {
  const line = procCgroup.split('\n').find(entry => entry.startsWith('0::'))
  if (line === undefined) return undefined
  const relative = line.slice(3).trim()
  if (relative === '' || relative === '/') return '/sys/fs/cgroup'
  return `/sys/fs/cgroup${relative}`
}

/**
 * Read a Linux cgroup memory-stat file into numeric fields.
 * @param {string} text - file contents.
 * @returns {Record<string, number>} keyed byte counts.
 */
export function parseMemoryStat(text) {
  const fields = {}
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/)
    if (parts.length !== 2) continue
    const value = Number(parts[1])
    if (!Number.isFinite(value)) continue
    fields[parts[0]] = value
  }
  return fields
}

/**
 * Compute the next status for one sample against configured ratios.
 * @param {{ heapUsedBytes: number, heapLimitBytes: number }} sample - the sampled heap.
 * @param {{ heapWarnRatio: number, heapCriticalRatio: number }} config - thresholds.
 * @returns {'ok' | 'warn' | 'critical'} the status.
 */
export function statusFor(sample, config) {
  if (sample.heapLimitBytes <= 0) return 'ok'
  const ratio = sample.heapUsedBytes / sample.heapLimitBytes
  if (ratio >= config.heapCriticalRatio) return 'critical'
  if (ratio >= config.heapWarnRatio) return 'warn'
  return 'ok'
}

/**
 * Read the V8 heap limit, which is the number OOM actually reaches.
 * @returns {number} the heap limit in bytes.
 */
export function heapLimit() {
  const statistics = v8.getHeapStatistics()
  return typeof statistics?.heap_size_limit === 'number' ? statistics.heap_size_limit : 0
}

/**
 * Format a byte count as a short human-readable string.
 * @param {number} bytes - byte count.
 * @returns {string} the formatted value.
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '?'
  const mib = bytes / (1024 * 1024)
  if (mib >= 1024) return `${(mib / 1024).toFixed(2)} GiB`
  return `${mib.toFixed(1)} MiB`
}

/**
 * Format a ratio as a percentage.
 * @param {number} ratio - a 0..1 ratio.
 * @returns {string} one decimal percentage.
 */
function percent(ratio) {
  return `${(ratio * 100).toFixed(1)}%`
}

/**
 * Read the current Node process's heap and RSS.
 * @returns {{ heapUsedBytes: number, heapTotalBytes: number, heapLimitBytes: number, rssBytes: number, externalBytes: number }} current measurements.
 */
export function readHeap() {
  const usage = process.memoryUsage()
  return {
    heapUsedBytes: usage.heapUsed,
    heapTotalBytes: usage.heapTotal,
    heapLimitBytes: heapLimit(),
    rssBytes: usage.rss,
    externalBytes: usage.external,
  }
}

/**
 * Read one text file, returning undefined on any failure.
 * @param {string} path - file path.
 * @returns {Promise<string | undefined>} contents or undefined.
 */
async function readText(path) {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return undefined
  }
}

/**
 * Read the service cgroup's memory counters, when running under cgroup v2.
 * @returns {Promise<{ path?: string, currentBytes?: number, peakBytes?: number, anonBytes?: number, fileBytes?: number }>} cgroup memory observations.
 */
export async function readCgroup() {
  if (process.platform !== 'linux') return {}
  let procCgroup
  try {
    procCgroup = await readFile('/proc/self/cgroup', 'utf8')
  } catch {
    return {}
  }
  const path = cgroupPathOf(procCgroup)
  if (path === undefined) return {}
  const [current, peak, stat] = await Promise.all([
    readText(`${path}/memory.current`),
    readText(`${path}/memory.peak`),
    readText(`${path}/memory.stat`),
  ])
  const fields = stat === undefined ? {} : parseMemoryStat(stat)
  const toBytes = (text) => {
    if (text === undefined) return undefined
    const value = Number(text.trim())
    return Number.isFinite(value) ? value : undefined
  }
  return {
    path,
    currentBytes: toBytes(current),
    peakBytes: toBytes(peak),
    anonBytes: fields.anon,
    fileBytes: fields.file,
  }
}

/**
 * Sum the RSS of the Service's direct child processes from procfs.
 * @returns {Promise<{ count: number, rssBytes: number }>} child count and total RSS.
 */
export async function readChildren() {
  if (process.platform !== 'linux') return { count: 0, rssBytes: 0 }
  let text
  try {
    text = await readFile(`/proc/${String(process.pid)}/task/${String(process.pid)}/children`, 'utf8')
  } catch {
    return { count: 0, rssBytes: 0 }
  }
  const pids = text.trim().split(/\s+/).filter(Boolean)
  let rssBytes = 0
  let count = 0
  for (const pid of pids) {
    const status = await readText(`/proc/${pid}/status`)
    if (status === undefined) continue
    const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status)
    if (match === null) continue
    rssBytes += Number(match[1]) * 1024
    count += 1
  }
  return { count, rssBytes }
}

/**
 * Create one Host memory monitor.
 * @param {{
 *   readHeap?: () => { heapUsedBytes: number, heapTotalBytes: number, heapLimitBytes: number, rssBytes: number, externalBytes: number },
 *   readCgroup?: () => Promise<{ path?: string, currentBytes?: number, peakBytes?: number, anonBytes?: number, fileBytes?: number }>,
 *   readChildren?: () => Promise<{ count: number, rssBytes: number }>,
 *   appReady?: { onReady?: (listener: () => void) => unknown },
 *   now?: () => number,
 *   config?: object,
 *   logger?: { info?: (message: string) => void, warn?: (message: string) => void },
 *   onSample?: (sample: object) => unknown,
 * }} options - injectable observations for tests.
 * @returns {{ sample: () => Promise<object>, start: () => void, dispose: () => void, snapshot: () => object, history: () => object[], latest: () => object | undefined, config: object }} the monitor.
 */
export function createMemoryMonitor(options = {}) {
  const config = resolveMonitorConfig(options.config)
  const now = options.now ?? (() => Date.now())
  const logger = options.logger
  const heapReader = options.readHeap ?? readHeap
  const cgroupReader = options.readCgroup ?? readCgroup
  const childrenReader = options.readChildren ?? readChildren
  const ring = []
  let timer
  let disposed = false
  let sampling = false
  let previous
  let lastLevel = 'ok'

  /**
   * Sample the Host once and append to the bounded history.
   * @returns {Promise<object>} the fresh sample.
   */
  async function sample() {
    if (disposed) return { status: 'stopped', timestamp: now() }
    if (sampling) return latest() ?? { status: 'busy', timestamp: now() }
    sampling = true
    try {
      const heap = heapReader()
      const cgroup = await cgroupReader().catch(() => ({}))
      const children = await childrenReader().catch(() => ({ count: 0, rssBytes: 0 }))
      const result = {
        timestamp: now(),
        pid: process.pid,
        uptimeSeconds: Math.round(process.uptime()),
        heapUsedBytes: heap.heapUsedBytes,
        heapTotalBytes: heap.heapTotalBytes,
        heapLimitBytes: heap.heapLimitBytes,
        rssBytes: heap.rssBytes,
        externalBytes: heap.externalBytes,
        cgroupPath: cgroup.path,
        cgroupCurrentBytes: cgroup.currentBytes,
        cgroupPeakBytes: cgroup.peakBytes,
        cgroupAnonBytes: cgroup.anonBytes,
        cgroupFileBytes: cgroup.fileBytes,
        childrenCount: children.count,
        childrenRssBytes: children.rssBytes,
        deltaHeapUsedBytes: previous === undefined ? 0 : heap.heapUsedBytes - previous.heapUsedBytes,
        deltaRssBytes: previous === undefined ? 0 : heap.rssBytes - previous.rssBytes,
      }
      result.status = statusFor(result, config)
      previous = result
      ring.push(result)
      if (ring.length > config.historySize) ring.splice(0, ring.length - config.historySize)
      if (result.status !== lastLevel) {
        const detail = `heap ${formatBytes(result.heapUsedBytes)} / ${formatBytes(result.heapLimitBytes)} (${percent(result.heapUsedBytes / Math.max(1, result.heapLimitBytes))}), rss ${formatBytes(result.rssBytes)}`
        if (result.status === 'critical') logger?.warn?.(`memory-monitor: critical — ${detail}`)
        else if (result.status === 'warn') logger?.warn?.(`memory-monitor: warning — ${detail}`)
        else if (lastLevel !== 'ok') logger?.info?.(`memory-monitor: recovered — ${detail}`)
        lastLevel = result.status
      }
      if (options.onSample !== undefined) {
        void Promise.resolve(options.onSample(result)).catch(() => {})
      }
      return result
    } finally {
      sampling = false
    }
  }

  /**
   * Begin periodic sampling after the application is ready.
   */
  function start() {
    if (!config.enabled || disposed || timer !== undefined) return
    const begin = () => {
      if (disposed || timer !== undefined) return
      void sample().catch((error) => {
        logger?.warn?.(`memory-monitor: sample failed: ${String(error)}`)
      })
      timer = setInterval(() => { void sample() }, config.intervalMs)
      timer.unref?.()
    }
    const ready = options.appReady
    if (ready !== undefined && typeof ready.onReady === 'function') ready.onReady(begin)
    else begin()
  }

  /**
   * Stop periodic sampling.
   */
  function dispose() {
    disposed = true
    if (timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
  }

  /**
   * Return the latest sample.
   * @returns {object | undefined} the newest sample.
   */
  function latest() {
    return ring[ring.length - 1]
  }

  /**
   * Return recent history, oldest first.
   * @returns {object[]} copies of the recent samples.
   */
  function history() {
    return ring.map(entry => ({ ...entry }))
  }

  /**
   * Return the public snapshot for routes and the settings page.
   * @returns {object} status, latest sample, history, and limits.
   */
  function snapshot() {
    return {
      ok: true,
      config: {
        enabled: config.enabled,
        intervalMs: config.intervalMs,
        historySize: config.historySize,
        heapWarnRatio: config.heapWarnRatio,
        heapCriticalRatio: config.heapCriticalRatio,
      },
      latest: latest() ?? null,
      history: history(),
    }
  }

  return { sample, start, dispose, snapshot, history, latest, config }
}
