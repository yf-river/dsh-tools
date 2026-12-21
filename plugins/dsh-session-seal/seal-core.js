/**
 * Pure seal computation: rebuild a long Session's model-visible history as a
 * fresh, structurally valid log.
 *
 * Compaction already stops the MODEL from seeing shadowed history, but the
 * append-only log keeps every shadowed event forever, so opening, searching,
 * and indexing a long Session pay for events nobody reads. A seal writes a new
 * Session holding the current surface plus only the scaffolding the stored
 * format requires. The source log is never modified.
 *
 * The sealed log is rebuilt rather than sliced. Surface order is not seq order —
 * a replacement can put a later event where an earlier one stood — so a copy
 * cannot both preserve model-visible order and keep the turn/step/tool nesting
 * the format validates. Rebuilding from the folded surface, in surface order,
 * with scaffolding this module emits, satisfies both.
 *
 * This module is pure and dependency-free so it can be exercised directly
 * against a stored log.
 * @module dsh-session-seal/seal-core
 */

/** Event types that may join the model-visible surface. */
const SURFACE_TYPES = new Set([
  'system/message',
  'developer/message',
  'user/message',
  'assistant/message',
  'tool/result',
])

/**
 * Per-Session state a sealed volume inherits, newest value only.
 *
 * Each of these is read by a projection whose fold takes the last event and
 * whose value the user set deliberately. Without the carry, sealing would
 * silently reset them to the deployment default: a tool approval policy would
 * revert to prompting, and a plan or todo list the user was tracking would
 * vanish from the volume that inherited everything else. `agent-preset/selected`
 * belongs here too: the header keeps the preset the Session started with, so a
 * volume that did not carry the newest selection ran on the original preset
 * instead of the one the user had switched to.
 */
const CARRIED_STATE_EVENTS = ['sandbox/mode', 'approval/policy', 'team/mode', 'plan/mode', 'todo/write', 'agent-preset/selected']

/**
 * A model route, with effort only when one was chosen.
 * @param {unknown} provider - provider route.
 * @param {unknown} model - provider-owned model id.
 * @param {unknown} reasoningEffort - explicit effort, when the log recorded one.
 * @returns {{ provider: string, model: string, reasoningEffort?: string } | undefined} the route, or undefined when either half is not a name.
 */
function modelRoute(provider, model, reasoningEffort) {
  if (typeof provider !== 'string' || provider === '') return undefined
  if (typeof model !== 'string' || model === '') return undefined
  return { provider, model, ...typeof reasoningEffort === 'string' && reasoningEffort !== '' ? { reasoningEffort } : {} }
}

/**
 * The route one recorded request used, omitting an effort the adapter defaulted.
 * @param {object} header - an `EpochHeader`.
 * @returns {{ provider: string, model: string, reasoningEffort?: string } | undefined} its route.
 */
function routeOfHeader(header) {
  const config = header?.config
  if (typeof config !== 'object' || config === null) return undefined
  const defaulted = header?.adapterDefaults?.reasoningEffort === true
  return modelRoute(config.provider, config.model, defaulted ? undefined : config.reasoningEffort)
}

/**
 * Whether two routes name the same provider, model, and explicit effort.
 * @param {object | undefined} left - first route.
 * @param {object | undefined} right - second route.
 * @returns {boolean} whether both routes agree.
 */
function sameRoute(left, right) {
  if (left === undefined || right === undefined) return false
  return left.provider === right.provider && left.model === right.model
    && left.reasoningEffort === right.reasoningEffort
}

/**
 * The model route a volume is currently running on.
 *
 * Mirrors the `modelSelection` projection: a recorded selection becomes the
 * pending choice, a request header retires a matching one, and the effective
 * route is the pending choice over the route the latest request used. The
 * sealed volume continues on that route rather than on whatever default the
 * deployment happens to hold, because a seal must not change the model under
 * the user at the moment the history did not change.
 * @param {readonly object[]} events - the source log.
 * @returns {{ provider: string, model: string, reasoningEffort?: string } | undefined} the route, or undefined when the log records none.
 */
export function currentModelRoute(events) {
  let pending
  let lastUsed
  for (const event of events) {
    if (event.type === 'model/selection') {
      if (!sameRoute(pending, event.data)) pending = modelRoute(event.data?.provider, event.data?.model, event.data?.reasoningEffort)
      continue
    }
    if (event.type !== 'request/header') continue
    lastUsed = routeOfHeader(event.data?.header)
    if (sameRoute(pending, lastUsed)) pending = undefined
  }
  return pending ?? lastUsed
}

/**
 * The preset a volume is currently running on.
 *
 * The header records the preset the Session started with; a later
 * `agent-preset/selected` event is the user's explicit switch and wins. Sealing
 * must keep the effective preset rather than the original header value, or the
 * new volume silently falls back to the preset the Session was created with.
 * @param {readonly object[]} events - the source log.
 * @returns {string | undefined} the newest selected preset, or undefined when the log never recorded one.
 */
export function currentAgentPreset(events) {
  const selected = events.findLast(event => event.type === 'agent-preset/selected')
  const preset = selected?.data?.agentPreset
  return typeof preset === 'string' && preset !== '' ? preset : undefined
}

/** The exact body a repair tool result must carry when its call never started. */
const NOT_STARTED_TEXT = 'The tool call was interrupted before the Harness recorded it as started. Retry it if it is still needed.'

/** Why a seal could not be computed. */
export class SealCoreError extends Error {
  /**
   * @param {string} code - stable machine-readable reason.
   * @param {string} message - human-readable explanation.
   */
  constructor(code, message) {
    super(message)
    this.name = 'SealCoreError'
    this.code = code
  }
}

/**
 * Project the log into model-visible node seqs in surface order.
 *
 * Mirrors the store's fold for node membership: an `append` marker appends its
 * seq, a `replace` marker swaps the cited positional range for its own seq.
 * @param {readonly object[]} events - a complete contiguous event log.
 * @returns {number[]} surface node seqs in model-visible order.
 */
export function foldSurface(events) {
  /** @type {number[]} */
  const nodes = []
  for (const event of events) {
    const op = event.surfaceOp
    if (op === undefined) continue
    if (op === 'append') {
      nodes.push(event.seq)
      continue
    }
    if (typeof op !== 'object' || op === null || op.op !== 'replace') {
      throw new SealCoreError('BAD_SURFACE', `event ${String(event.seq)} carries an unknown surfaceOp`)
    }
    const start = nodes.indexOf(op.startSeq)
    const end = nodes.indexOf(op.endSeq)
    if (start < 0 || end < 0 || start > end) {
      throw new SealCoreError('BAD_SURFACE', `event ${String(event.seq)} replaces a range that is not on the surface`)
    }
    nodes.splice(start, end - start + 1, event.seq)
  }
  return nodes
}

/**
 * Locate the newest compaction checkpoint.
 * @param {readonly object[]} events - the complete log.
 * @returns {{ summarySeq: number, cut: number }} the summary event and its cut.
 * @throws {SealCoreError} when the log holds no usable checkpoint.
 */
export function locateCut(events) {
  const summary = events.filter(event => event.type === 'compaction/summary').at(-1)
  if (summary === undefined) {
    throw new SealCoreError('NO_COMPACTION', 'this session has no compaction summary yet, so there is nothing to seal')
  }
  const cut = summary.data?.shadowedRange?.end
  if (typeof cut !== 'number' || !Number.isSafeInteger(cut) || cut < 0) {
    throw new SealCoreError('BAD_SUMMARY', 'the newest compaction summary records no shadowed range end')
  }
  return { summarySeq: summary.seq, cut }
}

/**
 * Every tool call one assistant message advertises.
 * @param {object} event - an assistant/message event.
 * @returns {{ id: string, name: string, arguments: unknown }[]} its tool calls.
 */
function advertisedCalls(event) {
  const calls = []
  for (const block of event.data?.message?.content ?? []) {
    if (block?.type !== 'tool-call' || typeof block.id !== 'string') continue
    calls.push({ id: block.id, name: block.name, arguments: block.arguments })
  }
  return calls
}

/**
 * Build the event log for a sealed volume.
 *
 * The result holds the whole current surface in surface order, plus one turn
 * and the steps and tool lifecycles that surface implies. Nothing else from the
 * source log is copied: log-only bookkeeping (jobs, deliveries, workflow
 * telemetry) describes work that already finished.
 * @param {readonly object[]} events - the complete source log, seqs from zero.
 * @param {{ title?: string, now?: number }} [options] - title to pin and the event timestamp.
 * @returns {{ events: object[], stats: object }} the sealed log and what it dropped.
 * @throws {SealCoreError} when the log cannot be sealed safely.
 */
export function buildSealSeed(events, options = {}) {
  if (events.length === 0) throw new SealCoreError('EMPTY_LOG', 'the session log is empty')
  const nodes = foldSurface(events)
  if (nodes.length === 0) throw new SealCoreError('EMPTY_SURFACE', 'the session surface holds no messages')
  const { summarySeq, cut } = locateCut(events)
  const bySeq = new Map(events.map(event => [event.seq, event]))

  const checkpointSeq = nodes.find((seq) => {
    const event = bySeq.get(seq)
    return event?.type === 'user/message' && event.surfaceOp?.op === 'replace' && seq > cut
  })
  if (checkpointSeq === undefined) {
    throw new SealCoreError('NO_CHECKPOINT', 'the compaction checkpoint message is not on the surface')
  }
  const headSeq = nodes[0]
  if (bySeq.get(headSeq)?.type !== 'system/message') {
    throw new SealCoreError('NO_SYSTEM_HEAD', 'the first surface node is not the system prompt')
  }

  const now = options.now ?? Date.now()
  /** @type {object[]} */
  const seed = []
  /** Open turn and step numbers for the events being emitted. */
  const numbering = { turn: 1, step: 0 }
  let stepOpen = false
  /** Tool calls one emitted assistant message advertised but has not resolved. */
  let pending = []

  const push = (type, data, extra = {}) => {
    seed.push({ type, seq: seed.length, time: extra.time ?? now, ...extra.surface ? { surfaceOp: 'append' } : {}, data })
  }
  const openStep = () => {
    if (stepOpen) return
    numbering.step += 1
    push('step/start', { turn: numbering.turn, step: numbering.step })
    stepOpen = true
  }
  const closeStep = () => {
    if (!stepOpen) return
    for (const call of pending) {
      /* A call whose result never made the surface cannot stay open: the format
         requires every advertised call to resolve, so it closes with the exact
         repair result the loop itself writes for an interrupted call. */
      const repairId = `interrupted-tool-result-${call.id}-0`
      push('tool/result', {
        turn: numbering.turn,
        step: numbering.step,
        error: { name: 'ToolNotStartedError', code: 'TOOL_NOT_STARTED', message: NOT_STARTED_TEXT },
        message: {
          id: repairId,
          role: 'tool',
          source: { kind: 'tool', callId: call.id },
          toolCallId: call.id,
          isError: true,
          content: [{ type: 'text', text: NOT_STARTED_TEXT }],
        },
      }, { surface: true })
    }
    pending = []
    push('step/end', { turn: numbering.turn, step: numbering.step })
    stepOpen = false
  }
  const coords = (data) => ({ ...data, turn: numbering.turn, step: numbering.step })

  push('turn/start', { turn: numbering.turn })
  /** Request headers already emitted, by source seq. */
  const headers = new Map()
  let droppedCalls = 0

  for (const seq of nodes) {
    const event = bySeq.get(seq)
    if (event === undefined) throw new SealCoreError('MISSING_EVENT', `surface node ${String(seq)} has no event`)
    const data = event.data ?? {}
    switch (event.type) {
      case 'system/message':
      case 'developer/message': {
        let payload = data
        if (event.type === 'developer/message') {
          const headerSeq = data.headerSeq
          if (typeof headerSeq === 'number') {
            if (!headers.has(headerSeq)) {
              const header = bySeq.get(headerSeq)
              if (header === undefined || header.type !== 'request/header') {
                throw new SealCoreError('BROKEN_HEADER_REF', `developer/message at ${String(seq)} cites a request header that is not in the log`)
              }
              openStep()
              headers.set(headerSeq, seed.length)
              push('request/header', coords(header.data ?? {}))
            }
            // The citation names a position in THIS log, not the source log.
            payload = { ...data, headerSeq: headers.get(headerSeq) }
          }
        }
        openStep()
        push(event.type, coords(payload), { surface: true, time: event.time })
        break
      }
      case 'user/message': {
        push('user/message', data, { surface: true, time: event.time })
        break
      }
      case 'assistant/message': {
        closeStep()
        openStep()
        const calls = advertisedCalls(event)
        push('assistant/message', coords(data), { surface: true, time: event.time })
        for (const call of calls) {
          push('tool/call', coords({ callId: call.id, name: call.name, arguments: call.arguments }))
        }
        /* A message whose results never reached the surface keeps its call: the
           model produced it, and the format closes it with the repair result
           closeStep emits when no real result arrives. */
        pending = calls
        break
      }
      case 'tool/result': {
        const callId = data.message?.toolCallId
        if (!pending.some(call => call.id === callId)) {
          /* A result whose advertising message is not on the surface has no
             lifecycle; the format refuses it and the model would read it out of
             context, so it is dropped rather than carried. */
          droppedCalls += 1
          break
        }
        openStep()
        push('tool/result', coords(data), { surface: true, time: event.time })
        pending = pending.filter(call => call.id !== callId)
        break
      }
      default:
        break
    }
  }
  closeStep()
  push('turn/end', { turn: numbering.turn, reason: { kind: 'completed' } })

  /* Per-Session state is carried, not recomputed: each of these is a choice the
     user made in this conversation, and a new volume without one silently falls
     back to the deployment default at the moment the history did not change.
     The newest of each is enough — every fold reads the last event — and they
     are placed after the surface so no turn sees them as content. */
  for (const type of CARRIED_STATE_EVENTS) {
    const newest = events.findLast(event => event.type === type)
    if (newest === undefined) continue
    push(type, newest.data ?? {})
  }

  /* The model route is carried the same way and for the same reason: it is a
     per-Session choice, not a deployment setting, so a volume that inherited the
     history but not the route would answer the same conversation on a different
     model the moment the user sealed it. Recording it here also makes the new
     log's own projection report the route the volume actually runs on. */
  const modelRoute = currentModelRoute(events)
  if (modelRoute !== undefined) push('model/selection', modelRoute)

  const title = typeof options.title === 'string' ? options.title.trim() : ''
  if (title !== '') {
    push('session/title', { title, messageSeqs: [], source: { kind: 'user' } })
  }

  const turnsAfter = events.filter(event => event.type === 'turn/end' && event.seq > cut).length
  return {
    events: seed,
    stats: {
      sourceEvents: events.length,
      sourceBytes: byteLength(events),
      sealedEvents: seed.length,
      sealedBytes: byteLength(seed),
      surfaceNodes: nodes.length,
      summarySeq,
      cut,
      checkpointSeq,
      droppedCalls,
      turnsAfterCheckpoint: turnsAfter,
      firstSeq: seed[0]?.type,
    },
  }
}

/**
 * Approximate serialized size of a value, for the seal report.
 * @param {unknown} value - any JSON-serializable value.
 * @returns {number} UTF-8 byte length of its JSON encoding.
 */
export function byteLength(value) {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}
