/**
 * Restart button, node half.
 *
 * Exposes one authenticated route that asks the process to exit, and lets the
 * supervisor (systemd) bring it back. This half never restarts anything itself:
 * a process cannot reliably restart itself, and one that exits without a
 * supervisor is simply gone.
 *
 * Preconditions this relies on:
 * - A supervisor with `Restart=always` owns the process (dsh-web.service).
 * - Session state is persisted, so an exit loses no conversation data.
 * If either is untrue the button degrades into a stop button, which is why the
 * route reports the supervisor state before accepting a request.
 *
 * ## Resuming work across the restart
 *
 * A restart closes any running Turn as `interrupted`; that Turn cannot be
 * replayed. What survives is the durable goal. Before exiting, this half writes
 * a snapshot of every Session that was running a Turn, holding an active goal,
 * or holding input queued behind a Turn. After the next start it reopens those
 * Sessions, re-arms the goals that the resume edge left disarmed, queues one
 * notice when a Turn was actually cut so the model re-reads the workspace before
 * continuing, and puts queued input back in its original order.
 *
 * Queued input is part of the snapshot because disposal clears the inbox: a
 * prompt queued behind a running Turn is otherwise dropped by the restart.
 *
 * The resumed set is never implicit: `config.sessions` whitelists exact Session
 * ids or `prefix*` patterns. An empty list records the snapshot and resumes
 * nothing, so a restart never silently authorizes work the user did not name.
 *
 * @module @yf-river/dsh-restart-button
 */
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Route path; the client half posts here. */
const PATH = '/plugin/restart/request'

/** Largest POST body accepted on the restart route, in bytes. */
const BODY_LIMIT = 4096

/**
 * Read a small JSON body from a request.
 * @param req - incoming request.
 * @returns the parsed object, or undefined when the body is empty or unreadable.
 */
async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > BODY_LIMIT) return undefined
    chunks.push(chunk)
  }
  if (chunks.length === 0) return undefined
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return value !== null && typeof value === 'object' ? value : undefined
  } catch {
    return undefined
  }
}

/** Resolved configuration with defaults applied. */
function resolveConfig(config) {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
    ? process.env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
  const sessions = Array.isArray(config?.sessions)
    ? config.sessions.filter(rule => typeof rule === 'string' && rule.trim() !== '').map(rule => rule.trim())
    : []
  return {
    /**
     * Session ids, or `prefix*` patterns, whose interrupted work may resume.
     * Empty disables resuming entirely.
     */
    sessions,
    /** Where the snapshot and its processed archives live. */
    dir: typeof config?.dir === 'string' && config.dir.trim() !== ''
      ? config.dir.trim()
      : join(home, 'storages', 'restart-resume'),
    /** Delay after readiness before resolving Sessions, in milliseconds. */
    startDelayMs: Number.isFinite(config?.startDelayMs) ? Math.max(0, config.startDelayMs) : 4000,
    /** A snapshot older than this is archived and ignored, in milliseconds. */
    maxAgeMs: Number.isFinite(config?.maxAgeMs) ? Math.max(0, config.maxAgeMs) : 30 * 60 * 1000,
    /** How many processed archives to keep. */
    keepArchives: Number.isFinite(config?.keepArchives) ? Math.max(1, config.keepArchives) : 20,
    /** A previous process that ran shorter than this counts as a crash-loop risk, in milliseconds. */
    minUptimeMs: Number.isFinite(config?.minUptimeMs) ? Math.max(0, config.minUptimeMs) : 60_000,
    /** Policy for a previous process that stopped before minUptimeMs: ask (default) or resume. */
    crashPolicy: config?.crashPolicy === 'resume' ? 'resume' : 'ask',
    /** Consecutive automatic continuations allowed after an infrastructure interruption (0 disables). */
    maxAutoContinues: Number.isFinite(config?.maxAutoContinues) ? Math.max(0, Math.floor(config.maxAutoContinues)) : 3,
    /** Delay before retrying a turn whose provider call was aborted, in milliseconds. */
    autoContinueDelayMs: Number.isFinite(config?.autoContinueDelayMs) ? Math.max(0, config.autoContinueDelayMs) : 1000,
    /** How long to wait for the aborted route to return before giving up, in milliseconds. */
    autoContinueMaxWaitMs: Number.isFinite(config?.autoContinueMaxWaitMs) ? Math.max(0, config.autoContinueMaxWaitMs) : 30_000,
  }
}

/** Whether a Session id is whitelisted by an exact id or a `prefix*` rule. */
function whitelisted(rules, sessionId) {
  for (const rule of rules) {
    if (rule.endsWith('*')) {
      if (sessionId.startsWith(rule.slice(0, -1))) return true
    } else if (rule === sessionId) {
      return true
    }
  }
  return false
}

/**
 * Snapshot the input a Session has queued but has not run yet.
 *
 * Disposal clears the inbox with a `canceled` splice, so a queued prompt is
 * durably dropped by the restart itself. The messages are ordinary JSON that
 * already round-tripped the log, so they are copied verbatim and appended back
 * after the next start.
 * @param agent - live Agent whose inbox holds the queue.
 * @returns the pending next-turn messages in queue order.
 */
function queuedInput(agent) {
  try {
    return agent.inbox.nextTurn.map(message => JSON.parse(JSON.stringify(message)))
  } catch {
    // An unreadable projection must not cost the Session its turn snapshot.
    return []
  }
}

/**
 * Collect the Sessions whose work a restart would break.
 *
 * A Session qualifies while it runs a Turn, while it holds a goal in the
 * `active` phase — every live goal is disarmed by the resume edge, so an
 * untouched one would otherwise stall until a human re-armed it — or while it
 * holds queued input the shutdown would discard.
 * @param ctx - Host context carrying the Agent registry and goal service.
 * @returns one record per qualifying Session, in registry order.
 */
function collect(ctx) {
  const agents = ctx.get('agents')
  if (agents === undefined) return []
  const goals = ctx.get('goals')
  const records = []
  for (const agent of agents.list()) {
    const turnOpen = agent.status === 'running'
    let goal
    try {
      goal = goals === undefined ? undefined : goals.get(agent)
    } catch {
      goal = undefined
    }
    const goalActive = goal !== undefined && goal.phase === 'active'
    const queued = queuedInput(agent)
    if (!turnOpen && !goalActive && queued.length === 0) continue
    const pendingAsk = turnOpen ? findPendingAsk(ownEventsOf(agent.session)) : undefined
    records.push({
      sessionId: agent.id,
      turnOpen,
      ...pendingAsk === undefined ? {} : { pendingAsk },
      ...queued.length === 0 ? {} : { queued },
      ...goal === undefined ? {} : {
        goalId: goal.id,
        goalPhase: goal.phase,
        goalRevision: goal.revision,
        roundsStarted: goal.roundsStarted,
        maxGoalRounds: goal.maxGoalRounds,
      },
    })
  }
  return records
}

/**
 * Snapshot the Host's in-memory Session reading records.
 *
 * `@deepseek-ai/dsh-client-ui-session-status` keeps `completedTurn`, `readTurn`,
 * `manualUnread` and `failed` only in process memory: the green "finished, not
 * yet opened" reminder on a Session row is `completedUnread`, derived from
 * `completedTurn > readTurn`. A restart clears those records, so a finished run
 * the user has not opened yet silently loses its reminder. Copy the records
 * verbatim; they are plain JSON.
 * @param ctx - Host context carrying the sessionStatus service.
 * @returns one entry per non-empty reading record.
 */
function collectReading(ctx) {
  const status = ctx.get('sessionStatus')
  const records = status?.records
  if (!(records instanceof Map)) return []
  const out = []
  for (const [sessionId, record] of records) {
    const completedTurn = Number.isInteger(record?.completedTurn) ? record.completedTurn : 0
    const readTurn = Number.isInteger(record?.readTurn) ? record.readTurn : 0
    const manualUnread = record?.manualUnread === true
    const failed = record?.failed === true
    if (completedTurn === 0 && readTurn === 0 && !manualUnread) continue
    out.push({ sessionId, completedTurn, readTurn, manualUnread, failed })
  }
  return out
}

/**
 * Put the reading records back, without touching conversation history.
 *
 * The public `sessionStatus.mark` action cannot express `completedTurn`, so the
 * Host's own record map is restored and published through its `publish` hook.
 * Both are the service's live state, not a copy; when the service is absent or
 * shaped differently the restore is skipped and logged.
 * @param ctx - Host context carrying the sessionStatus service.
 * @param dir - snapshot directory, for the failure journal.
 * @param records - snapshot entries.
 * @returns how many records the service accepted.
 */
function restoreReading(ctx, dir, records) {
  if (!Array.isArray(records) || records.length === 0) return 0
  const status = ctx.get('sessionStatus')
  const map = status?.records
  if (!(map instanceof Map) || typeof status.publish !== 'function') {
    journal(ctx, dir, 'warn', 'sessionStatus reading records are not restorable on this host')
    return 0
  }
  let restored = 0
  for (const entry of records) {
    if (typeof entry?.sessionId !== 'string' || entry.sessionId === '') continue
    // A record already present means this process has newer evidence: a Turn
    // completed, or the user opened or marked the Session after the restart.
    // The snapshot only fills what the restart erased.
    if (map.has(entry.sessionId)) continue
    const record = {
      completedTurn: Number.isInteger(entry.completedTurn) && entry.completedTurn >= 0 ? entry.completedTurn : 0,
      failed: entry.failed === true,
      readTurn: Number.isInteger(entry.readTurn) && entry.readTurn >= 0 ? entry.readTurn : 0,
      manualUnread: entry.manualUnread === true,
    }
    map.set(entry.sessionId, record)
    status.publish(entry.sessionId, record)
    restored += 1
  }
  return restored
}

/**
 * Append one line to the resume journal.
 *
 * `ctx.logger` routes through whatever exporter the deployment composes, and a
 * bare console exporter shows nothing at the default level; the journal is the
 * durable record an operator reads after a restart.
 * @param ctx - Host context, for the optional logger mirror.
 * @param dir - snapshot directory.
 * @param level - severity recorded verbatim.
 * @param message - `%s`-free sentence; arguments are appended as JSON.
 * @param args - values named after the sentence.
 */
function journal(ctx, dir, level, message, ...args) {
  const line = `${new Date().toISOString()} ${level} ${message}${args.length === 0 ? '' : ` ${args.map(value => String(value)).join(' | ')}`}\n`
  try {
    mkdirSync(dir, { recursive: true })
    appendFileSync(join(dir, 'journal.log'), line)
  } catch {
    // The journal is diagnostics; a failure to write it must not block a resume.
  }
  ctx.logger?.info?.(`restart-button: ${message}`, ...args)
}

/** Write the snapshot through a temporary file so a partial write never parses. */
function writeSnapshot(dir, records, reading) {
  const target = join(dir, 'state.json')
  const temporary = `${target}.${process.pid}.tmp`
  mkdirSync(dir, { recursive: true })
  writeFileSync(temporary, `${JSON.stringify({
    createdAt: new Date().toISOString(),
    pid: process.pid,
    sessions: records,
    ...reading.length === 0 ? {} : { reading },
  }, null, 2)}\n`)
  renameSync(temporary, target)
  return target
}

/** Marker file of the turns this process saw open. */
function markersPath(dir) { return join(dir, 'markers.json') }

/** Recovery held for a user decision after an unsettled previous run. */
function pendingPath(dir) { return join(dir, 'pending-decision.json') }

/** Summary of the latest recovery pass. */
function reportPath(dir) { return join(dir, 'last-report.json') }

/** Read one JSON file, returning undefined when absent or unreadable. */
function readJsonFile(path) {
  try {
    if (!existsSync(path)) return undefined
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

/** Write one JSON file through a temporary sibling so a partial write never parses. */
function writeJsonAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`)
  renameSync(temporary, path)
}

/**
 * Read the turn markers written by the previous mount or process.
 * An unreadable or foreign-version file is treated as absent.
 */
function readMarkers(dir) {
  const file = readJsonFile(markersPath(dir))
  if (file === null || typeof file !== 'object' || file.version !== 1) return undefined
  const sessions = {}
  if (file.sessions !== null && typeof file.sessions === 'object') {
    for (const [id, marker] of Object.entries(file.sessions)) {
      if (typeof id === 'string' && id !== '' && marker !== null && typeof marker === 'object') {
        sessions[id] = { ...marker }
      }
    }
  }
  const proc = file.process !== null && typeof file.process === 'object' ? file.process : undefined
  return {
    version: 1,
    process: proc === undefined ? undefined : {
      pid: Number.isInteger(proc.pid) ? proc.pid : undefined,
      startedAt: Number.isFinite(proc.startedAt) ? proc.startedAt : undefined,
      settled: proc.settled === true,
      intentional: proc.intentional === true,
    },
    sessions,
  }
}

/** Persist the marker file. Diagnostics must never break the event feed. */
function writeMarkers(dir, markers) {
  try {
    writeJsonAtomic(markersPath(dir), markers)
  } catch {
    // A marker write failure must not break the turn that emitted the event.
  }
}

/** Whether a Session belongs to a subagent child that never resumes top-level. */
function isSubagentSession(session) {
  return session?.header?.origin === 'subagent'
}

/**
 * Whether a turn ending was caused by host infrastructure rather than the
 * model's work or an explicit user stop: an adapter disposed during a plugin
 * hot reload, or a provider request cancelled by that disposal. User aborts
 * (cause `user`/`parent`/`hook`) return false.
 * @param reason - `turn/end` reason.
 * @returns true when the turn should be continued automatically.
 */
function isInfrastructureInterruption(reason) {
  if (reason === null || typeof reason !== 'object') return false
  if (reason.kind === 'aborted' && reason.reason?.kind === 'disposed') return true
  if (reason.kind === 'error' && reason.error?.code === 'ABORTED') return true
  return false
}

/**
 * Fold one Session event into the turn markers.
 *
 * A marker exists while a Session's latest Turn is open, and stays after a
 * Turn is cancelled by Agent disposal (hot reload / shutdown) so the next
 * mount can see that the Turn was cut even though no snapshot was written.
 * A normal turn/end removes it.
 * @returns whether the marker state changed.
 */
function applySessionEvent(markers, session, event, now) {
  if (markers === undefined || session === undefined || event === undefined) return false
  const type = event?.type
  if (type !== 'turn/start' && type !== 'turn/end' && type !== 'session/title') return false
  if (isSubagentSession(session)) return false
  const sessionId = typeof session.id === 'string' ? session.id : undefined
  if (sessionId === undefined || sessionId === '') return false
  if (type === 'turn/start') {
    const current = markers.sessions[sessionId]
    const next = { ...current ?? {}, since: current?.since ?? now, startedAt: now }
    delete next.interruptedAt
    markers.sessions[sessionId] = next
    return true
  }
  if (type === 'turn/end') {
    const reason = event.data?.reason
    if (isInfrastructureInterruption(reason)) {
      const current = markers.sessions[sessionId] ?? { since: now }
      markers.sessions[sessionId] = { ...current, interruptedAt: now }
      return true
    }
    return delete markers.sessions[sessionId]
  }
  const title = event.data?.title
  if (typeof title !== 'string' || title === '') return false
  const current = markers.sessions[sessionId]
  if (current === undefined || current.title === title) return false
  markers.sessions[sessionId] = { ...current, title }
  return true
}

/** Whether the latest committed Turn of a reopened Session was cut rather than finished. */
function latestTurnInterrupted(agent) {
  let events
  try {
    events = agent?.session?.ownEvents?.()
  } catch {
    return true
  }
  if (!Array.isArray(events)) return true
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'turn/start') return true
    if (event?.type === 'turn/end') {
      const reason = event.data?.reason
      if (reason?.kind === 'interrupted') return true
      if (isInfrastructureInterruption(reason)) return true
      return false
    }
  }
  return true
}

/**
 * Whether the latest committed Turn of a Session was cut by an infrastructure
 * interruption (not by the user or a normal model failure).
 * @param agent - live Agent whose session log is inspected.
 * @returns true only when the latest turn/end reason is an infrastructure interruption.
 */
function latestTurnInfrastructure(agent) {
  let events
  try {
    events = agent?.session?.ownEvents?.()
  } catch {
    return false
  }
  if (!Array.isArray(events)) return false
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'turn/end') return isInfrastructureInterruption(event.data?.reason)
    if (event?.type === 'turn/start') return false
  }
  return false
}

/**
 * Decide whether the previous process stopped too early to auto-resume.
 *
 * A process that exited deliberately (restart route, SIGTERM) is not a crash
 * loop even when it was young: only an unexpected death before the settle
 * interval leaves `settled: false`. A different pid with an unsettled process
 * record is held for a user decision unless crashPolicy is `resume`.
 */
function assessCrashRisk(previousProcess, currentPid, config, now) {
  if (previousProcess === undefined) return { sameProcess: false, risk: false, policy: 'ask' }
  const sameProcess = previousProcess.pid === currentPid
  const minUptimeMs = Number.isFinite(config?.minUptimeMs) ? Math.max(0, config.minUptimeMs) : 60_000
  const policy = config?.crashPolicy === 'resume' ? 'resume' : 'ask'
  if (sameProcess) return { sameProcess: true, risk: false, policy, minUptimeMs, settled: previousProcess.settled === true }
  const ranForMs = Number.isFinite(previousProcess.startedAt) && Number.isFinite(now)
    ? Math.max(0, now - previousProcess.startedAt)
    : undefined
  if (previousProcess.intentional === true) return { sameProcess: false, risk: false, policy, minUptimeMs, ranForMs, reason: 'intentional' }
  if (previousProcess.settled === true) return { sameProcess: false, risk: false, policy, minUptimeMs, ranForMs }
  if (policy === 'resume') return { sameProcess: false, risk: false, policy, minUptimeMs, ranForMs, overridden: true }
  return { sameProcess: false, risk: true, policy, minUptimeMs, ranForMs }
}

/** Build the marker state for a fresh mount, preserving a same-process hot-reload's markers. */
function createMarkersState(previous, { pid, bootTime }) {
  if (previous?.process !== undefined && previous.process.pid === pid) {
    return {
      version: 1,
      process: {
        pid,
        startedAt: previous.process.startedAt ?? bootTime,
        settled: previous.process.settled === true,
        intentional: false,
      },
      sessions: { ...previous.sessions },
    }
  }
  return {
    version: 1,
    process: { pid, startedAt: bootTime, settled: false, intentional: false },
    // Carry open-turn markers over until recovery clears them: a process that
    // dies again before its recovery pass must not lose the evidence.
    sessions: { ...previous?.sessions ?? {} },
  }
}

/** Sessions marked as having had an open Turn, not already covered by the snapshot. */
function markerCandidates(previousSessions, records, maxAgeMs, now = Date.now()) {
  const covered = new Set(records.map(record => record.sessionId))
  const out = []
  for (const [sessionId, marker] of Object.entries(previousSessions ?? {})) {
    if (covered.has(sessionId)) continue
    const since = Number.isFinite(marker?.since) ? marker.since : undefined
    if (since !== undefined && Number.isFinite(maxAgeMs) && now - since > maxAgeMs) continue
    out.push({
      sessionId,
      turnOpen: true,
      source: 'marker',
      ...typeof marker?.title === 'string' && marker.title !== '' ? { title: marker.title } : {},
      ...since === undefined ? {} : { markedAt: new Date(since).toISOString() },
    })
  }
  return out
}

/** Empty recovery report. */
function emptyReport(snapshotPath) {
  return {
    at: new Date().toISOString(),
    trigger: 'startup',
    snapshot: snapshotPath ?? null,
    total: 0,
    resumed: [],
    failed: [],
    skipped: [],
    resumedSessions: {},
    failedSessions: {},
    queuedRestored: 0,
    goalsRearmed: 0,
    readingRestored: 0,
  }
}

/** Derive per-session maps from the list-shaped report so consumers can look up by session id. */
function finalizeReport(report) {
  const resumedSessions = {}
  const failedSessions = {}
  for (const item of Array.isArray(report?.resumed) ? report.resumed : []) {
    if (!item || typeof item.sessionId !== 'string' || item.sessionId === '') continue
    resumedSessions[item.sessionId] = {
      status: 'resumed',
      at: report.at ?? null,
      sessionId: item.sessionId,
      source: item.source ?? 'snapshot',
      noticeQueued: item.noticeQueued === true,
      queuedRestored: Number(item.queuedRestored) || 0,
      goalRearmed: item.goalRearmed === true,
      wasTurnOpen: item.wasTurnOpen === true,
    }
  }
  for (const item of Array.isArray(report?.failed) ? report.failed : []) {
    if (!item || typeof item.sessionId !== 'string' || item.sessionId === '') continue
    failedSessions[item.sessionId] = {
      status: 'failed',
      at: report.at ?? null,
      sessionId: item.sessionId,
      stage: item.stage ?? 'restore',
      error: item.error ?? 'unknown error',
    }
  }
  report.resumedSessions = resumedSessions
  report.failedSessions = failedSessions
  return report
}

/** Compact one-line summary of a recovery report for the journal. */
function reportSummary(report) {
  return [
    `resumed ${String(report.resumed.length)}`,
    `failed ${String(report.failed.length)}`,
    `skipped ${String(report.skipped.length)}`,
    `queued ${String(report.queuedRestored)}`,
    `goals re-armed ${String(report.goalsRearmed)}`,
    `reading ${String(report.readingRestored)}`,
  ].join(' | ')
}

/** Persist the latest recovery report for the status route and settings page. */
function writeReport(dir, report) {
  try {
    if (report !== null && typeof report === 'object') finalizeReport(report)
    writeJsonAtomic(reportPath(dir), report)
  } catch {
    // A report write failure is diagnostics-only.
  }
}

/** Move a claimed snapshot out of the way so a later start cannot replay it. */
function archive(dir, prefix, keep) {
  const from = join(dir, 'state.json')
  if (!existsSync(from)) return undefined
  const stamp = new Date().toISOString().replaceAll(':', '').replaceAll('.', '')
  const to = join(dir, `${prefix}-${stamp}.json`)
  renameSync(from, to)
  const files = readdirSync(dir)
    .filter(name => name.startsWith('processed-') || name.startsWith('stale-') || name.startsWith('held-') || name.startsWith('dismissed-'))
    .map(name => {
      let mtimeMs = 0
      try { mtimeMs = statSync(join(dir, name)).mtimeMs } catch {}
      return { name, mtimeMs }
    })
    .sort((a, b) => a.mtimeMs - b.mtimeMs)
    .map(entry => entry.name)
  for (const name of files.slice(0, Math.max(0, files.length - keep))) {
    try {
      rmSync(join(dir, name))
    } catch {
      // A pruned archive is housekeeping; the next start prunes again.
    }
  }
  return to
}

/**
 * Detect how this process is supervised.
 *
 * `INVOCATION_ID` is set by systemd for every service it starts, so its
 * presence is a reliable signal that an exit will be followed by a restart.
 * @returns a short identifier, or undefined when nothing supervises us.
 */
function supervisor() {
  if (typeof process.env.INVOCATION_ID === 'string' && process.env.INVOCATION_ID !== '') return 'systemd'
  if (typeof process.env.PM2_HOME === 'string' && process.env.PM2_HOME !== '') return 'pm2'
  return undefined
}

/**
 * Build the one-shot notice that reopens a Session whose Turn was cut.
 *
 * The message is user-role with a producer-specific `source.kind`; consumers
 * fall through unknown kinds, so it renders as an ordinary request. Hand-built
 * because a linked plugin cannot import the Host's message helpers.
 * @param summary - the archived snapshot's path, for the model's own audit trail.
 * @returns an identified user message ready for `agent.followup`.
 */
function resumeNotice(summary) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{
      type: 'text',
      text: '上一轮因 DSH 重启被中断（本轮已按 interrupted 关闭，无法续跑原 Turn）。'
        + '中断时仍在运行的工具调用，结果未知：先核对工作区当前状态和这些调用的结果，再决定是否重试，不要直接重复可能有副作用的操作。'
        + '如果有子代理在中断时还在运行，它们不会自己回复；如果仍需要它们的结果，请重新委托或继续它们。'
        + '先核对工作区和任务进度，已经完成的部分不要重做；如果任务已经验收，只汇报结果，不要重复执行。'
        + '目标仍然有效时，请按 goal 继续推进，不要只完成当前一步就停下来。'
        + `重启前快照：${summary}`,
    }],
    source: { kind: 'restart-resume' },
  }
}

/**
 * Build the notice that continues a turn whose model request was cancelled by
 * an infrastructure event (plugin hot reload disposing its LLM adapter), not by
 * the user or by the task itself.
 * @param detail - short diagnostic such as the provider's cancellation message.
 * @returns an identified user message ready for `agent.followup`.
 */
function autoContinueNotice(detail) {
  const reason = typeof detail === 'string' && detail.trim() !== '' ? `（${detail.trim()}）` : ''
  return {
    id: randomUUID(),
    role: 'user',
    content: [{
      type: 'text',
      text: `上一轮的模型请求被 DSH 基础设施中断${reason}：通常是插件热重载或更新时旧适配器被关闭，不是任务失败，也不是用户取消。`
        + '请从中断处继续未完成的工作：先核对工作区和已有结果，已经完成的部分不要重做；'
        + '中断时仍未完成的工具调用或子代理结果未知，不要直接重复可能有副作用的操作。'
        + '目标仍然有效时请继续推进，不要只完成当前一步就停下来。',
    }],
    source: { kind: 'restart-resume' },
  }
}

/**
 * Continue Sessions whose Turn ended because of host infrastructure rather than
 * user intent: a plugin hot reload that disposed the LLM adapter and cancelled
 * its in-flight request (`error` with code ABORTED), or an Agent disposal
 * during a plugin reload (`aborted` with cause disposed).
 *
 * The continuation runs after a short delay so the replacement adapter can
 * register, waits for the provider route to be live, and is bounded per turn by
 * `maxAutoContinues`. A normal turn completion clears the marker and count.
 * @param ctx - Host context.
 * @param config - resolved configuration.
 * @param markerState - live turn markers shared with the session listener.
 * @param deps - optional timer overrides for tests.
 * @returns `{ note(session, event, persist), dispose() }`.
 */
function createAutoContinuation(ctx, config, markerState, deps = {}) {
  const schedule = deps.setTimeout ?? setTimeout
  const cancel = deps.clearTimeout ?? clearTimeout
  const now = deps.now ?? (() => Date.now())
  const pollMs = 250
  const pending = new Map()
  let disposed = false

  function scheduleAttempt(entry, delayMs) {
    if (disposed) return
    entry.timer = schedule(() => { void attempt(entry) }, delayMs)
    entry.timer?.unref?.()
  }

  async function resolveLive(sessionId) {
    const agents = ctx.get('agents')
    const live = agents?.get?.(sessionId)
    if (live !== undefined) return live
    const controller = ctx.get('sessionController')
    if (controller === undefined || typeof controller.resolveAgent !== 'function') return undefined
    const resolved = await controller.resolveAgent(sessionId)
    if (resolved === null || typeof resolved !== 'object') return resolved
    if ('error' in resolved) return undefined
    return resolved.agent ?? resolved
  }

  function providerReady(provider) {
    if (typeof provider !== 'string' || provider === '') return true
    const llm = ctx.get('llm')
    if (llm === undefined || typeof llm.listProviders !== 'function') return true
    try {
      return llm.listProviders().some(item => item?.id === provider)
    } catch {
      return true
    }
  }

  async function attempt(entry) {
    if (disposed || pending.get(entry.sessionId) !== entry) return
    if (markerState.process?.intentional === true) {
      pending.delete(entry.sessionId)
      return
    }
    try {
      const agent = await resolveLive(entry.sessionId)
      if (disposed) return
      if (agent === undefined) {
        if (now() < entry.deadline) { scheduleAttempt(entry, pollMs); return }
        journal(ctx, config.dir, 'warn', 'auto-continue gave up: session could not be reopened', entry.sessionId)
        pending.delete(entry.sessionId)
        return
      }
      if (agent.status === 'running') {
        journal(ctx, config.dir, 'info', 'auto-continue skipped: session is already running', entry.sessionId)
        pending.delete(entry.sessionId)
        return
      }
      if (!latestTurnInfrastructure(agent)) {
        journal(ctx, config.dir, 'info', 'auto-continue skipped: latest turn was not an infrastructure interruption', entry.sessionId)
        pending.delete(entry.sessionId)
        return
      }
      const provider = agent.session?.requestContext?.()?.provider ?? agent.model?.current?.()?.provider
      if (!providerReady(provider)) {
        if (now() < entry.deadline) { scheduleAttempt(entry, pollMs); return }
        journal(ctx, config.dir, 'warn', 'auto-continue gave up: provider is not registered after the interruption', entry.sessionId, String(provider))
        pending.delete(entry.sessionId)
        return
      }
      if (entry.dispatched) {
        journal(ctx, config.dir, 'info', 'auto-continue already dispatched for this turn', entry.sessionId)
        pending.delete(entry.sessionId)
        return
      }
      const pendingAsk = findPendingAsk(ownEventsOf(agent.session))
      if (pendingAsk !== undefined) {
        agent.followup(questionResumeNotice(pendingAsk, ''))
        journal(ctx, config.dir, 'info', 'auto-continued with unanswered-question notice', entry.sessionId, pendingAsk.callId, pendingAsk.via)
      } else {
        agent.followup(autoContinueNotice(entry.detail))
        journal(ctx, config.dir, 'info', 'auto-continued interrupted session', entry.sessionId, `attempt ${String(entry.attempt)}/${String(config.maxAutoContinues)}`)
      }
      entry.dispatched = true
      pending.delete(entry.sessionId)
    } catch (error) {
      if (disposed) return
      if (now() < entry.deadline) { scheduleAttempt(entry, pollMs); return }
      pending.delete(entry.sessionId)
      journal(ctx, config.dir, 'warn', 'auto-continue failed', entry.sessionId, String(error))
    }
  }

  function note(session, event, persist) {
    if (disposed || session === undefined || event?.type !== 'turn/end') return false
    if (isSubagentSession(session)) return false
    if (markerState.process?.intentional === true) return false
    if (config.maxAutoContinues <= 0) return false
    const reason = event.data?.reason
    if (!isInfrastructureInterruption(reason)) return false
    const sessionId = typeof session.id === 'string' ? session.id : ''
    if (sessionId === '' || !whitelisted(config.sessions, sessionId)) return false
    if (pending.has(sessionId)) return false
    const current = markerState.sessions[sessionId] ?? { since: now() }
    const count = Number.isInteger(current.autoContinues) ? current.autoContinues : 0
    if (count >= config.maxAutoContinues) {
      journal(ctx, config.dir, 'warn', 'auto-continue limit reached; leaving the session stopped', sessionId, `limit ${String(config.maxAutoContinues)}`)
      delete markerState.sessions[sessionId]
      persist?.()
      return false
    }
    const attemptNo = count + 1
    markerState.sessions[sessionId] = { ...current, interruptedAt: current.interruptedAt ?? now(), autoContinues: attemptNo }
    persist?.()
    const detail = reason.kind === 'error'
      ? (reason.error?.message ?? reason.error?.code ?? '')
      : '页面插件重载导致会话驱动关闭'
    const entry = {
      sessionId,
      attempt: attemptNo,
      detail,
      deadline: now() + config.autoContinueDelayMs + config.autoContinueMaxWaitMs,
      timer: undefined,
      dispatched: false,
    }
    pending.set(sessionId, entry)
    journal(ctx, config.dir, 'info', 'scheduled auto-continue after infrastructure interruption', sessionId, `attempt ${String(attemptNo)}/${String(config.maxAutoContinues)}`, detail)
    scheduleAttempt(entry, config.autoContinueDelayMs)
    return true
  }

  function dispose() {
    disposed = true
    for (const entry of pending.values()) cancel(entry.timer)
    pending.clear()
  }

  return { note, dispose }
}

/**
 * Put the input a Session had queued back into its inbox.
 *
 * An append alone never wakes an idle Agent — the queue is durable state, not a
 * wake-up — so the first message goes back through `followup` and only the rest
 * wait in the queue. Messages that arrive here already survived the log's own
 * JSON round trip; anything without a usable identity is dropped rather than
 * risking a splice the inbox projection would reject.
 * @param agent - reopened Agent.
 * @param queued - snapshot messages in their original queue order.
 * @returns how many messages the inbox accepted.
 */
function restoreQueuedInput(agent, queued) {
  const pending = queued.filter(message => typeof message?.id === 'string'
    && Array.isArray(message.content)
    && message.role === 'user')
  if (pending.length === 0) return 0
  const [first, ...rest] = pending
  agent.followup(first)
  for (const message of rest) agent.inbox.append('next-turn', message)
  return pending.length
}

/**
 * Session events of a live agent, or an empty list when unreadable.
 * @param session - live Session, possibly a test double without ownEvents.
 * @returns committed events in append order.
 */
function ownEventsOf(session) {
  try {
    const events = session?.ownEvents?.()
    return Array.isArray(events) ? events : []
  } catch {
    return []
  }
}

/**
 * Extract a valid question batch from ask_user_question arguments.
 * @param args - raw JSON string (native tool/call) or parsed object (PTC start).
 * @returns a detached copy of the questions, or undefined when unusable.
 */
function questionBatchOf(args) {
  let value = args
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return undefined
    }
  }
  const questions = value?.questions
  if (!Array.isArray(questions) || questions.length === 0) return undefined
  if (!questions.every(question => question !== null && typeof question === 'object'
    && typeof question.id === 'string' && typeof question.question === 'string')) return undefined
  try {
    return JSON.parse(JSON.stringify(questions))
  } catch {
    return undefined
  }
}

/** Text of the first text block in a tool result content list. */
function firstText(content) {
  if (!Array.isArray(content)) return ''
  const block = content.find(item => item?.type === 'text' && typeof item.text === 'string')
  return block?.text ?? ''
}

/**
 * Whether a question result records an interruption by host disposal or an
 * unknown tool outcome rather than an answer, a user cancellation, or a failure.
 */
function isInterruptedQuestionResult(error, content) {
  const code = error !== null && typeof error === 'object' ? error.code : undefined
  if (code === 'ASK_ABORTED' || code === 'TOOL_OUTCOME_UNKNOWN') return true
  const text = firstText(content)
  return text.includes('"kind":"disposed"') || text.includes('ASK_ABORTED') || text.includes('TOOL_OUTCOME_UNKNOWN')
}

/**
 * Find the latest ask_user_question call of the current Turn that is still
 * waiting for an answer, or whose wait was cut by host disposal.
 *
 * A native ask is recorded by tool/call and settled by tool/result; a PTC
 * sub-call is recorded by tool/ptc-dispatch-start and settled by
 * tool/ptc-dispatch. A successful answer, an explicit cancellation, or a
 * timed pending result clears the entry; an interruption keeps it as evidence
 * for recovery. A new Turn clears the map so an old interrupted ask cannot
 * outlive its Turn.
 * @param events - committed Session events in append order.
 * @returns the latest open or interrupted ask, or undefined.
 */
function findPendingAsk(events) {
  if (!Array.isArray(events)) return undefined
  const open = new Map()
  for (const event of events) {
    const type = event?.type
    const data = event?.data
    if (type === 'turn/start') {
      open.clear()
      continue
    }
    if (type === 'tool/call' && data?.name === 'ask_user_question') {
      const questions = questionBatchOf(data.arguments)
      if (questions !== undefined && typeof data.callId === 'string') {
        open.set(data.callId, { callId: data.callId, via: 'native', questions, status: 'open' })
      }
      continue
    }
    if (type === 'tool/ptc-dispatch-start' && data?.name === 'ask_user_question') {
      const questions = questionBatchOf(data.arguments)
      if (questions !== undefined && typeof data.subCallId === 'string') {
        open.set(data.subCallId, { callId: data.subCallId, via: 'ptc', questions, status: 'open' })
      }
      continue
    }
    if (type === 'tool/result') {
      const callId = data?.message?.toolCallId
      const entry = open.get(callId)
      if (entry === undefined || entry.via !== 'native') continue
      const interrupted = isInterruptedQuestionResult(data.error, data.message?.content)
      if (interrupted) entry.status = 'interrupted'
      else open.delete(callId)
      continue
    }
    if (type === 'tool/ptc-dispatch' && data?.name === 'ask_user_question') {
      const callId = data.subCallId
      const entry = open.get(callId)
      if (entry === undefined || entry.via !== 'ptc') continue
      const interrupted = data.isError === true && isInterruptedQuestionResult(data.error, data.content)
      if (interrupted) entry.status = 'interrupted'
      else open.delete(callId)
    }
  }
  let latest
  for (const entry of open.values()) latest = entry
  if (latest === undefined) return undefined
  return { callId: latest.callId, via: latest.via, status: latest.status, questions: latest.questions }
}

/**
 * Build the notice that has the model repeat an unanswered question instead of
 * treating a restart as a request to continue. The questions travel verbatim
 * so options, labels, ids and multi-select settings survive the restart.
 * @param pendingAsk - open or interrupted ask recorded by findPendingAsk.
 * @param summary - snapshot or marker reference for the audit trail.
 * @returns an identified user message ready for `agent.followup`.
 */
function questionResumeNotice(pendingAsk, summary) {
  const snapshot = typeof summary === 'string' && summary !== '' ? `重启前快照：${summary}` : ''
  return {
    id: randomUUID(),
    role: 'user',
    content: [{
      type: 'text',
      text: '上一轮因 DSH 重启被中断时，你正在用 ask_user_question 向用户提问，用户还没有回答。'
        + '不要自行假设答案，也不要跳过问题继续执行后续工作。'
        + '请立即调用 ask_user_question，把下面这组问题原样重新问一遍（保持每个问题的 id、header、question、options、description、multi_select 完全不变），等用户回答后再继续。'
        + `原问题：${JSON.stringify(pendingAsk.questions)}`
        + snapshot,
    }],
    source: { kind: 'restart-resume' },
  }
}

/**
 * Reopen whitelisted Sessions, re-arm their goals, queue the notice, and
 * restore queued input.
 *
 * Every Session is isolated: one failure is logged and the rest still run, and
 * nothing here can stop the application from starting.
 * @param ctx - Host context.
 * @param config - resolved configuration.
 * @param snapshotPath - archived snapshot path, for logging and the notice.
 * @param records - snapshot entries.
 */
async function restore(ctx, config, snapshotPath, records, report = emptyReport(snapshotPath)) {
  const controller = ctx.get('sessionController')
  const goals = ctx.get('goals')
  if (controller === undefined || goals === undefined) {
    journal(ctx, config.dir, 'warn', 'resume needs sessionController and goals; snapshot archived without resuming')
    report.failed.push({ sessionId: '*', stage: 'services', error: 'sessionController or goals is unavailable' })
    report.total = records.length
    return report
  }
  for (const record of records) {
    const sessionId = record.sessionId
    if (typeof sessionId !== 'string' || sessionId === '') continue
    if (!whitelisted(config.sessions, sessionId)) {
      journal(ctx, config.dir, 'info', 'recorded session is not whitelisted; not resumed', sessionId)
      report.skipped.push({ sessionId, reason: 'not-whitelisted' })
      continue
    }
    try {
      const resolved = await controller.resolveAgent(sessionId)
      if ('error' in resolved) {
        const message = resolved.error?.message ?? 'unknown error'
        journal(ctx, config.dir, 'warn', 'session could not reopen', sessionId, message)
        report.failed.push({ sessionId, stage: 'reopen', error: message })
        continue
      }
      const agent = resolved.agent
      const queued = Array.isArray(record.queued) ? record.queued : []
      const item = { sessionId, source: record.source ?? 'snapshot', wasTurnOpen: record.turnOpen === true }
      const markerPendingAsk = record.pendingAsk ?? (record.turnOpen ? findPendingAsk(ownEventsOf(agent.session)) : undefined)
      let resumedSomething = false
      if (record.turnOpen) {
        if (agent.status === 'running') {
          journal(ctx, config.dir, 'info', 'session is already running; notice not queued', sessionId)
          report.skipped.push({ sessionId, reason: 'already-running' })
        } else {
          // A marker is evidence of an open Turn, not proof: a Turn that ended
          // normally would have removed its marker. A snapshot Turn is trusted
          // as recorded at exit.
          if (record.source === 'marker' && !latestTurnInterrupted(agent)) {
            journal(ctx, config.dir, 'info', 'marker session already finished its turn; not resumed', sessionId)
            report.skipped.push({ sessionId, reason: 'turn-finished' })
          } else {
            // The notice opens the turn the restart cut; queued input then runs in
            // its original order behind it, as it would have without the restart.
            // An unanswered ask takes priority: the model must repeat the
            // question instead of treating the restart as a reason to continue.
            const pendingAsk = markerPendingAsk
            if (pendingAsk !== undefined) {
              agent.followup(questionResumeNotice(pendingAsk, snapshotPath))
              journal(ctx, config.dir, 'info', 'queued the unanswered-question notice', sessionId, pendingAsk.callId, pendingAsk.via)
              item.noticeQueued = true
              item.pendingAskRequeued = true
            } else {
              agent.followup(resumeNotice(snapshotPath))
              journal(ctx, config.dir, 'info', 'queued the interrupted-work notice', sessionId)
              item.noticeQueued = true
            }
            resumedSomething = true
          }
        }
      }
      const restored = queued.length === 0 ? 0 : restoreQueuedInput(agent, queued)
      if (restored > 0) {
        journal(ctx, config.dir, 'info', 'restored queued input', `${String(restored)} message(s)`, sessionId)
        item.queuedRestored = restored
        report.queuedRestored += restored
        resumedSomething = true
      }
      const goal = goals.get(agent)
      if (goal !== undefined && goal.phase === 'active' && goal.activation === 'disarmed') {
        goals.resume(agent, { id: goal.id, revision: goal.revision })
        journal(ctx, config.dir, 'info', 're-armed goal', goal.id, `revision ${String(goal.revision)}`, sessionId)
        item.goalRearmed = true
        report.goalsRearmed += 1
        resumedSomething = true
      } else {
        journal(ctx, config.dir, 'info', 'no disarmed active goal; nothing to re-arm', sessionId)
      }
      if (resumedSomething) report.resumed.push(item)
      else if (!report.skipped.some(entry => entry.sessionId === sessionId)) {
        report.skipped.push({ sessionId, reason: item.wasTurnOpen ? 'nothing-to-resume' : 'no-open-turn' })
      }
    } catch (error) {
      // A round cap, a stale revision, or a writer conflict on one Session must
      // never affect the others or the startup path.
      journal(ctx, config.dir, 'warn', 'session was not resumed', sessionId, String(error))
      report.failed.push({ sessionId, stage: 'restore', error: String(error) })
    }
  }
  report.total = records.length
  return report
}

/**
 * Claim the previous run's snapshot and resume it. Runs once per process.
 * @param ctx - Host context.
 * @param config - resolved configuration.
 */
async function claimAndRestore(ctx, config, deps = {}) {
  const now = typeof deps.now === 'function' ? deps.now() : (deps.now ?? Date.now())
  const pid = deps.pid ?? process.pid
  const plan = deps.markers ?? readMarkers(config.dir)
  const risk = assessCrashRisk(plan?.process, pid, config, now)
  const held = readJsonFile(pendingPath(config.dir))
  const target = join(config.dir, 'state.json')
  const report = emptyReport(undefined)
  report.at = new Date(now).toISOString()
  const snapshotIds = []
  const wantsResume = deps.decision === 'resume'
  const wantsDismiss = deps.decision === 'dismiss'
  const heldSessions = held !== null && typeof held === 'object' && held.sessions !== null && typeof held.sessions === 'object'
    ? held.sessions
    : {}
  const heldHasSessions = Object.keys(heldSessions).length > 0
  let stillHeld = false
  if (held !== undefined && held !== null && typeof held === 'object') {
    if (existsSync(target)) {
      stillHeld = held.snapshotMtimeMs !== undefined && held.snapshotMtimeMs !== null
        && Math.abs(statSync(target).mtimeMs - held.snapshotMtimeMs) < 1
    } else {
      stillHeld = heldHasSessions
    }
  }
  const holdOn = !wantsResume && !wantsDismiss && (risk.risk || stillHeld)
  if (!holdOn && !wantsResume && held !== undefined) {
    // A fresh snapshot or a settled restart superseded the old hold.
    try { rmSync(pendingPath(config.dir), { force: true }) } catch {}
  }

  if (wantsDismiss) {
    if (existsSync(target)) archive(config.dir, 'dismissed', config.keepArchives)
    try { rmSync(pendingPath(config.dir), { force: true }) } catch {}
    journal(ctx, config.dir, 'info', 'held recovery dismissed by user')
    report.trigger = 'dismissed'
    report.status = 'dismissed'
    writeReport(config.dir, report)
    return report
  }

  if (holdOn) {
    // Leave state.json in place: the held recovery is decided by the user,
    // and a resume decision must restore the same snapshot, queued input,
    // goals and reading records the crash left behind.
    writeJsonAtomic(pendingPath(config.dir), {
      at: new Date(now).toISOString(),
      previousProcess: plan?.process ?? null,
      ranForMs: risk.ranForMs ?? null,
      minUptimeMs: risk.minUptimeMs,
      snapshot: existsSync(target) ? target : null,
      snapshotMtimeMs: existsSync(target) ? statSync(target).mtimeMs : null,
      sessions: Object.keys(plan?.sessions ?? {}).length > 0 ? plan.sessions : heldSessions,
      previousHeldAt: held?.at ?? null,
      reason: 'previous process exited before minUptimeMs; crash-loop protection asks before auto-resuming',
    })
    report.trigger = 'held-for-decision'
    report.status = 'held'
    report.reason = 'crash-loop-protection'
    report.previousProcess = plan?.process ?? null
    report.ranForMs = risk.ranForMs ?? null
    journal(ctx, config.dir, 'warn', 'previous process stopped too early; auto-resume held for a user decision',
      `ran ${String(risk.ranForMs ?? 'unknown')}ms`, `minUptime ${String(risk.minUptimeMs)}ms`, `${String(Object.keys(plan?.sessions ?? {}).length)} marked session(s)`)
    writeReport(config.dir, report)
    return report
  }

  if (wantsResume) {
    journal(ctx, config.dir, 'info', 'crash-loop protection overridden by user resume decision')
    try { rmSync(pendingPath(config.dir), { force: true }) } catch {}
  }

  if (existsSync(target)) {
    let state
    try {
      state = JSON.parse(readFileSync(target, 'utf8'))
    } catch (error) {
      archive(config.dir, 'stale', config.keepArchives)
      journal(ctx, config.dir, 'warn', 'the restart snapshot was unreadable', String(error))
      report.status = 'failed'
      report.failed.push({ sessionId: '*', stage: 'snapshot', error: 'snapshot unreadable' })
      writeReport(config.dir, report)
      return report
    }
    const createdAt = Date.parse(state?.createdAt ?? '')
    const records = Array.isArray(state?.sessions) ? state.sessions : []
    const reading = Array.isArray(state?.reading) ? state.reading : []
    if (!Number.isFinite(createdAt) || now - createdAt > config.maxAgeMs) {
      const archived = archive(config.dir, 'stale', config.keepArchives)
      journal(ctx, config.dir, 'info', 'restart snapshot is stale; archived without resuming', archived)
      report.status = 'stale'
      writeReport(config.dir, report)
      return report
    }
    for (const record of records) {
      if (typeof record?.sessionId === 'string' && record.sessionId !== '') snapshotIds.push(record.sessionId)
    }
    if (records.length > 0) {
      const archived = archive(config.dir, 'processed', config.keepArchives)
      report.snapshot = archived
      report.trigger = 'snapshot'
      journal(ctx, config.dir, 'info', 'resuming recorded sessions', `${String(records.length)} session(s)`, archived)
      await restore(ctx, config, archived, records, report)
    } else if (reading.length > 0) {
      archive(config.dir, 'processed', config.keepArchives)
    } else if (reading.length === 0) {
      // An empty snapshot has nothing to restore; claim it so a later start
      // cannot mistake it for a pending recovery. Markers, if any, still run next.
      archive(config.dir, 'processed', config.keepArchives)
      try { rmSync(pendingPath(config.dir), { force: true }) } catch {}
    }
    if (reading.length > 0) {
      const restoredReading = restoreReading(ctx, config.dir, reading)
      report.readingRestored = restoredReading
      if (restoredReading > 0) {
        journal(ctx, config.dir, 'info', 'restored reading reminders', `${String(restoredReading)} session(s)`)
      }
    }
  }

  // Markers cover what the snapshot could not: a crash after the process had
  // settled, or a hot reload that disposed the plugin without a snapshot.
  if (plan !== undefined && !risk.risk) {
    const markerSessions = { ...heldSessions, ...plan.sessions }
    const markerRecords = markerCandidates(markerSessions, snapshotIds, config.maxAgeMs, now)
    if (markerRecords.length > 0) {
      report.trigger = report.trigger === 'snapshot' ? 'snapshot+markers' : 'markers'
      report.markerTotal = markerRecords.length
      journal(ctx, config.dir, 'info', 'resuming marked sessions', `${String(markerRecords.length)} session(s)`)
      await restore(ctx, config, report.snapshot ?? markersPath(config.dir), markerRecords, report)
    }
  }
  if (report.status === undefined) {
    if (report.trigger === 'startup' && report.total === 0) report.status = 'idle'
    else report.status = report.failed.length > 0 ? 'partial' : 'ok'
  }
  journal(ctx, config.dir, 'info', 'recovery summary', report.status, report.trigger, reportSummary(report), report.snapshot ?? '')
  writeReport(config.dir, report)
  return report
}


/** The delay an HTTP caller asked for, when it named one. */
function deferToEnd(delayMs) {
  return delayMs === undefined ? undefined : { delayMs: Number(delayMs) }
}

/**
 * Build the single restart entry point shared by the HTTP route, the seal
 * automation, and any other in-process caller.
 *
 * The snapshot is taken inside the scheduled callback, not when the request is
 * accepted: a delayed restart (an Agent that asked for one) captures the state
 * that actually exists when the process leaves, not the state at request time.
 * @param ctx - Host context.
 * @param resolved - resolved configuration.
 * @param snapshot - synchronous snapshot writer; returns the Session count.
 * @param deps - test overrides for supervisor detection and scheduling.
 * @returns `{ requestRestart(reason, options), snapshot }`.
 */
function createRestartControl(ctx, resolved, snapshot, deps = {}) {
  const detect = deps.supervisor ?? supervisor
  const schedule = deps.schedule ?? ((fn, ms) => { setTimeout(fn, ms) })
  const maxDelayMs = 15000
  /**
   * @param reason - who asked, for the journal and the log.
   * @param options - optional `{ delayMs }`; default 150, clamped to 0-15000.
   * @returns `{ ok: true, supervisor, pending: true, delayMs }` or `{ ok: false, error }`.
   */
  function requestRestart(reason, options) {
    const detected = detect()
    if (detected === undefined) return { ok: false, error: 'no-supervisor' }
    const rawDelay = Number(options?.delayMs)
    const delayMs = Number.isFinite(rawDelay) ? Math.min(maxDelayMs, Math.max(0, Math.round(rawDelay))) : 150
    const label = String(reason ?? 'manual')
    journal(ctx, resolved.dir, 'info', 'restart requested', label, `supervisor ${detected}`, `delay ${String(delayMs)}ms`)
    schedule(() => {
      const recorded = snapshot()
      journal(ctx, resolved.dir, 'info', 'restarting', label, `recorded ${String(recorded)} session(s)`, `supervisor ${detected}`)
      ctx.logger?.info?.('restart requested (%s); exiting for %s to relaunch', label, detected)
      const exit = ctx.get?.('appExit')
      if (typeof exit === 'function') exit(0)
      else if (typeof exit?.exit === 'function') exit.exit(0)
      else process.exit(0)
    }, delayMs)
    return { ok: true, supervisor: detected, pending: true, delayMs }
  }
  return { requestRestart, snapshot }
}

/**
 * Mount the restart route and the post-restart resume pass.
 * @param ctx - Host context.
 * @param config - optional plugin configuration.
 */
export function apply(ctx, config) {
  const resolved = resolveConfig(config)
  let resumed = false
  const bootTime = Math.round(Date.now() - process.uptime() * 1000)
  const previousMarkers = readMarkers(resolved.dir)
  const markerState = createMarkersState(previousMarkers, { pid: process.pid, bootTime })
  let settleTimer

  const persistMarkers = () => { writeMarkers(resolved.dir, markerState) }
  const markIntentional = () => {
    markerState.process.intentional = true
    persistMarkers()
  }
  const markSettled = () => {
    if (settleTimer !== undefined) clearTimeout(settleTimer)
    markerState.process.settled = true
    persistMarkers()
  }
  /** Drop markers for the Sessions a recovery pass actually covered. */
  const clearSettledMarkers = (report) => {
    if (report === null || typeof report !== 'object' || report.trigger === 'held-for-decision') return
    const covered = new Set([
      ...(Array.isArray(report.resumed) ? report.resumed.map(item => item?.sessionId) : []),
      ...(Array.isArray(report.failed) ? report.failed.map(item => item?.sessionId) : []),
      // A hot reload sees its own still-running turns; keep their markers so
      // a later crash can still recover them.
      ...(Array.isArray(report.skipped)
        ? report.skipped.filter(item => item?.reason !== 'already-running').map(item => item?.sessionId)
        : []),
    ])
    const expiredBefore = Date.now() - resolved.maxAgeMs
    for (const [id, marker] of Object.entries(markerState.sessions)) {
      if (covered.has(id) || (Number.isFinite(marker?.since) && marker.since < expiredBefore)) {
        delete markerState.sessions[id]
      }
    }
    persistMarkers()
  }

  // A fresh process starts unsettled; the timer marks it settled after
  // minUptimeMs. A process that dies before that leaves settled=false, and the
  // next start reads it as a crash-loop risk. Hot reloads keep the same pid and
  // therefore reuse the running process's record.
  persistMarkers()
  const scheduleSettle = (force = false) => {
    if (settleTimer !== undefined) clearTimeout(settleTimer)
    if (!force && markerState.process.settled === true) return
    markerState.process.settled = false
    persistMarkers()
    settleTimer = setTimeout(() => { markSettled() }, resolved.minUptimeMs)
    settleTimer.unref?.()
  }
  scheduleSettle()

  const autoContinue = createAutoContinuation(ctx, resolved, markerState)
  ctx.effect(() => {
    const dispose = ctx.on('session/event', (session, event) => {
      if (applySessionEvent(markerState, session, event, Date.now())) persistMarkers()
      autoContinue.note(session, event, persistMarkers)
    }, { global: true })
    return () => {
      dispose?.()
      autoContinue.dispose()
      /* A plugin disposal (hot reload / shutdown) leaves the markers in place
       * for the next mount; the settled timer is owned by this mount and a new
       * mount restarts it. */
      if (settleTimer !== undefined) clearTimeout(settleTimer)
    }
  }, 'restart-button: turn markers')

  /**
   * Snapshot before leaving. Synchronous on purpose: `process.exit` follows the
   * response by 150 ms, so an awaited write could lose the race.
   */
  function snapshot() {
    try {
      markIntentional()
      const records = collect(ctx)
      const reading = collectReading(ctx)
      const target = writeSnapshot(resolved.dir, records, reading)
      journal(ctx, resolved.dir, 'info', 'recorded sessions', `${String(records.length)} session(s)`, `reading ${String(reading.length)}`, target)
      return records.length
    } catch (error) {
      journal(ctx, resolved.dir, 'warn', 'could not record the restart snapshot', String(error))
      return 0
    }
  }

  // systemctl restart sends SIGTERM: record the same snapshot without taking
  // over shutdown, which the launcher owns. The write is synchronous so it
  // still lands while the launcher's own handler starts teardown.
  ctx.effect(() => {
    const record = () => { snapshot() }
    // `on`, not `once`: a signal that reaches the launcher but is ignored or
    // re-raised must not consume the only chance to record the snapshot.
    process.on('SIGTERM', record)
    return () => { process.removeListener('SIGTERM', record) }
  }, 'restart-button: SIGTERM snapshot')

  const control = createRestartControl(ctx, resolved, snapshot)
  ctx.provide('restartControl', control)
  ctx.provide('restartRecovery', {
    reportPath: reportPath(resolved.dir),
    readReport: () => readJsonFile(reportPath(resolved.dir)) ?? null,
  })

  // Agents restart through this tool, not through systemctl or timers: it
  // forwards to the same control object the HTTP route uses, so the snapshot
  // and the exit path are identical.
  ctx.inject(['tools'], (scope) => {
    scope.tools.register({
      name: 'dsh_restart',
      description: '重启当前 DSH Host（生产 8080 会短暂断开后由 systemd 拉起）。通过统一入口：退出前保存续跑/未读快照，重启后自动恢复。可传 delayMs 让本次回复先写完（默认 3000 毫秒）；不要使用 systemctl restart 或 systemd-run 定时器。',
      parameters: {
        type: 'object',
        properties: {
          reason: { type: 'string', description: '重启原因，写入日志' },
          delayMs: { type: 'integer', minimum: 0, maximum: 15000, description: '延迟多少毫秒后退出，默认 3000' },
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            text: { type: 'string' },
            ok: { type: 'boolean' },
            scheduled: { type: 'boolean' },
            delayMs: { type: 'number' },
            supervisor: { type: 'string' },
          },
          required: ['text', 'ok'],
        },
        render: (_args, value) => [{ type: 'text', text: value.text }],
      },
      async execute(args) {
        const delayMs = Number.isInteger(args?.delayMs) ? args.delayMs : 3000
        const outcome = control.requestRestart(String(args?.reason ?? 'agent-tool'), { delayMs })
        if (!outcome.ok) return { ok: false, text: `无法重启：${String(outcome.error)}（没有 systemd/pm2 守护进程，退出后不会自动拉起）` }
        return {
          ok: true,
          scheduled: true,
          delayMs: outcome.delayMs,
          supervisor: outcome.supervisor,
          text: `已安排 ${String(outcome.delayMs)} 毫秒后重启（守护进程：${outcome.supervisor}）。退出前会写快照，重启后自动恢复未读提醒与被打断的会话。本条回复可能会被重启截断。`,
        }
      },
    })
  })

  ctx.inject(['webServer', 'connection'], (host) => {
    const web = host.webServer
    const connection = host.connection
    if (web === undefined) {
      ctx.logger?.warn?.('restart-button: no webServer service; the restart page cannot work')
      return
    }

    /** Unauthenticated liveness probe used while the page waits to reload. */
    host.effect(() => web.register({
      kind: 'exact',
      path: `${PATH}/ping`,
      auth: 'anonymous',
      handler: (req, res) => {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ ok: true }))
      },
    }), 'restart-button: ping route')

    /**
     * Report whether a supervisor owns this process, so the page can disable the
     * action instead of offering a stop button dressed as a restart.
     */
    host.effect(() => web.register({
      kind: 'exact',
      path: `${PATH}/status`,
      handler: (req, res) => {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({
          ok: true,
          supervisor: supervisor() ?? null,
          pid: process.pid,
          resume: {
            rules: resolved.sessions,
            pending: existsSync(join(resolved.dir, 'state.json')),
            held: readJsonFile(pendingPath(resolved.dir)) ?? null,
            lastReport: readJsonFile(reportPath(resolved.dir)) ?? null,
            resumedSessions: (readJsonFile(reportPath(resolved.dir)) ?? {})?.resumedSessions ?? {},
          },
        }))
      },
    }), 'restart-button: status route')

    host.effect(() => web.register({
      kind: 'exact',
      path: `${PATH}/recovery-report`,
      handler: (req, res) => {
        const report = readJsonFile(reportPath(resolved.dir)) ?? null
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ ok: true, report, resumedSessions: report?.resumedSessions ?? {} }))
      },
    }), 'restart-button: recovery report route')

    host.effect(() => web.register({
      kind: 'exact',
      path: PATH,
      auth: 'required',
      handler: async (req, res, peer) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'content-type': 'application/json', allow: 'POST' })
          res.end(JSON.stringify({ ok: false, error: 'method-not-allowed' }))
          return
        }
        /* A restart is a process-wide action, so it needs the same credential as
           any other browser call. DSH WebServer authenticates this route before
           invoking the handler and passes the admitted Peer; older hosts have
           no route auth and pass no Peer, so they keep the direct admission
           check. Calling connection.admit() on a host whose route already
           authenticated us fails in current Cordis because the connection
           service exposes authentication only to its injected owner. */
        if (peer !== undefined && peer.principal?.kind !== 'owner') {
          res.writeHead(403, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: 'forbidden' }))
          return
        }
        if (peer === undefined) {
          const admission = connection?.admit?.({ headers: req.headers })
          if (admission === undefined || 'rejection' in admission) {
            res.writeHead(admission !== undefined && 'rejection' in admission ? admission.rejection : 401, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: false, error: 'unauthorized' }))
            return
          }
        }
        const body = await readJsonBody(req)
        const queryDelay = new URL(req.url ?? '/', 'http://localhost').searchParams.get('delayMs')
        const delayMs = body?.delayMs ?? (queryDelay === null ? undefined : Number(queryDelay))
        const outcome = control.requestRestart(String(body?.reason ?? 'http-route'), deferToEnd(delayMs))
        if (!outcome.ok) {
          /* Refusing is the point: without a supervisor, exiting would leave the
             user with no server and no way back except a shell. */
          res.writeHead(409, { 'content-type': 'application/json' })
          res.end(JSON.stringify(outcome))
          return
        }
        res.writeHead(202, { 'content-type': 'application/json' })
        res.end(JSON.stringify(outcome))
      },
    }), 'restart-button: route')

    /* User decision for a crash-loop hold: resume the held recovery or dismiss
       it. Only the owner may decide; both decisions clear the hold file so the
       next start follows the normal policy again. */
    host.effect(() => web.register({
      kind: 'exact',
      path: `${PATH}/decision`,
      auth: 'required',
      handler: async (req, res, peer) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'content-type': 'application/json', allow: 'POST' })
          res.end(JSON.stringify({ ok: false, error: 'method-not-allowed' }))
          return
        }
        if (peer !== undefined && peer.principal?.kind !== 'owner') {
          res.writeHead(403, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: 'forbidden' }))
          return
        }
        if (peer === undefined) {
          const admission = connection?.admit?.({ headers: req.headers })
          if (admission === undefined || 'rejection' in admission) {
            res.writeHead(admission !== undefined && 'rejection' in admission ? admission.rejection : 401, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: false, error: 'unauthorized' }))
            return
          }
        }
        const body = await readJsonBody(req)
        const decision = body?.decision
        if (decision !== 'resume' && decision !== 'dismiss') {
          res.writeHead(400, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: 'decision must be resume or dismiss' }))
          return
        }
        const held = readJsonFile(pendingPath(resolved.dir))
        if (held === null || typeof held !== 'object') {
          res.writeHead(409, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: 'nothing-held' }))
          return
        }
        if (decision === 'resume') journal(ctx, resolved.dir, 'info', 'held recovery resumed by user')
        const report = await claimAndRestore(ctx, resolved, { decision, markers: readMarkers(resolved.dir) })
        if (decision === 'resume') {
          clearSettledMarkers(report)
          scheduleSettle(true)
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, decision, report }))
      },
    }), 'restart-button: decision route')

    host.logger?.info?.('restart route ready at %s (supervisor: %s, resume whitelist: %d)',
      PATH, supervisor() ?? 'none', resolved.sessions.length)

    /* Resume after the application is ready, not during composition: reopening
       Sessions mounts plugins and wakes Agents, which must not race startup. */
    const start = () => {
      if (resumed) return
      resumed = true
      setTimeout(() => {
        void claimAndRestore(ctx, resolved, { markers: previousMarkers }).then((report) => {
          if (report?.status !== 'held') {
            clearSettledMarkers(report)
            // A restoration starts a fresh settle interval, as the official
            // plugin does: a process that dies soon after resuming is held.
            scheduleSettle((report?.resumed?.length ?? 0) > 0)
          }
        }).catch((error) => {
          ctx.logger?.warn?.('restart-button: resume pass failed: %s', String(error))
        })
      }, resolved.startDelayMs)
    }
    const ready = ctx.get('appReady')
    if (ready === undefined) start()
    else host.effect(() => ready.onReady(start), 'restart-button: resume after readiness')
  })
}

/** Test seam: the pure pieces, driven by a fake context in `test/`. */
export const __test = { collect, collectReading, restoreReading, findPendingAsk, questionResumeNotice, questionBatchOf, writeSnapshot, claimAndRestore, restore, whitelisted, resolveConfig, resumeNotice, autoContinueNotice, createAutoContinuation, isInfrastructureInterruption, latestTurnInfrastructure, queuedInput, restoreQueuedInput, createRestartControl, readMarkers, writeMarkers, applySessionEvent, latestTurnInterrupted, assessCrashRisk, createMarkersState, markerCandidates, emptyReport, writeReport, readJsonFile, reportPath, pendingPath, markersPath }
