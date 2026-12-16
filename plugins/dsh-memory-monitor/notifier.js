/**
 * Notification delivery for memory status changes.
 *
 * The monitor journal records what happened, but an operator only sees it by
 * opening the Host. This module pushes warn/critical/recovery messages to an
 * external channel: the configured WeCom bot, or an arbitrary command that
 * receives the message text in `DSH_ALERT_MESSAGE`.
 *
 * @module @yf-river/dsh-memory-monitor/notifier
 */

import { execFile } from 'node:child_process'

/** Default minimum interval between repeat notifications for the same level. */
export const DEFAULT_NOTIFY_COOLDOWN_MS = 30 * 60 * 1000

/** Default upper bound for one delivery attempt. */
export const DEFAULT_NOTIFY_TIMEOUT_MS = 15000

/**
 * Read a boolean configuration field.
 * @param {unknown} value - supplied value.
 * @param {boolean} fallback - value used when absent.
 * @param {string} name - field name for the error.
 * @returns {boolean} the resolved value.
 */
function readBoolean(value, fallback, name) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw new Error(`memory-monitor: config.notify.${name} must be a boolean`)
  return value
}

/**
 * Read a string configuration field.
 * @param {unknown} value - supplied value.
 * @param {string} fallback - value used when absent.
 * @param {string} name - field name for the error.
 * @returns {string} the resolved value.
 */
function readString(value, fallback, name) {
  if (value === undefined) return fallback
  if (typeof value !== 'string') throw new Error(`memory-monitor: config.notify.${name} must be a string`)
  return value.trim()
}

/**
 * Read a finite numeric configuration field.
 * @param {unknown} value - supplied value.
 * @param {number} fallback - value used when absent.
 * @param {string} name - field name for the error.
 * @param {number} minimum - smallest accepted value.
 * @returns {number} the resolved value.
 */
function readNumber(value, fallback, name, minimum) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) {
    throw new Error(`memory-monitor: config.notify.${name} must be a number >= ${String(minimum)}`)
  }
  return value
}

/**
 * Resolve notification settings with defaults applied and fail loud on an
 * enabled channel with no recipient.
 * @param {unknown} raw - the optional `notify` config object.
 * @returns {{ enabled: boolean, channel: 'wecom' | 'command', chatId: string, command: string, cooldownMs: number, timeoutMs: number }} resolved settings.
 */
export function resolveNotifyConfig(raw) {
  const value = raw !== null && typeof raw === 'object' ? raw : {}
  const enabled = readBoolean(value.enabled, false, 'enabled')
  const channel = readString(value.channel, 'wecom', 'channel')
  if (channel !== 'wecom' && channel !== 'command') {
    throw new Error('memory-monitor: config.notify.channel must be "wecom" or "command"')
  }
  const chatId = readString(value.chatId, '', 'chatId')
  const command = readString(value.command, '', 'command')
  const cooldownMs = readNumber(value.cooldownMs, DEFAULT_NOTIFY_COOLDOWN_MS, 'cooldownMs', 0)
  const timeoutMs = readNumber(value.timeoutMs, DEFAULT_NOTIFY_TIMEOUT_MS, 'timeoutMs', 1000)
  if (enabled && channel === 'wecom' && chatId === '') {
    throw new Error('memory-monitor: config.notify.chatId is required for the wecom channel')
  }
  if (enabled && channel === 'command' && command === '') {
    throw new Error('memory-monitor: config.notify.command is required for the command channel')
  }
  return { enabled, channel, chatId, command, cooldownMs, timeoutMs }
}

/**
 * Format a byte count as a short human-readable string.
 * @param {number} bytes - byte count.
 * @returns {string} the formatted value.
 */
function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '—'
  const mib = bytes / (1024 * 1024)
  if (mib >= 1024) return `${(mib / 1024).toFixed(2)} GiB`
  return `${mib.toFixed(1)} MiB`
}

/**
 * Build the markdown alert body for one sample.
 * @param {object} sample - a monitor sample.
 * @param {'warn' | 'critical' | 'recovered' | 'test'} kind - the message kind.
 * @returns {string} markdown text, length-bounded for a chat message.
 */
export function formatAlert(sample, kind) {
  const ratio = sample.heapLimitBytes > 0
    ? `${(sample.heapUsedBytes / sample.heapLimitBytes * 100).toFixed(1)}%`
    : '?'
  const heading = kind === 'critical'
    ? 'DSH 内存监控：**临界**'
    : kind === 'warn'
      ? 'DSH 内存监控：**偏高**'
      : kind === 'recovered'
        ? 'DSH 内存监控：**已恢复**'
        : 'DSH 内存监控：测试通知'
  const lines = [
    heading,
    `时间：${new Date(sample.timestamp).toLocaleString('zh-CN', { hour12: false })}`,
    `Host 堆：${formatBytes(sample.heapUsedBytes)} / ${formatBytes(sample.heapLimitBytes)}（${ratio}）`,
    `Host 常驻：${formatBytes(sample.rssBytes)}`,
  ]
  if (sample.cgroupCurrentBytes !== undefined) {
    lines.push(`服务总内存：${formatBytes(sample.cgroupCurrentBytes)}（峰值 ${formatBytes(sample.cgroupPeakBytes)}）`)
  }
  if (sample.childrenCount !== undefined) {
    lines.push(`子进程：${String(sample.childrenCount)} 个，合计 ${formatBytes(sample.childrenRssBytes)}`)
  }
  lines.push(`PID ${String(sample.pid ?? '—')}，已运行 ${String(sample.uptimeSeconds ?? '—')} 秒`)
  if (kind === 'warn' || kind === 'critical') {
    lines.push('处理：打开 DSH 设置 → 内存监控查看趋势；必要时用「重启服务」释放内存，或检查子进程是否异常增长。')
  }
  if (kind === 'test') lines.push('这是手动触发的测试通知，内存状态正常。')
  return lines.join('\n')
}

/**
 * Run `wecom-cli message aibot send` with a markdown payload.
 * @param {string} chatId - target user or group chat id.
 * @param {string} markdown - message text.
 * @param {number} timeoutMs - execution bound.
 * @returns {Promise<{ ok: boolean, detail: string }>} delivery result.
 */
function sendWecom(chatId, markdown, timeoutMs) {
  const payload = JSON.stringify({
    chat_id: chatId,
    msg_type: 'markdown',
    markdown: { content: markdown },
  })
  return runCommand('wecom-cli', ['message', 'aibot', 'send', '--json', payload], timeoutMs)
}

/**
 * Run a generic command with the alert text in the environment.
 * @param {string} command - shell command line.
 * @param {string} markdown - message text.
 * @param {number} timeoutMs - execution bound.
 * @returns {Promise<{ ok: boolean, detail: string }>} delivery result.
 */
function sendCommand(command, markdown, timeoutMs) {
  return runCommand('/bin/sh', ['-c', command], timeoutMs, { DSH_ALERT_MESSAGE: markdown })
}

/**
 * Execute one child process and summarize its result.
 * @param {string} file - executable path.
 * @param {string[]} args - argument list.
 * @param {number} timeoutMs - execution bound.
 * @param {Record<string, string>} [extraEnv] - additional environment entries.
 * @returns {Promise<{ ok: boolean, detail: string }>} execution result.
 */
function runCommand(file, args, timeoutMs, extraEnv = {}) {
  return new Promise((resolve) => {
    execFile(file, args, {
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, ...extraEnv },
    }, (error, stdout, stderr) => {
      if (error !== null) {
        const detail = String(stderr || stdout || error.message || error).trim().slice(0, 300)
        resolve({ ok: false, detail })
        return
      }
      resolve({ ok: true, detail: String(stdout || '').trim().slice(0, 200) })
    })
  })
}

/**
 * Create the notifier that turns monitor status samples into external alerts.
 * @param {{
 *   config?: object,
 *   now?: () => number,
 *   exec?: (channel: 'wecom' | 'command', target: string, markdown: string, timeoutMs: number) => Promise<{ ok: boolean, detail: string }>,
 *   logger?: { info?: (message: string) => void, warn?: (message: string) => void },
 * }} options - injectable delivery for tests.
 * @returns {{ observe: (sample: object) => Promise<object>, sendTest: () => Promise<object>, config: object }} the notifier.
 */
export function createNotifier(options = {}) {
  const config = resolveNotifyConfig(options.config)
  const now = options.now ?? (() => Date.now())
  const logger = options.logger
  const deliver = options.exec ?? defaultExec
  let lastLevel = 'ok'
  let lastNotifiedAt = 0

  /**
   * Deliver one alert and record the outcome.
   * @param {string} kind - warn, critical, recovered, or test.
   * @param {object} sample - the sample that produced it.
   * @returns {Promise<object>} delivery outcome.
   */
  async function send(kind, sample) {
    const markdown = formatAlert(sample, kind)
    const target = config.channel === 'wecom' ? config.chatId : config.command
    let result
    try {
      result = await deliver(config.channel, target, markdown, config.timeoutMs)
    } catch (error) {
      result = { ok: false, detail: String(error) }
    }
    lastNotifiedAt = now()
    if (result.ok) {
      logger?.info?.(`memory-monitor: notification sent (${kind}) via ${config.channel}`)
    } else {
      logger?.warn?.(`memory-monitor: notification failed (${kind}) via ${config.channel}: ${result.detail}`)
    }
    return { kind, ok: result.ok, detail: result.detail, channel: config.channel }
  }

  /**
   * Observe one sample: notify on level transition, and re-notify a persistent
   * warn/critical state only after the cooldown.
   * @param {object} sample - a fresh monitor sample.
   * @returns {Promise<object>} decision and outcome.
   */
  async function observe(sample) {
    if (!config.enabled) return { skipped: 'disabled' }
    if (sample.status === 'ok') {
      if (lastLevel === 'ok') return { skipped: 'ok' }
      lastLevel = 'ok'
      return send('recovered', sample)
    }
    if (sample.status === lastLevel && now() - lastNotifiedAt < config.cooldownMs) {
      return { skipped: 'cooldown' }
    }
    lastLevel = sample.status
    return send(sample.status, sample)
  }

  /**
   * Send a test notification regardless of state or cooldown.
   * @param {object} [sample] - an optional recent sample to report.
   * @returns {Promise<object>} delivery outcome.
   */
  async function sendTest(sample) {
    if (!config.enabled) return { skipped: 'disabled' }
    const subject = sample ?? {
      timestamp: now(),
      pid: process.pid,
      uptimeSeconds: Math.round(process.uptime()),
      heapUsedBytes: 0,
      heapLimitBytes: 0,
      rssBytes: 0,
    }
    return send('test', subject)
  }

  return { observe, sendTest, config }
}

/**
 * Default delivery: WeCom bot or arbitrary command.
 * @param {'wecom' | 'command'} channel - selected channel.
 * @param {string} target - chat id or command line.
 * @param {string} markdown - message text.
 * @param {number} timeoutMs - execution bound.
 * @returns {Promise<{ ok: boolean, detail: string }>} delivery result.
 */
function defaultExec(channel, target, markdown, timeoutMs) {
  if (channel === 'wecom') return sendWecom(target, markdown, timeoutMs)
  return sendCommand(target, markdown, timeoutMs)
}
