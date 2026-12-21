/**
 * Automatic sealing policy for very long live Sessions.
 *
 * One periodic scan (plus an idle check whenever an Agent stops) looks at the
 * physical size of each live Session's stored log. A Session over the threshold
 * is sealed with the ordinary seal operation, and once a seal succeeds the
 * process may exit for its supervisor to relaunch it, which releases the heap
 * held by the replaced volume.
 *
 * A Session with active work is never sealed or interrupted: running turns,
 * queued input, and active goals defer both the seal and the restart.
 *
 * @module @yf-river/dsh-session-seal/auto-seal
 */

/** Default physical log threshold: 8 MiB of compressed JSONL. */
export const DEFAULT_THRESHOLD_BYTES = 8 * 1024 * 1024

/** Default delay between background scans. */
export const DEFAULT_SCAN_INTERVAL_MS = 60 * 1000

/** Default wait after a seal before requesting a restart. */
export const DEFAULT_RESTART_DELAY_MS = 5000

/** Default wait before re-checking an active process for a deferred restart. */
export const DEFAULT_RESTART_RETRY_MS = 5000

/** Default minimum interval between attempts for one Session. */
export const DEFAULT_COOLDOWN_MS = 10 * 60 * 1000

/**
 * Read a boolean configuration field.
 * @param {unknown} value - the supplied value.
 * @param {boolean} fallback - value used when absent.
 * @param {string} name - field name for the error.
 * @returns {boolean} the resolved value.
 */
function readBoolean(value, fallback, name) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw new Error(`session-seal: config.${name} must be a boolean`)
  return value
}

/**
 * Read a non-negative numeric configuration field.
 * @param {unknown} value - the supplied value.
 * @param {number} fallback - value used when absent.
 * @param {string} name - field name for the error.
 * @param {number} minimum - smallest accepted value.
 * @returns {number} the resolved value.
 */
function readNumber(value, fallback, name, minimum) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) {
    throw new Error(`session-seal: config.${name} must be a number >= ${String(minimum)}`)
  }
  return value
}

/**
 * Resolve the plugin configuration with defaults applied.
 * @param {unknown} config - the plugin configuration object.
 * @returns {{ enabled: boolean, thresholdBytes: number, scanIntervalMs: number, restartAfterSeal: boolean, restartDelayMs: number, restartRetryMs: number, cooldownMs: number }} resolved configuration.
 */
export function resolveAutoConfig(config) {
  const raw = config !== null && typeof config === 'object' ? config : {}
  return {
    enabled: readBoolean(raw.autoSeal, false, 'autoSeal'),
    thresholdBytes: readNumber(raw.thresholdBytes, DEFAULT_THRESHOLD_BYTES, 'thresholdBytes', 1),
    scanIntervalMs: readNumber(raw.scanIntervalMs, DEFAULT_SCAN_INTERVAL_MS, 'scanIntervalMs', 1000),
    restartAfterSeal: readBoolean(raw.restartAfterSeal, true, 'restartAfterSeal'),
    restartDelayMs: readNumber(raw.restartDelayMs, DEFAULT_RESTART_DELAY_MS, 'restartDelayMs', 0),
    restartRetryMs: readNumber(raw.restartRetryMs, DEFAULT_RESTART_RETRY_MS, 'restartRetryMs', 100),
    cooldownMs: readNumber(raw.cooldownMs, DEFAULT_COOLDOWN_MS, 'cooldownMs', 0),
  }
}

/**
 * Whether a persisted Session snapshot is large enough to seal.
 * @param {{ sizeBytes?: number } | undefined} stat - the persistence observation.
 * @param {number} thresholdBytes - configured physical log threshold.
 * @returns {boolean} true when a materialized artifact reaches the threshold.
 */
export function qualifiesBySize(stat, thresholdBytes) {
  return typeof stat?.sizeBytes === 'number' && stat.sizeBytes >= thresholdBytes
}

/**
 * How many input messages wait behind or within the Agent's current turn.
 * @param {object} agent - a live Agent.
 * @returns {number} the queued message count.
 */
export function queuedInputCount(agent) {
  try {
    const nextTurn = agent?.inbox?.nextTurn
    const nextStep = agent?.inbox?.nextStep
    return (Array.isArray(nextTurn) ? nextTurn.length : 0) + (Array.isArray(nextStep) ? nextStep.length : 0)
  } catch {
    return 0
  }
}

/**
 * Whether the Agent holds a goal in the active phase.
 * @param {object | undefined} goals - the goal service, when mounted.
 * @param {object} agent - a live Agent.
 * @returns {boolean} true for an active goal.
 */
export function hasActiveGoal(goals, agent) {
  if (goals === undefined || goals === null) return false
  try {
    const goal = typeof goals.get === 'function' ? goals.get(agent) : undefined
    return goal?.phase === 'active'
  } catch {
    return false
  }
}

/**
 * Describe the work that makes an Agent unsafe to interrupt.
 * @param {object} agent - a live Agent.
 * @param {object | undefined} goals - the goal service, when mounted.
 * @returns {{ active: boolean, running: boolean, queued: number, goal: boolean }} the observed work.
 */
export function activeWork(agent, goals) {
  const running = agent?.status === 'running'
  const queued = queuedInputCount(agent)
  const goal = hasActiveGoal(goals, agent)
  return { active: running || queued > 0 || goal, running, queued, goal }
}

/**
 * Detect the process supervisor that can relaunch an exited Host.
 * @param {Record<string, string | undefined>} env - the process environment.
 * @returns {'systemd' | 'pm2' | undefined} the detected supervisor.
 */
export function supervisorOf(env = process.env) {
  if (typeof env.INVOCATION_ID === 'string' && env.INVOCATION_ID !== '') return 'systemd'
  if (typeof env.PM2_HOME === 'string' && env.PM2_HOME !== '') return 'pm2'
  return undefined
}

/**
 * Create the automatic seal controller.
 *
 * The controller only observes live Sessions. A stored Session that is not live
 * is not consuming process memory, and scanning every stored log on disk would
 * decompress large artifacts for no benefit. Once such a Session is opened it
 * becomes live and enters the normal scan.
 * @param {{
 *   ctx: object,
 *   seal: (sessionId: string, options?: object) => Promise<object>,
 *   config: ReturnType<typeof resolveAutoConfig>,
 *   now?: () => number,
 *   env?: Record<string, string | undefined>,
 *   logger?: { info?: Function, warn?: Function },
 *   requestRestart?: () => Promise<object>,
 * }} options - the Host context, seal operation, resolved configuration, and optional restart fallback.
 * @returns {{ start: () => void, dispose: () => void, scan: () => Promise<object[]>, checkSession: (sessionId: string) => Promise<object>, attemptRestart: () => Promise<object> }} the controller.
 */
export function createAutoSealer({ ctx, seal, config, now = () => Date.now(), env = process.env, logger = ctx?.logger, requestRestart }) {
  const attempts = new Map()
  const inFlight = new Set()
  let timer
  let restartTimer
  let scanning = false
  let restarting = false
  let restartWanted = false
  let deferLogged = false
  let disposed = false

  /**
   * The Workspace archive set, when the registry is mounted.
   * @returns {Set<string>} archived Session ids.
   */
  function archivedIds() {
    const registry = ctx.get?.('workspaceRegistry')
    const ids = registry?.archivedSessionIds
    return new Set(Array.isArray(ids) ? ids : [])
  }

  /**
   * Whether a Session is still inside its cooldown window.
   * @param {string} sessionId - the Session id.
   * @returns {boolean} true while a previous attempt suppresses another.
   */
  function coolingDown(sessionId) {
    const at = attempts.get(sessionId)
    return at !== undefined && now() - at < config.cooldownMs
  }

  /**
   * Describe every live Agent that currently has active work.
   * @returns {{ sessionId: string, running: boolean, queued: number, goal: boolean }[]} the active Agents.
   */
  function activeAgents() {
    const agents = ctx.get?.('agents')
    const goals = ctx.get?.('goals')
    const list = typeof agents?.list === 'function' ? agents.list() : []
    const active = []
    for (const agent of list) {
      const work = activeWork(agent, goals)
      if (!work.active) continue
      active.push({ sessionId: agent.id, running: work.running, queued: work.queued, goal: work.goal })
    }
    return active
  }

  /**
   * Request one restart after the configured delay. Additional seals share the
   * pending restart instead of extending it.
   */
  function scheduleRestart() {
    restartWanted = true
    if (disposed || restartTimer !== undefined || restarting) return
    restartTimer = setTimeout(() => {
      restartTimer = undefined
      void attemptRestart()
    }, config.restartDelayMs)
    restartTimer.unref?.()
  }

  /**
   * Re-check an active process after the configured retry interval.
   */
  function deferRestart() {
    if (disposed || restartTimer !== undefined) return
    restartTimer = setTimeout(() => {
      restartTimer = undefined
      void attemptRestart()
    }, config.restartRetryMs)
    restartTimer.unref?.()
  }

  /**
   * Exit the process through its launcher when no live work can be lost.
   * @returns {Promise<{ outcome: string, active?: object[] }>} what the attempt decided.
   */
  async function attemptRestart() {
    if (disposed || restarting) return { outcome: 'stopped' }
    const supervisor = supervisorOf(env)
    if (supervisor === undefined) {
      restartWanted = false
      logger?.warn?.('session-seal: auto restart skipped: no supervisor (systemd or pm2)')
      return { outcome: 'no-supervisor' }
    }
    const active = activeAgents()
    if (active.length > 0 || inFlight.size > 0 || scanning) {
      if (!deferLogged) {
        deferLogged = true
        logger?.info?.(`session-seal: restart deferred while ${String(active.length)} agent(s) have active work`)
      }
      deferRestart()
      return { outcome: 'deferred', active }
    }
    deferLogged = false
    // One restart entry point: when the restart-control service is mounted,
    // ask it so the snapshot always happens before the exit. Fall back to the
    // launcher's exit for hosts without that plugin.
    const control = ctx.get?.('restartControl')
    if (control !== undefined && typeof control.requestRestart === 'function') {
      const outcome = control.requestRestart('session-seal')
      if (!outcome?.ok) {
        restartWanted = false
        logger?.warn?.(`session-seal: auto restart skipped: ${String(outcome?.error)}`)
        return { outcome: 'no-exit' }
      }
      restarting = true
      logger?.info?.(`session-seal: restarting through ${String(supervisor)} after automatic seal`)
      return { outcome: 'restarting' }
    }
    const appExit = ctx.get?.('appExit')
    const exit = typeof appExit === 'function'
      ? appExit
      : typeof appExit?.exit === 'function' ? appExit.exit.bind(appExit) : undefined
    if (exit === undefined) {
      // The web profile has no launcher appExit; when restart-button is disabled
      // the wrapper can still schedule a supervised restart outside the cgroup.
      if (typeof requestRestart === 'function') {
        const outcome = await requestRestart()
        if (outcome?.ok) {
          restarting = true
          logger?.info?.(`session-seal: restarting through ${String(supervisor)} after automatic seal (fallback)`)
          return { outcome: 'restarting' }
        }
      }
      restartWanted = false
      logger?.warn?.('session-seal: auto restart skipped: the launcher provides no appExit')
      return { outcome: 'no-exit' }
    }
    restarting = true
    logger?.info?.(`session-seal: restarting through ${String(supervisor)} after automatic seal`)
    exit(0)
    return { outcome: 'restarting' }
  }

  /**
   * Inspect one live Session and seal it when it crosses the threshold.
   * @param {string} sessionId - the Session id to inspect.
   * @returns {Promise<object>} the decision taken for this Session.
   */
  async function checkSession(sessionId) {
    if (disposed) return { outcome: 'stopped' }
    if (restarting) return { outcome: 'restart-pending' }
    if (inFlight.has(sessionId)) return { outcome: 'in-flight' }
    const session = ctx.get?.('sessions')?.get?.(sessionId)
    if (session === undefined) return { outcome: 'not-live' }
    if (archivedIds().has(sessionId)) return { outcome: 'archived' }
    if (session.header?.origin !== undefined) return { outcome: 'not-ordinary' }
    if (coolingDown(sessionId)) return { outcome: 'cooldown' }
    const agents = ctx.get?.('agents')
    const goals = ctx.get?.('goals')
    const agent = agents?.get?.(sessionId)
    if (agent !== undefined && activeWork(agent, goals).active) return { outcome: 'busy' }

    inFlight.add(sessionId)
    try {
      try {
        await ctx.get?.('sessions')?.flush?.(session)
      } catch (error) {
        logger?.warn?.(`session-seal: flush before auto seal failed for "${String(sessionId)}": ${String(error)}`)
      }
      let stat
      try {
        stat = await ctx.get?.('sessionPersistence')?.stat?.(sessionId)
      } catch (error) {
        logger?.warn?.(`session-seal: stat before auto seal failed for "${String(sessionId)}": ${String(error)}`)
        return { outcome: 'failed', error }
      }
      if (!qualifiesBySize(stat, config.thresholdBytes)) return { outcome: 'below-threshold' }
      const currentAgent = ctx.get?.('agents')?.get?.(sessionId)
      if (currentAgent !== undefined && activeWork(currentAgent, ctx.get?.('goals')).active) {
        return { outcome: 'busy' }
      }
      try {
        const report = await seal(sessionId)
        attempts.set(sessionId, now())
        const mib = typeof stat.sizeBytes === 'number' ? (stat.sizeBytes / (1024 * 1024)).toFixed(1) : '?'
        logger?.info?.(`session-seal: auto sealed "${String(sessionId)}" (${String(mib)} MiB) into "${String(report.newSessionId)}"`)
        if (config.restartAfterSeal) scheduleRestart()
        return { outcome: 'sealed', newSessionId: report.newSessionId, report }
      } catch (error) {
        attempts.set(sessionId, now())
        const code = error?.code
        if (code === 'NO_COMPACTION' || code === 'NO_CHECKPOINT' || code === 'NOTHING_TO_SEAL' || code === 'NOT_FOUND') {
          logger?.info?.(`session-seal: auto seal skipped "${String(sessionId)}" (${String(code)})`)
        } else {
          logger?.warn?.(`session-seal: auto seal failed for "${String(sessionId)}": ${String(error)}`)
        }
        return { outcome: 'failed', code, error }
      }
    } finally {
      inFlight.delete(sessionId)
    }
  }

  /**
   * Scan every live Session once, sequentially.
   * @returns {Promise<object[]>} one result per inspected live Session.
   */
  async function scan() {
    if (disposed || scanning || restartWanted || restarting) return []
    scanning = true
    const results = []
    try {
      const sessions = typeof ctx.get?.('sessions')?.list === 'function' ? ctx.get('sessions').list() : []
      for (const session of sessions) {
        if (disposed || restarting || restartWanted) break
        const id = session?.id
        if (typeof id !== 'string' || id === '') continue
        try {
          results.push({ sessionId: id, ...(await checkSession(id)) })
        } catch (error) {
          logger?.warn?.(`session-seal: auto seal check failed for "${String(id)}": ${String(error)}`)
          results.push({ sessionId: id, outcome: 'failed', error })
        }
      }
    } finally {
      scanning = false
    }
    return results
  }

  /**
   * Begin periodic scanning after the application is ready.
   */
  function start() {
    if (!config.enabled || disposed || timer !== undefined) return
    const begin = () => {
      if (disposed || timer !== undefined) return
      void scan()
      timer = setInterval(() => { void scan() }, config.scanIntervalMs)
      timer.unref?.()
    }
    const ready = ctx.get?.('appReady')
    if (ready !== undefined && typeof ready.onReady === 'function') ready.onReady(begin)
    else begin()
  }

  /**
   * Stop timers and prevent further automatic work.
   */
  function dispose() {
    disposed = true
    restartWanted = false
    if (timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
    if (restartTimer !== undefined) {
      clearTimeout(restartTimer)
      restartTimer = undefined
    }
  }

  return { start, dispose, scan, checkSession, attemptRestart, activeAgents }
}
