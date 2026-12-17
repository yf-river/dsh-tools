/**
 * Email delivery for profile preset drift alerts.
 *
 * The guard checks the profile against shipped templates and pushes a message
 * to the operator when a preset starts drifting. Delivery goes through the
 * authenticated WeCom CLI mail service, or through an arbitrary command that
 * receives the subject and body in the environment.
 *
 * @module @yf-river/dsh-profile-guard/notifier
 */

import { execFile } from 'node:child_process'

/** Default minimum interval between repeat mail for the same problem set. */
export const DEFAULT_REPEAT_MS = 24 * 60 * 60 * 1000

/** Default upper bound for one delivery attempt. */
export const DEFAULT_NOTIFY_TIMEOUT_MS = 30000

function readBoolean(value, fallback, name) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw new Error(`profile-guard: config.notify.${name} must be a boolean`)
  return value
}

function readString(value, fallback, name) {
  if (value === undefined) return fallback
  if (typeof value !== 'string') throw new Error(`profile-guard: config.notify.${name} must be a string`)
  return value.trim()
}

function readNumber(value, fallback, name, minimum) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) {
    throw new Error(`profile-guard: config.notify.${name} must be a number >= ${String(minimum)}`)
  }
  return value
}

/**
 * Resolve notification settings with defaults applied and fail loud on an
 * enabled channel with no recipient.
 * @param {unknown} raw - the optional `notify` config object.
 * @returns {{ enabled: boolean, channel: 'wecom-mail' | 'command', to: string[], command: string, repeatMs: number, timeoutMs: number }} resolved settings.
 */
export function resolveNotifyConfig(raw) {
  const value = raw !== null && typeof raw === 'object' ? raw : {}
  const enabled = readBoolean(value.enabled, false, 'enabled')
  const channel = readString(value.channel, 'wecom-mail', 'channel')
  if (channel !== 'wecom-mail' && channel !== 'command') {
    throw new Error('profile-guard: config.notify.channel must be "wecom-mail" or "command"')
  }
  let to = []
  if (value.to !== undefined) {
    if (!Array.isArray(value.to) || value.to.some(item => typeof item !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(item))) {
      throw new Error('profile-guard: config.notify.to must be an array of email addresses')
    }
    to = value.to.map(item => item.trim())
  }
  const command = readString(value.command, '', 'command')
  const repeatMs = readNumber(value.repeatMs, DEFAULT_REPEAT_MS, 'repeatMs', 0)
  const timeoutMs = readNumber(value.timeoutMs, DEFAULT_NOTIFY_TIMEOUT_MS, 'timeoutMs', 1000)
  if (enabled && channel === 'wecom-mail' && to.length === 0) {
    throw new Error('profile-guard: config.notify.to is required for the wecom-mail channel')
  }
  if (enabled && channel === 'command' && command === '') {
    throw new Error('profile-guard: config.notify.command is required for the command channel')
  }
  return { enabled, channel, to, command, repeatMs, timeoutMs }
}

/**
 * Build a stable signature for the current problem set.
 * @param {{ problems: Array<object> }} report - checker report.
 * @returns {string} signature text.
 */
export function problemSignature(report) {
  return JSON.stringify((report?.problems ?? []).map(problem => ({
    preset: problem.preset,
    missing: problem.missing,
    renamed: problem.renamed,
    configDrift: problem.configDrift,
    extra: problem.extra,
  })))
}

/**
 * Format a subject and markdown body for a report state.
 * @param {'alert' | 'recovered' | 'test'} kind - message kind.
 * @param {object} report - checker report.
 * @param {string} profileDir - profile directory.
 * @param {number} now - timestamp.
 * @returns {{ subject: string, body: string }} email content.
 */
export function formatMessage(kind, report, profileDir, now = Date.now()) {
  const time = new Date(now).toLocaleString('zh-CN', { hour12: false })
  if (kind === 'recovered') {
    return {
      subject: '[DSH] Profile preset 配置已恢复',
      body: [
        'DSH profile preset 体检恢复正常。',
        '',
        `时间：${time}`,
        `Profile：${profileDir}`,
        `检查 preset：${String(report?.checked ?? 0)} 个，未发现问题。`,
      ].join('\n'),
    }
  }
  if (kind === 'test') {
    return {
      subject: '[DSH] Profile preset 体检测试邮件',
      body: [
        '这是一封测试邮件，说明 profile preset 体检的邮件通道可以送达。',
        '',
        `时间：${time}`,
        `Profile：${profileDir}`,
        `本次检查 preset：${String(report?.checked ?? 0)} 个，当前问题：${String(report?.problems?.length ?? 0)} 个。`,
      ].join('\n'),
    }
  }
  const problems = report?.problems ?? []
  const lines = [
    'DSH profile preset 体检发现问题。',
    '',
    `时间：${time}`,
    `Profile：${profileDir}`,
    `检查 preset：${String(report?.checked ?? 0)} 个`,
    '',
  ]
  for (const problem of problems) {
    const parts = []
    if (problem.missing.length > 0) parts.push(`缺失行：${problem.missing.join('、')}`)
    if (problem.renamed.length > 0) parts.push(`包名不一致：${problem.renamed.join('；')}`)
    if (problem.configDrift.length > 0) parts.push(`配置项缺失：${problem.configDrift.join('；')}`)
    if (problem.extra.length > 0) parts.push(`多余行：${problem.extra.join('、')}`)
    lines.push(`- ${problem.preset}：${parts.join(' | ')}`)
  }
  lines.push(
    '',
    '影响：保存的 preset 会整块覆盖内置模板；缺少 tool-registry-ptc 等关键行时，preset 会静默退回其它工具模式。',
    '处理：对照内置模板补齐缺失行和包名，或从备份恢复；修改后重开新会话验证。',
  )
  return { subject: `[DSH] Profile preset 配置异常：${String(problems.length)} 个 preset 与内置模板不一致`, body: lines.join('\n') }
}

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

function defaultExec(channel, target, subject, body, timeoutMs) {
  if (channel === 'wecom-mail') {
    return runCommand('wecom-cli', [
      'mail', 'send',
      '--to', JSON.stringify({ emails: target }),
      '--subject', subject,
      '--content', body,
      '--content-type', 'markdown',
    ], timeoutMs)
  }
  return runCommand('/bin/sh', ['-c', target], timeoutMs, { DSH_ALERT_SUBJECT: subject, DSH_ALERT_MESSAGE: body })
}

/**
 * Create the notifier that turns guard reports into emails.
 * @param {{
 *   config?: object,
 *   now?: () => number,
 *   state?: { signature?: string, lastNotifiedAt?: number },
 *   saveState?: (state: object) => void,
 *   exec?: (channel: string, target: string | string[], subject: string, body: string, timeoutMs: number) => Promise<{ ok: boolean, detail: string }>,
 *   logger?: { info?: (message: string) => void, warn?: (message: string) => void },
 * }} options - injectable delivery for tests.
 * @returns {{ observe: (report: object, profileDir: string) => Promise<object>, sendTest: (report: object, profileDir: string) => Promise<object>, config: object }} the notifier.
 */
export function createNotifier(options = {}) {
  const config = resolveNotifyConfig(options.config)
  const now = options.now ?? (() => Date.now())
  const logger = options.logger
  const deliver = options.exec ?? defaultExec
  const state = options.state ?? {}
  const saveState = options.saveState ?? (() => {})

  async function send(kind, report, profileDir) {
    const { subject, body } = formatMessage(kind, report, profileDir, now())
    const target = config.channel === 'wecom-mail' ? config.to : config.command
    let result
    try {
      result = await deliver(config.channel, target, subject, body, config.timeoutMs)
    } catch (error) {
      result = { ok: false, detail: String(error) }
    }
    if (result.ok) logger?.info?.(`profile-guard: notification sent (${kind}) via ${config.channel}`)
    else logger?.warn?.(`profile-guard: notification failed (${kind}) via ${config.channel}: ${result.detail}`)
    return { kind, ok: result.ok, detail: result.detail, channel: config.channel }
  }

  /**
   * Observe one report: email on a new problem set, repeat after repeatMs,
   * and send a recovery email when a previously reported problem clears.
   * @param {object} report - fresh checker report.
   * @param {string} profileDir - checked profile directory.
   * @returns {Promise<object>} decision and outcome.
   */
  async function observe(report, profileDir) {
    if (!config.enabled) return { skipped: 'disabled' }
    const signature = problemSignature(report)
    if (report.problems.length === 0) {
      if (state.signature === undefined || state.signature === '[]') {
        state.signature = '[]'
        return { skipped: 'ok' }
      }
      state.signature = '[]'
      state.lastNotifiedAt = now()
      saveState(state)
      return send('recovered', report, profileDir)
    }
    if (state.signature === signature && now() - (state.lastNotifiedAt ?? 0) < config.repeatMs) {
      return { skipped: 'repeat-cooldown' }
    }
    state.signature = signature
    state.lastNotifiedAt = now()
    saveState(state)
    return send('alert', report, profileDir)
  }

  async function sendTest(report, profileDir) {
    if (!config.enabled) return { skipped: 'disabled' }
    return send('test', report, profileDir)
  }

  return { observe, sendTest, config }
}
