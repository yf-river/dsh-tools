/** 助理跨工作目录的历史会话检索：直接调用宿主的 sessionQuery，绕过工具层的 cwd 授权。 */
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { tool, type Tool } from './tools/tool.ts'

interface RecallSessionRecord {
  header: { id: string; cwd?: string; createdAt: number; origin?: string; agentPreset?: string }
  live: boolean
}
interface RecallMatch { sessionId: string; seq: number; type: string; time: number; text: string }
interface RecallSurfaceEvent { seq: number; type: string; time: number; data: Record<string, unknown> }
interface RecallQuery {
  listSessions(signal?: AbortSignal): Promise<RecallSessionRecord[]>
  searchSessions(request: { query: string; limit?: number }, exec?: { signal?: AbortSignal }):
    Promise<{ items: readonly { header: { id: string; cwd?: string; createdAt: number }; live: boolean; bestMatch: { snippet: string; seq: number; time: number } }[] }>
  filterEvents(sessionId: string, filters: readonly { kind: 'text'; text: string }[]): Promise<RecallMatch[]>
  readSurface(sessionId: string): Promise<{ session: { id: string; cwd?: string; createdAt: number; origin?: string }; events: readonly RecallSurfaceEvent[] }>
  readTitleSnapshots(sessionIds: readonly string[], signal?: AbortSignal):
    Promise<readonly ({ sessionId: string; status: 'fulfilled'; value: { title?: { title: string } } } | { sessionId: string; status: 'rejected' })[]>
}

const RecallArgs = z.object({
  query: z.string().trim().min(1).max(200).optional()
    .describe('Literal text to find in the user and assistant messages of sessions. Omit with no session_id to list recent sessions.'),
  session_id: z.string().min(1).optional()
    .describe('Read one session: its recent messages, or with query its matching messages.'),
  before_seq: z.number().int().min(0).optional()
    .describe('With session_id only: return messages before this seq, to page backwards in a long session.'),
  limit: z.number().int().min(1).max(50).default(10)
    .describe('Sessions to return when searching or listing; messages to return when reading one session.'),
  scan: z.number().int().min(1).max(200).default(30)
    .describe('How many recent sessions to scan when full-text search is disabled on this deployment.'),
}).strict()
type RecallArgs = z.infer<typeof RecallArgs>

const MAX_MESSAGE_CHARS = 2000
const snippet = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 400)

/** Extracts readable text from a message content block array, keeping only text parts. */
function blocksText(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content.map(block => {
    if (!block || typeof block !== 'object') return ''
    const item = block as { type?: unknown; text?: unknown }
    return item.type === 'text' && typeof item.text === 'string' ? item.text : ''
  }).filter(Boolean).join('\n')
}

/** Reads the visible role and text of one session surface event; tool calls and system events return undefined. */
function messageOf(event: RecallSurfaceEvent): { role: 'user' | 'assistant'; text: string } | undefined {
  const data = event.data as Record<string, unknown>
  if (event.type === 'user/message') return { role: 'user', text: blocksText(data.content) }
  if (event.type === 'assistant/message') {
    const message = data.message as { content?: unknown } | undefined
    return { role: 'assistant', text: blocksText(message?.content) }
  }
  return undefined
}

/** Lists titles for the given sessions, tolerating individual observation failures. */
async function titlesOf(query: RecallQuery, ids: readonly string[], signal: AbortSignal): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  if (!ids.length) return result
  try {
    for (const entry of await query.readTitleSnapshots(ids, signal)) {
      if (entry.status === 'fulfilled' && entry.value.title?.title) result.set(entry.sessionId, entry.value.title.title)
    }
  } catch { /* a missing title must not fail the recall read. */ }
  return result
}

/** Whether a failure means this deployment disabled full-text search (openAt: never). */
function searchDisabled(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'SESSION_QUERY_SEARCH_DISABLED'
}

/** Runs the assistant recall read against a sessionQuery service. */
export async function runRecall(query: RecallQuery, args: RecallArgs, signal: AbortSignal): Promise<Record<string, unknown>> {
  if (args.session_id) {
    const sessionId = args.session_id as never
    if (args.query) {
      const docs = await query.filterEvents(sessionId, [{ kind: 'text', text: args.query }])
      const title = (await titlesOf(query, [args.session_id], signal)).get(args.session_id) ?? ''
      return { session_id: args.session_id, title, matches: docs.slice(-args.limit).map(doc => ({
        seq: doc.seq, type: doc.type, time: new Date(doc.time).toISOString(), text: snippet(doc.text) })) }
    }
    const surface = await query.readSurface(sessionId)
    const messages = surface.events
      .filter(event => args.before_seq === undefined || event.seq < args.before_seq)
      .flatMap(event => {
        const message = messageOf(event)
        return message && message.text.trim() ? [{ seq: event.seq, role: message.role, time: new Date(event.time).toISOString(),
          text: message.text.length > MAX_MESSAGE_CHARS ? message.text.slice(0, MAX_MESSAGE_CHARS) + '…' : message.text }] : []
      })
      .slice(-args.limit)
    const title = (await titlesOf(query, [args.session_id], signal)).get(args.session_id) ?? ''
    const earliest = surface.events[0]?.seq
    return { session_id: args.session_id, title, cwd: surface.session.cwd ?? '', created_at: new Date(surface.session.createdAt).toISOString(),
      messages, ...(messages.length && earliest !== undefined && messages[0]!.seq > earliest ? { next_before_seq: messages[0]!.seq } : {}) }
  }
  if (args.query) {
    try {
      const page = await query.searchSessions({ query: args.query, limit: args.limit }, { signal })
      const ids = page.items.map(item => item.header.id)
      const titles = await titlesOf(query, ids, signal)
      return { mode: 'search', matches: page.items.map(item => ({ session_id: item.header.id, title: titles.get(item.header.id) ?? '',
        cwd: item.header.cwd ?? '', created_at: new Date(item.header.createdAt).toISOString(), live: item.live,
        seq: item.bestMatch.seq, time: new Date(item.bestMatch.time).toISOString(), snippet: snippet(item.bestMatch.snippet) })) }
    } catch (error) {
      if (!searchDisabled(error)) throw error
    }
    const sessions = (await query.listSessions(signal)).slice(0, args.scan)
    const matches: Record<string, unknown>[] = []
    let scanned = 0
    for (const session of sessions) {
      if (signal.aborted) break
      scanned++
      try {
        const docs = await query.filterEvents(session.header.id as never, [{ kind: 'text', text: args.query! }])
        const last = docs.at(-1)
        if (last) matches.push({ session_id: session.header.id, cwd: session.header.cwd ?? '', createdAt: session.header.createdAt, last })
      } catch { /* unreadable session logs are skipped; the reason is not surfaced to the model. */ }
    }
    matches.sort((a, b) => ((b.last as RecallMatch).time - (a.last as RecallMatch).time))
    const top = matches.slice(0, args.limit)
    const titles = await titlesOf(query, top.map(item => String(item.session_id)), signal)
    return { mode: 'scan', scanned, matches: top.map(item => {
      const last = item.last as RecallMatch
      return { session_id: String(item.session_id), title: titles.get(String(item.session_id)) ?? '', cwd: String(item.cwd ?? ''),
        created_at: new Date(Number(item.createdAt)).toISOString(), live: sessions.find(s => s.header.id === item.session_id)?.live ?? false,
        seq: last.seq, time: new Date(last.time).toISOString(), snippet: snippet(last.text) }
    }) }
  }
  const sessions = (await query.listSessions(signal)).slice(0, args.limit)
  const titles = await titlesOf(query, sessions.map(item => item.header.id), signal)
  return { mode: 'recent', sessions: sessions.map(session => ({ session_id: session.header.id, title: titles.get(session.header.id) ?? '',
    cwd: session.header.cwd ?? '', created_at: new Date(session.header.createdAt).toISOString(), live: session.live,
    ...(session.header.origin ? { origin: session.header.origin } : {}) })) }
}

/** Builds the assistant-only `assistant_recall` tool; available even when sessionQuery full-text search is disabled. */
export function recallTool(host: { context: Context }): Tool {
  return tool({
    name: 'assistant_recall',
    description: 'Search or read the owner\'s DSH sessions across all working directories (not only this assistant session): list recent sessions, find sessions whose user/assistant messages contain a literal phrase, or read one session\'s recent messages. Read-only.',
    schema: RecallArgs,
    execute: async (args, signal) => {
      const query = host.context.get('sessionQuery') as RecallQuery | undefined
      if (!query) throw new Error('sessionQuery service is not available in this profile')
      return await runRecall(query, args, signal)
    },
  })
}
