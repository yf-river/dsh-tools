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
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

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
    records.push({
      sessionId: agent.id,
      turnOpen,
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

/** Move a claimed snapshot out of the way so a later start cannot replay it. */
function archive(dir, prefix, keep) {
  const from = join(dir, 'state.json')
  if (!existsSync(from)) return undefined
  const stamp = new Date().toISOString().replaceAll(':', '').replaceAll('.', '')
  const to = join(dir, `${prefix}-${stamp}.json`)
  renameSync(from, to)
  const files = readdirSync(dir).filter(name => name.startsWith('processed-') || name.startsWith('stale-')).sort()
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
        + '未完成的工具调用结果未知：先核对工作区当前状态，再继续推进目标。'
        + `重启前快照：${summary}`,
    }],
    source: { kind: 'restart-resume' },
  }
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
async function restore(ctx, config, snapshotPath, records) {
  const controller = ctx.get('sessionController')
  const goals = ctx.get('goals')
  if (controller === undefined || goals === undefined) {
    journal(ctx, config.dir, 'warn', 'resume needs sessionController and goals; snapshot archived without resuming')
    return
  }
  for (const record of records) {
    const sessionId = record.sessionId
    if (!whitelisted(config.sessions, sessionId)) {
      journal(ctx, config.dir, 'info', 'recorded session is not whitelisted; not resumed', sessionId)
      continue
    }
    try {
      const resolved = await controller.resolveAgent(sessionId)
      if ('error' in resolved) {
        journal(ctx, config.dir, 'warn', 'session could not reopen', sessionId, resolved.error?.message ?? 'unknown error')
        continue
      }
      const agent = resolved.agent
      const queued = Array.isArray(record.queued) ? record.queued : []
      if (record.turnOpen) {
        // The notice opens the turn the restart cut; queued input then runs in
        // its original order behind it, as it would have without the restart.
        agent.followup(resumeNotice(snapshotPath))
        journal(ctx, config.dir, 'info', 'queued the interrupted-work notice', sessionId)
      }
      const restored = queued.length === 0 ? 0 : restoreQueuedInput(agent, queued)
      if (restored > 0) {
        journal(ctx, config.dir, 'info', 'restored queued input', `${String(restored)} message(s)`, sessionId)
      }
      const goal = goals.get(agent)
      if (goal === undefined || goal.phase !== 'active' || goal.activation !== 'disarmed') {
        journal(ctx, config.dir, 'info', 'no disarmed active goal; nothing to re-arm', sessionId)
        continue
      }
      goals.resume(agent, { id: goal.id, revision: goal.revision })
      journal(ctx, config.dir, 'info', 're-armed goal', goal.id, `revision ${String(goal.revision)}`, sessionId)
    } catch (error) {
      // A round cap, a stale revision, or a writer conflict on one Session must
      // never affect the others or the startup path.
      journal(ctx, config.dir, 'warn', 'session was not resumed', sessionId, String(error))
    }
  }
}

/**
 * Claim the previous run's snapshot and resume it. Runs once per process.
 * @param ctx - Host context.
 * @param config - resolved configuration.
 */
async function claimAndRestore(ctx, config) {
  const target = join(config.dir, 'state.json')
  if (!existsSync(target)) return
  let state
  try {
    state = JSON.parse(readFileSync(target, 'utf8'))
  } catch (error) {
    archive(config.dir, 'stale', config.keepArchives)
    journal(ctx, config.dir, 'warn', 'the restart snapshot was unreadable', String(error))
    return
  }
  const createdAt = Date.parse(state?.createdAt ?? '')
  const records = Array.isArray(state?.sessions) ? state.sessions : []
  const reading = Array.isArray(state?.reading) ? state.reading : []
  if (!Number.isFinite(createdAt) || Date.now() - createdAt > config.maxAgeMs) {
    const archived = archive(config.dir, 'stale', config.keepArchives)
    journal(ctx, config.dir, 'info', 'restart snapshot is stale; archived without resuming', archived)
    return
  }
  if (records.length === 0 && reading.length === 0) {
    archive(config.dir, 'processed', config.keepArchives)
    return
  }
  const archived = archive(config.dir, 'processed', config.keepArchives)
  if (records.length > 0) {
    journal(ctx, config.dir, 'info', 'resuming recorded sessions', `${String(records.length)} session(s)`, archived)
    await restore(ctx, config, archived, records)
  }
  const restoredReading = restoreReading(ctx, config.dir, reading)
  if (restoredReading > 0) {
    journal(ctx, config.dir, 'info', 'restored reading reminders', `${String(restoredReading)} session(s)`)
  }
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

  /**
   * Snapshot before leaving. Synchronous on purpose: `process.exit` follows the
   * response by 150 ms, so an awaited write could lose the race.
   */
  function snapshot() {
    try {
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
          },
        }))
      },
    }), 'restart-button: status route')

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

    host.logger?.info?.('restart route ready at %s (supervisor: %s, resume whitelist: %d)',
      PATH, supervisor() ?? 'none', resolved.sessions.length)

    /* Resume after the application is ready, not during composition: reopening
       Sessions mounts plugins and wakes Agents, which must not race startup. */
    const start = () => {
      if (resumed) return
      resumed = true
      setTimeout(() => {
        void claimAndRestore(ctx, resolved).catch((error) => {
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
export const __test = { collect, collectReading, restoreReading, writeSnapshot, claimAndRestore, restore, whitelisted, resolveConfig, resumeNotice, queuedInput, restoreQueuedInput, createRestartControl }
