/**
 * Session seal: split a very long Session into a fresh, small volume while the
 * model keeps exactly the history it already had.
 *
 * Compaction stops the model from seeing shadowed history, but the append-only
 * log keeps it forever: opening, searching, and indexing a long Session pay for
 * events nobody reads any more. Sealing writes a NEW Session whose log is the
 * current model-visible surface, then retires the old one as the previous
 * volume. The old log is never modified.
 *
 * This half owns five things:
 * - reading a stored log through the persistence seam,
 * - building and validating the sealed log (`seal-core.js`),
 * - creating the new Session as an Agent so the next turn works immediately,
 * - moving the pin, workspace membership, and title across, and archiving the
 *   old volume, and
 * - one same-origin route the Client posts to.
 *
 * @module @yf-river/dsh-session-seal
 */

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createAutoSealer, resolveAutoConfig } from './auto-seal.js'
import { buildSealSeed, currentAgentPreset, currentModelRoute, SealCoreError } from './seal-core.js'

/** Route the Client posts a seal request to. */
const ROUTE_PATH = '/plugin/session-seal'

/** Request-body bound: a seal request names one Session and a few flags. */
const MAX_BODY_BYTES = 8 * 1024

/** Longest title suffix accepted from the Client. */
const MAX_TITLE = 200

/** The stamp shapes a retired volume can carry: the current date-and-time stamp and the older date-only forms. */
const STAMP_TAIL = /\s\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2})?)?$/

/**
 * The conversation's own name, without the stamp an earlier seal added.
 *
 * A sealed volume goes on to be sealed again once it grows, and its title then
 * already ends in a date. Reading that title as the conversation's name would
 * stack stamps (`质量看板 2026-11-30 2026-12-02`), so the previous stamp is
 * removed before the new one is applied.
 * @param {string} title - the volume's current title.
 * @returns {string} the bare conversation name, or an empty string.
 */
export function bareTitle(title) {
  const trimmed = typeof title === 'string' ? title.trim() : ''
  return trimmed.replace(STAMP_TAIL, '').trim()
}

/** The `yyyy-mm-dd HH:mm:ss` stamp a retired volume is filed under. */
function dateStamp(now) {
  const date = new Date(now)
  const pad = value => String(value).padStart(2, '0')
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/**
 * Title for a retired volume: the conversation's own name plus the day and
 * time it was sealed, so the chain reads as `<name>` followed by dated previous
 * volumes and two seals are told apart even within the same minute.
 * @param {string} base - the conversation title.
 * @param {number} now - seal timestamp.
 * @returns {string} a bounded title.
 */
export function retiredTitle(base, now) {
  const head = typeof base === 'string' && base.trim() !== '' ? base.trim() : '对话'
  return [...`${head} ${dateStamp(now)}`].slice(0, MAX_TITLE).join('')
}

/**
 * Read a request body as JSON, bounded and without trusting its shape.
 * @param {import('node:http').IncomingMessage} request - the incoming request.
 * @returns {Promise<unknown>} the parsed value, or undefined when absent or invalid.
 */
async function readJsonBody(request) {
  return await new Promise((resolve) => {
    const chunks = []
    let total = 0
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    request.on('data', (chunk) => {
      if (settled) return
      total += chunk.byteLength
      if (total > MAX_BODY_BYTES) {
        finish(undefined)
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (settled) return
      try {
        finish(JSON.parse(Buffer.concat(chunks.map(chunk => Buffer.from(chunk))).toString('utf8')))
      } catch {
        finish(undefined)
      }
    })
    request.on('error', () => { finish(undefined) })
  })
}

/**
 * Whether a persistence read failed because the stored Session does not exist.
 * @param {unknown} error - the thrown value.
 * @returns {boolean} true for the backend's not-found failure.
 */
function isPersistenceMiss(error) {
  if (typeof error !== 'object' || error === null) return false
  const name = /** @type {{ name?: unknown }} */ (error).name
  const code = /** @type {{ code?: unknown }} */ (error).code
  return name === 'SessionPersistenceNotFoundError' || code === 'SESSION_PERSISTENCE_NOT_FOUND' || code === 'ENOENT'
}

/**
 * Failure with a stable code the Client maps to a message.
 * @param {string} code - machine-readable reason.
 * @param {string} message - explanation for the log.
 */
class SealError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'SealError'
    this.code = code
  }
}

/**
 * Directory holding the durable automatic-seal journal.
 * @returns {string} an absolute path under the Harness home.
 */
function autoJournalDir() {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
    ? process.env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
  return join(home, 'storages', 'session-seal')
}

/**
 * Mirror automatic-seal decisions into the Host logger and a durable journal.
 *
 * The Host logger's exporter is deployment-owned and a bare console exporter
 * shows nothing at the default level, so the journal is the record an operator
 * reads after an automatic restart.
 * @param {import('@deepseek-ai/cordis').Context} ctx - the Host plugin context.
 * @returns {{ info: (message: string) => void, warn: (message: string) => void }} the logger.
 */
function createAutoLogger(ctx) {
  const dir = autoJournalDir()
  const write = (level, message) => {
    try {
      mkdirSync(dir, { recursive: true })
      appendFileSync(join(dir, 'journal.log'), `${new Date().toISOString()} ${level} ${message}\n`)
    } catch {
      // The journal is diagnostics; a failure to write must not block sealing.
    }
  }
  return {
    info(message) {
      ctx.logger?.info?.(message)
      write('info', message)
    },
    warn(message) {
      ctx.logger?.warn?.(message)
      write('warn', message)
    },
  }
}

/**
 * Mount the seal route and its Host operations.
 * @param {import('@deepseek-ai/cordis').Context} ctx - the Host plugin context.
 * @param {object} [config] - optional plugin configuration.
 */
export function apply(ctx, config) {
  const autoConfig = resolveAutoConfig(config)
  const sealing = new Set()

  /**
   * Seal one Session: build the smaller log, publish it as a new Agent, then
   * move the user's placement across and retire the old volume. Refuses a
   * second seal of the same Session while one is already in progress.
   * @param {import('@deepseek-ai/dsh-session').SessionId} sessionId - the volume to seal.
   * @param {{ dryRun?: boolean }} options - report only, without writing.
   * @returns {Promise<object>} the seal report.
   */
  const seal = async (sessionId, options = {}) => {
    if (sealing.has(sessionId)) {
      throw new SealError('BUSY', 'this session is already being sealed')
    }
    sealing.add(sessionId)
    try {
      return await sealNow(sessionId, options)
    } finally {
      sealing.delete(sessionId)
    }
  }

  /**
   * The seal implementation, called only through the per-Session guard above.
   * @param {import('@deepseek-ai/dsh-session').SessionId} sessionId - the volume to seal.
   * @param {{ dryRun?: boolean }} options - report only, without writing.
   * @returns {Promise<object>} the seal report.
   */
  const sealNow = async (sessionId, options = {}) => {
    const agents = ctx.get('agents')
    if (agents === undefined) throw new SealError('NO_AGENTS', 'the Agent registry is not mounted')
    const persistence = ctx.get('sessionPersistence')
    if (persistence === undefined) throw new SealError('NO_PERSISTENCE', 'session persistence is not mounted')

    const live = ctx.get('sessions')?.get(sessionId)
    const running = agents.get(sessionId)?.status === 'running'
    if (running) {
      throw new SealError('BUSY', 'this session is running a turn; wait for it to finish before sealing')
    }

    /* Read the stored log. A live Session is the authority while it exists, but
       its own suffix may outrun the handle, so prefer the stored log and fall
       back to the live one only when persistence has not materialized yet. */
    let events
    let header
    let inheritedEventCount = 0
    try {
      const handle = await persistence.open(sessionId, 'read')
      try {
        const read = await handle.read(0, undefined)
        events = read.events
        header = handle.header
        inheritedEventCount = handle.inheritedEventCount
      } finally {
        await handle.close()
      }
    } catch (error) {
      /* Identify a storage miss without importing the persistence package: a
         `link:`-installed plugin does not resolve the Host's own dependency
         tree, so the class identity is matched by name rather than by binding.
         A Session that is live but not yet materialized is read from the memory
         copy; an id that is neither stored nor live is simply not found. */
      if (!isPersistenceMiss(error)) throw error
      if (live === undefined) {
        throw new SealError('NOT_FOUND', `session "${String(sessionId)}" is not stored`)
      }
      // oxlint-disable-next-line typescript/no-deprecated -- no async reader for a live Session's full log
      events = live.snapshotEvents()
      header = live.header
      inheritedEventCount = live.inheritedEventCount
    }
    if (events === undefined || header === undefined) {
      throw new SealError('NOT_FOUND', `session "${String(sessionId)}" is not stored`)
    }

    const now = Date.now()
    const baseTitle = bareTitle(titleOf(events))
    let built
    try {
      built = buildSealSeed(events, { title: baseTitle, now })
    } catch (error) {
      if (error instanceof SealCoreError) throw new SealError(error.code, error.message)
      throw error
    }
    if (built.stats.turnsAfterCheckpoint === 0) {
      throw new SealError('NOTHING_TO_SEAL', 'no complete turn has finished since the newest compaction checkpoint')
    }
    const report = { ...built.stats, sourceSessionId: sessionId, title: baseTitle }
    if (options.dryRun === true) return report

    /* Publish the new volume through the same composition the source ran, so
       its tools, prompt, and model route match what the user was just using. */
    const workspace = workspaceOf(ctx, sessionId)
    const effectivePreset = currentAgentPreset(events) ?? header.agentPreset
    const composition = await composeFor(ctx, effectivePreset)
    const childId = `session-${randomUUID()}`
    const created = await agents.create({
      sessionId: childId,
      seed: built.events,
      inheritedEventCount: 0,
      meta: {
        ...(header.cwd === undefined ? {} : { cwd: header.cwd }),
        ...(effectivePreset === undefined ? {} : { agentPreset: effectivePreset }),
        /* The volume chain lives in the header. `origin` stays unset: an
           ordinary Session that remembers which volume preceded it, never a
           subagent the lists would hide. */
        parentSession: sessionId,
      },
      agentOptions: options.agentOptions ?? agentOptionsFor(ctx, events),
      setup: composition.setup,
    })
    const newSessionId = created.agent.id

    await attachWorkspace(workspace, newSessionId, ctx)
    await movePins(ctx, sessionId, newSessionId)
    const retiredTo = await retireOldVolume(ctx, sessionId, now, baseTitle)

    return { ...report, newSessionId, retiredTitle: retiredTo }
  }

  /**
   * The current title of a Session, read from its log (the durable source).
   * @param {readonly object[]} events - the Session's log.
   * @returns {string} its newest title, or an empty string when it has none.
   */
  function titleOf(events) {
    const event = [...events].reverse().find(candidate => candidate.type === 'session/title')
    const found = event?.data?.title
    return typeof found === 'string' ? found.trim() : ''
  }

  /**
   * Resolve the composition (tools and prompt) the sealed volume must run.
   * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
   * @param {string | undefined} agentPreset - effective preset identity, or undefined for the default.
   * @returns {Promise<{ setup?: Function }>} the setup callback, when presets are configured.
   */
  async function composeFor(ctx, agentPreset) {
    const presets = ctx.get('agentPresets')
    if (presets === undefined) return {}
    const resolved = await presets.resolve(agentPreset)
    return {
      setup: async (agentCtx) => {
        await presets.mount(agentCtx, resolved.id)
      },
    }
  }

  /**
   * The model route the new volume starts on.
   *
   * The sealed log records the source's current route as a `model/selection`, so
   * the Agent is created on that same route. Passing it as live options as well
   * keeps creation self-consistent: the loop never starts on a route the log
   * contradicts, and the deployment default only applies to a source log that
   * records no route at all.
   * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
   * @param {readonly object[]} events - the source log.
   * @returns {{ provider?: string, model?: string, reasoningEffort?: string }} the route to create on.
   */
  function agentOptionsFor(ctx, events) {
    const route = currentModelRoute(events)
    if (route !== undefined) return route
    const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
    return selection === undefined ? {} : { provider: selection.provider, model: selection.model }
  }

  /**
   * The Workspace the retired volume belongs to, resolved before any write so a
   * seal never publishes a Session it then cannot place.
   * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
   * @param {import('@deepseek-ai/dsh-session').SessionId} sessionId - the volume being sealed.
   * @returns {{ attachSession: (id: string) => Promise<void> } | undefined} its Workspace.
   */
  function workspaceOf(ctx, sessionId) {
    const registry = ctx.get('workspaceRegistry')
    if (registry === undefined) return undefined
    return registry.list().find(candidate => candidate.sessionIds.includes(sessionId))
  }

  /**
   * Put the new volume where the retired one was. A volume the registry does not
   * account for (a Session attached before its directory was registered) leaves
   * the new one ungrouped, which the list still shows.
   * @param {{ attachSession: (id: string) => Promise<void> } | undefined} workspace - its Workspace.
   * @param {import('@deepseek-ai/dsh-session').SessionId} targetId - the new volume.
   * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
   */
  async function attachWorkspace(workspace, targetId, ctx) {
    if (workspace === undefined) return
    try {
      await workspace.attachSession(targetId)
    } catch (error) {
      ctx.logger?.warn?.(`session-seal: the new volume is not in its Workspace: ${String(error)}`)
    }
  }

  /**
   * Move the pin from the retired volume to its replacement without moving the
   * row on the board: the new id inherits the old id's slot memory.
   * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
   * @param {import('@deepseek-ai/dsh-session').SessionId} sourceId - the retired volume.
   * @param {import('@deepseek-ai/dsh-session').SessionId} targetId - the new volume.
   */
  async function movePins(ctx, sourceId, targetId) {
    const registry = ctx.get('workspaceRegistry')
    if (registry === undefined) return
    const wasPinned = registry.pinnedSessionIds.includes(sourceId)
    if (wasPinned) await registry.pinSession(targetId)
    if (wasPinned) {
      try {
        await registry.unpinSession(sourceId)
      } catch (error) {
        ctx.logger?.warn?.(`session-seal: could not unpin the retired volume: ${String(error)}`)
      }
      await moveBoardSlot(ctx, sourceId, targetId)
    }
  }

  /**
   * Hand the retired volume's board slot to the new volume.
   *
   * The board's order and custom groups live in the pinned-sessions layout, not
   * in the pin set: a freshly pinned Session therefore lands in the ungrouped
   * bucket at the end. Swapping the id in both the global order and whichever
   * group held the retired volume keeps the new volume exactly where the user
   * had the old one.
   * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
   * @param {import('@deepseek-ai/dsh-session').SessionId} sourceId - the retired volume.
   * @param {import('@deepseek-ai/dsh-session').SessionId} targetId - the new volume.
   * @returns {Promise<void>} resolution after the layout write attempt.
   */
  async function moveBoardSlot(ctx, sourceId, targetId) {
    const layout = ctx.reflect.get('pinnedSessionLayout')
    if (layout === undefined) return
    try {
      const current = await layout.read()
      const swap = (ids) => ids.map((id) => id === sourceId ? targetId : id)
      const order = swap(current.pinboardOrder ?? [])
      const members = Object.fromEntries(Object.entries(current.pinboardGroupMembers ?? {})
        .map(([group, ids]) => [group, swap(ids)]))
      await layout.replace({ ...current, pinboardOrder: order, pinboardGroupMembers: members })
    } catch (error) {
      ctx.logger?.warn?.(`session-seal: could not keep the board slot: ${String(error)}`)
    }
  }

  /**
   * Title the retired volume `<name> <yyyy-mm-dd HH:mm:ss>`, so the chain shows when each
   * previous volume was sealed while the live one keeps the bare name.
   *
   * The retired volume is usually not live — sealing reads it from storage — so
   * this appends the title event itself rather than going through the title
   * service, which only accepts a live Session.
   * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
   * @param {import('@deepseek-ai/dsh-session').SessionId} sessionId - the retired volume.
   * @param {string} base - the conversation title.
   * @param {number} now - seal timestamp.
   * @returns {Promise<string>} the title applied, or the base when it could not be written.
   */
  async function renameRetiredVolume(ctx, sessionId, base, now) {
    const title = retiredTitle(base, now)
    const live = ctx.get('sessions')?.get(sessionId)
    const titles = ctx.get('sessionTitle')
    try {
      if (live !== undefined && titles !== undefined) {
        titles.rename(live, title)
        return title
      }
      const persistence = ctx.get('sessionPersistence')
      if (persistence === undefined) return base
      const handle = await persistence.open(sessionId, 'write')
      try {
        const read = await handle.read(0, undefined)
        const nextSeq = read.events.length
        await handle.append([{
          type: 'session/title',
          seq: nextSeq,
          time: now,
          data: { title, messageSeqs: [], source: { kind: 'user' } },
        }])
        await handle.flush()
      } finally {
        await handle.close()
      }
      return title
    } catch (error) {
      ctx.logger?.warn?.(`session-seal: could not title the retired volume: ${String(error)}`)
      return base
    }
  }


  /**
   * Retire one volume: title it with its seal date, then archive it.
   *
   * Archiving is what takes it out of the workspace list and out of the model's
   * reach; the board still lists it under the live volume, where it can be read
   * as history.
   * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
   * @param {import('@deepseek-ai/dsh-session').SessionId} sourceId - the retired volume.
   * @param {number} now - seal timestamp.
   * @param {string} base - the conversation title.
   * @returns {Promise<string>} the title it now carries.
   */
  async function retireOldVolume(ctx, sourceId, now, base) {
    const title = await renameRetiredVolume(ctx, sourceId, base, now)
    const registry = ctx.get('workspaceRegistry')
    if (registry !== undefined) {
      try {
        await registry.archiveSession(sourceId, { stopActivity: true })
      } catch (error) {
        ctx.logger?.warn?.(`session-seal: could not archive "${String(sourceId)}": ${String(error)}`)
      }
    }
    return title
  }

  const autoLogger = createAutoLogger(ctx)
  /**
   * Fallback for hosts without restartControl/appExit (restart-button disabled):
   * schedule `systemctl restart dsh-web` on a transient systemd timer outside
   * this Host's cgroup, so the restart is not killed with the caller.
   * @returns {Promise<{ ok: boolean, unit?: string, error?: string }>} scheduling outcome.
   */
  function restartThroughSystemd() {
    return new Promise((resolve) => {
      const unit = `dsh-session-seal-restart-${String(process.pid)}-${String(Date.now())}`
      const service = process.env.DSH_WEB_UNIT || 'dsh-web'
      execFile('systemd-run', [
        '--quiet', '--collect', `--unit=${unit}`, '--timer-property=AccuracySec=10ms',
        '--on-active=500ms', '--description=session-seal restart',
        '/bin/systemctl', 'restart', service,
      ], (error) => {
        if (error) {
          autoLogger.warn(`session-seal: systemd restart fallback failed: ${String(error)}`)
          resolve({ ok: false, error: String(error) })
          return
        }
        resolve({ ok: true, unit })
      })
    })
  }
  const autoSealer = createAutoSealer({ ctx, seal, config: autoConfig, logger: autoLogger, requestRestart: restartThroughSystemd })
  ctx.effect(() => {
    const disposeStatus = ctx.on('agent/status', ({ agent, status }) => {
      if (status !== 'idle') return
      if (!autoConfig.enabled) return
      void autoSealer.checkSession(agent.id).catch((error) => {
        autoLogger.warn(`session-seal: idle check failed for "${String(agent.id)}": ${String(error)}`)
      })
    }, { global: true })
    autoSealer.start()
    return () => {
      disposeStatus?.()
      autoSealer.dispose()
    }
  }, 'session-seal: auto seal')

  if (autoConfig.enabled) {
    autoLogger.info(
      `session-seal: auto seal enabled (threshold ${(autoConfig.thresholdBytes / (1024 * 1024)).toFixed(1)} MiB, `
      + `scan every ${String(Math.round(autoConfig.scanIntervalMs / 1000))} s, restart after seal: ${String(autoConfig.restartAfterSeal)})`,
    )
  }

  ctx.inject(['webServer', 'connection'], (host) => {
    const webServer = host.webServer
    const connection = host.connection
    const unregister = webServer.register({
      kind: 'prefix',
      path: ROUTE_PATH,
      auth: 'required',
      handler: async (request, response, peer) => {
        const send = (status, body) => {
          const payload = `${JSON.stringify(body)}\n`
          response.writeHead(status, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Content-Length': String(Buffer.byteLength(payload)),
          })
          response.end(payload)
        }
        if (request.method !== 'POST') {
          response.writeHead(405, { Allow: 'POST' })
          response.end()
          return
        }
        /* Sealing writes durable state for the whole Session, so it needs the
           same credential as any other browser call. DSH WebServer authenticates
           this route before invoking the handler and passes the admitted Peer;
           older hosts have no route auth and pass no Peer, so they keep the
           direct admission check. Calling connection.admit() on a host whose
           route already authenticated us fails in current Cordis because the
           connection service exposes authentication only to its injected owner. */
        if (peer !== undefined && peer.principal?.kind !== 'owner') {
          send(403, { error: 'FORBIDDEN' })
          return
        }
        if (peer === undefined) {
          const admission = connection?.admit?.({ headers: request.headers })
          if (admission === undefined || 'rejection' in admission) {
            send(admission !== undefined && 'rejection' in admission ? admission.rejection : 401, { error: 'UNAUTHORIZED' })
            return
          }
        }
        const body = await readJsonBody(request)
        const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : undefined
        if (sessionId === undefined || sessionId === '') {
          send(400, { error: 'sessionId is required' })
          return
        }
        try {
          send(200, await seal(sessionId, { dryRun: body?.dryRun === true }))
        } catch (error) {
          if (error instanceof SealError) {
            send(409, { error: error.code, message: error.message })
            return
          }
          ctx.logger?.warn?.(`session-seal: "${sessionId}" failed: ${String(error)}`)
          send(500, { error: 'SEAL_FAILED', message: String(error) })
        }
      },
    })
    host.effect(() => () => { unregister() }, 'session-seal: route')

    /* A seal is also reachable from a Host-side caller (a script, a future tool)
       without going through HTTP. */
    host.effect(() => host.reflect.provide('sessionSeal', { seal }), 'session-seal: service')
  })
}

/**
 * Services this half reads. All are resolved per request, so a missing one
 * fails that request with a stable code instead of stopping the plugin: the
 * route must exist even when, say, the workspace registry is not mounted.
 */
export const inject = ['webServer', 'agents', 'sessions', 'sessionPersistence']
