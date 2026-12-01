/**
 * Composer history, Host half: one durable record of the prompts a human sent,
 * shared by every paired device, plus the read route the browser half queries.
 *
 * The record is derived data, never a Session log write: a `user/message`
 * event is observed through the post-commit `session/event` feed and copied
 * into this plugin's own JSON file under `$DSH_HOME`. Nothing here can make a
 * stored Session unreadable, which is the failure a plugin-private Session
 * event type caused once already.
 *
 * Two consumers:
 *
 * - the browser half asks for a bounded page of matching prompts while the
 *   user is in `Ctrl+R`, so the search reaches sessions this device never
 *   opened;
 * - nothing else: the per-session list is derived in the browser from the
 *   event window already loaded there.
 *
 * @module @yf-river/dsh-composer-history
 */

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Exact Fetch route the browser half reads through. */
const ROUTE_PATH = '/api/composer-history'

/** Bumped only when an older record cannot be read as the current one. */
const RECORD_VERSION = 1

/** Upper bounds keep one long-running profile from growing without limit. */
const MAX_ENTRIES = 5000
const MAX_TEXT_CHARS = 8000
/** The whole record stays small enough to rewrite in one debounced write. */
const MAX_RECORD_BYTES = 8 * 1024 * 1024
const MAX_QUERY_CHARS = 200
const MAX_LIMIT = 300
const DEFAULT_LIMIT = 40

/** How long a burst of prompts is folded into one file write. */
const WRITE_DEBOUNCE_MS = 800

/**
 * Visible text of one user message: text blocks only, concatenated.
 * Image and file blocks carry no text of their own.
 * @param {unknown} message - one `user/message` payload.
 * @returns {string} the prompt text, or an empty string when it has none.
 */
function textOf(message) {
  if (message === null || typeof message !== 'object') return ''
  const content = message.content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    if (block.type !== 'text' || typeof block.text !== 'string') continue
    parts.push(block.text)
  }
  return parts.join('\n').slice(0, MAX_TEXT_CHARS)
}

/**
 * Validate one stored record into a prompt list, oldest first.
 * An unreadable record degrades to an empty history rather than failing the
 * Host: the file is disposable derived data.
 * @param {unknown} raw - parsed JSON from the record file.
 * @returns {Array<{text: string, sessionId: string, time: number}> | undefined} the list, or undefined when the record cannot be read.
 */
function readRecord(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  if (raw.version !== RECORD_VERSION || !Array.isArray(raw.items)) return undefined
  const items = []
  for (const item of raw.items) {
    if (item === null || typeof item !== 'object') continue
    if (typeof item.text !== 'string' || item.text.trim() === '') continue
    if (typeof item.sessionId !== 'string' || item.sessionId === '') continue
    const time = typeof item.time === 'number' && Number.isFinite(item.time) ? item.time : 0
    items.push({ text: item.text.slice(0, MAX_TEXT_CHARS), sessionId: item.sessionId, time })
    if (items.length >= MAX_ENTRIES) break
  }
  return items
}

/**
 * Drop the oldest prompts until the record fits its byte budget.
 * @param list - the record, oldest first; trimmed in place.
 * @returns the same list.
 */
function trimToBudget(list) {
  let bytes = list.reduce((total, entry) => total + entry.text.length + entry.sessionId.length + 64, 0)
  while (bytes > MAX_RECORD_BYTES && list.length > 1) {
    const dropped = list.shift()
    bytes -= dropped.text.length + dropped.sessionId.length + 64
  }
  return list
}

/**
 * Own the prompt record and its read route.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 */
export async function apply(ctx) {
  const file = ctx.dshHomePath('storages', 'composer-history', 'prompts.json')
  /** Oldest first; the newest prompt sits at the end. */
  let items
  let writing = Promise.resolve()
  let timer

  /** Read the record once per process; later reads come from memory. */
  const load = async () => {
    if (items !== undefined) return items
    try {
      items = readRecord(JSON.parse(await readFile(file, 'utf8'))) ?? []
      if (items === undefined) items = []
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        ctx.logger?.warn?.(`composer-history: prompt record unreadable: ${String(error?.code ?? 'unknown')}`)
      }
      items = []
    }
    return items
  }
  const ready = load()

  /** Write the record atomically: sibling temp file, then rename. */
  const persist = () => {
    const snapshot = trimToBudget(items ?? [])
    const run = async () => {
      await mkdir(dirname(file), { recursive: true })
      const temporary = `${file}.${String(process.pid)}.${String(Date.now())}.tmp`
      try {
        await writeFile(temporary, `${JSON.stringify({ version: RECORD_VERSION, items: snapshot })}\n`, {
          encoding: 'utf8',
          mode: 0o600,
        })
        await rename(temporary, file)
      } catch (error) {
        await rm(temporary, { force: true })
        throw error
      }
    }
    const next = writing.then(run, run)
    writing = next.then(() => undefined, () => undefined)
    return next
  }

  /** Fold a burst of appends into one write. */
  const schedule = () => {
    if (timer !== undefined) return
    timer = setTimeout(() => {
      timer = undefined
      void persist().catch((error) => {
        ctx.logger?.warn?.(`composer-history: could not store the prompt record: ${String(error)}`)
      })
    }, WRITE_DEBOUNCE_MS)
    if (typeof timer.unref === 'function') timer.unref()
  }

  /**
   * Append one prompt, keeping the newest occurrence of a repeated text.
   * @param {string} text - the prompt as sent.
   * @param {string} sessionId - the Session it was sent to.
   * @param {number} time - the event time.
   */
  const record = (text, sessionId, time) => {
    if (text.trim() === '') return
    const list = items
    if (list === undefined) return
    const existing = list.findIndex(entry => entry.text === text)
    if (existing >= 0) list.splice(existing, 1)
    list.push({ text, sessionId, time })
    if (list.length > MAX_ENTRIES) list.splice(0, list.length - MAX_ENTRIES)
    schedule()
  }

  ctx.effect(() => {
    const dispose = ctx.on('session/event', (session, event) => {
      if (event === null || typeof event !== 'object' || event.type !== 'user/message') return
      const source = event.data?.source
      if (source === null || typeof source !== 'object' || source.kind !== 'user') return
      const text = textOf(event.data)
      if (text.trim() === '') return
      const sessionId = typeof session?.id === 'string' ? session.id : ''
      const time = typeof event.time === 'number' ? event.time : Date.now()
      void ready.then(() => { record(text, sessionId, time) })
    })
    return () => {
      dispose()
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
    }
  }, 'composer-history: prompt feed')

  // One backfill per boot, after the record has been read once so the appends
  // land in the loaded list rather than racing the first read.
  ctx.effect(() => {
    let cancelled = false
    void ready.then(() => {
      if (cancelled) return
      return backfill(ctx, record)
    }).catch((error) => {
      ctx.logger?.warn?.(`composer-history: backfill failed: ${String(error)}`)
    })
    return () => { cancelled = true }
  }, 'composer-history: stored-log backfill')

  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTE_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const url = new URL(request.url, 'http://localhost')
      const query = (url.searchParams.get('q') ?? '').slice(0, MAX_QUERY_CHARS).trim().toLowerCase()
      const requested = Number.parseInt(url.searchParams.get('limit') ?? '', 10)
      const limit = Number.isFinite(requested) && requested > 0
        ? Math.min(requested, MAX_LIMIT)
        : DEFAULT_LIMIT
      const list = await load()
      const found = []
      for (let index = list.length - 1; index >= 0 && found.length < limit; index -= 1) {
        const entry = list[index]
        if (query !== '' && !entry.text.toLowerCase().includes(query)) continue
        found.push({ text: entry.text, sessionId: entry.sessionId, time: entry.time })
      }
      return Response.json({ items: found })
    },
  }), 'composer-history: query route')
}

/**
 * Backfill the record from stored Session logs once at boot.
 *
 * Live `session/event` traffic only covers what happens after this process
 * started, so a fresh install would otherwise show an empty history until the
 * user talks again. Reading stored logs is the durable source of the same
 * facts; a Session that cannot be read is skipped rather than failing the boot.
 * @param ctx - Host plugin context.
 * @param record - appends one prompt to the live record.
 */
async function backfill(ctx, record) {
  const persistence = ctx.get('sessionPersistence')
  if (persistence === undefined) return
  let stored
  try {
    stored = await persistence.list()
  } catch (error) {
    ctx.logger?.warn?.(`composer-history: could not list stored sessions: ${String(error)}`)
    return
  }
  const ordered = [...stored].sort((left, right) => {
    const a = typeof left?.header?.createdAt === 'number' ? left.header.createdAt : 0
    const b = typeof right?.header?.createdAt === 'number' ? right.header.createdAt : 0
    return a - b
  })
  for (const entry of ordered) {
    const id = entry?.header?.id
    if (typeof id !== 'string' || id === '') continue
    try {
      const handle = await persistence.open(id, 'read')
      try {
        const { events } = await handle.read(0, undefined)
        for (const event of events) {
          if (event?.type !== 'user/message') continue
          if (event.data?.source?.kind !== 'user') continue
          const text = textOf(event.data)
          if (text.trim() === '') continue
          record(text, id, typeof event.time === 'number' ? event.time : 0)
        }
      } finally {
        await handle.close()
      }
    } catch (error) {
      ctx.logger?.warn?.(`composer-history: could not read session ${String(id)}: ${String(error)}`)
    }
  }
}

/** Services this half needs before it can mount its feed and route. */
export const inject = ['connection']
