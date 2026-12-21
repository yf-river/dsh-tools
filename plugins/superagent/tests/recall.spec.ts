/** assistant_recall: the assistant reads the owner's sessions across working directories through sessionQuery. */
import { expect, it, vi } from 'vitest'
import { runRecall } from '../src/app/recall.ts'

const session = (id: string, cwd: string, createdAt: number) => ({ header: { id, cwd, createdAt }, live: false })
const surfaceEvent = (seq: number, type: string, time: number, data: Record<string, unknown>) => ({ seq, type, time, data })

function query(overrides: Partial<Parameters<typeof runRecall>[0]> = {}) {
  const sessions = [session('s-new', '/data/ida/ai/foo', 2000), session('s-old', '/data/ida/ai/bar', 1000)]
  return {
    listSessions: vi.fn(async () => sessions),
    searchSessions: vi.fn(async () => ({ items: [{ header: sessions[0]!.header, live: false,
      bestMatch: { snippet: '... 我们需要继续完善 superagent 插件 ...', seq: 3, time: 2500 } }] })),
    filterEvents: vi.fn(async (id: string) => id === 's-new'
      ? [{ sessionId: id, seq: 3, type: 'user/message', time: 2500, surface: 'current', text: '我们需要继续完善 superagent 插件' }]
      : []),
    readSurface: vi.fn(async (id: string) => ({ session: sessions.find(s => s.header.id === id)!.header, events: [
      surfaceEvent(1, 'user/message', 2100, { content: [{ type: 'text', text: '先看一下进度' }] }),
      surfaceEvent(2, 'tool/call', 2200, { name: 'bash', arguments: '{}' }),
      surfaceEvent(3, 'assistant/message', 2300, { message: { role: 'assistant', content: [{ type: 'text', text: '进度停在上游同步' }] } }),
    ] })),
    readTitleSnapshots: vi.fn(async (ids: readonly string[]) => ids.map(sessionId => ({ sessionId, status: 'fulfilled' as const,
      value: { title: { title: '会话标题' } } }))),
    ...overrides,
  }
}
const args = (value: Record<string, unknown>) => ({ limit: 10, scan: 30, ...value }) as Parameters<typeof runRecall>[1]
const signal = new AbortController().signal

it('lists recent sessions with titles across working directories', async () => {
  const q = query()
  expect(await runRecall(q, args({}), signal)).toEqual({ mode: 'recent', sessions: [
    expect.objectContaining({ session_id: 's-new', title: '会话标题', cwd: '/data/ida/ai/foo' }),
    expect.objectContaining({ session_id: 's-old', title: '会话标题', cwd: '/data/ida/ai/bar' }),
  ] })
})

it('searches sessions with the host full-text service and returns snippets', async () => {
  const q = query()
  const result = await runRecall(q, args({ query: 'superagent' }), signal)
  expect(q.searchSessions).toHaveBeenCalledWith({ query: 'superagent', limit: 10 }, { signal })
  expect(result).toEqual({ mode: 'search', matches: [expect.objectContaining({ session_id: 's-new', title: '会话标题',
    cwd: '/data/ida/ai/foo', seq: 3, snippet: '... 我们需要继续完善 superagent 插件 ...' })] })
})

it('falls back to scanning recent sessions when full-text search is disabled', async () => {
  const disabled = Object.assign(new Error('session search is disabled'), { code: 'SESSION_QUERY_SEARCH_DISABLED' })
  const q = query({ searchSessions: vi.fn(async () => { throw disabled }) })
  const result = await runRecall(q, args({ query: 'superagent' }), signal) as { mode: string; scanned: number; matches: Record<string, unknown>[] }
  expect(result).toMatchObject({ mode: 'scan', scanned: 2, matches: [expect.objectContaining({ session_id: 's-new', title: '会话标题' })] })
})

it('reads one session as user and assistant messages, skipping tool calls and system events', async () => {
  const q = query()
  const result = await runRecall(q, args({ session_id: 's-new' }), signal) as { title: string; cwd: string; messages: Record<string, unknown>[] }
  expect(result).toMatchObject({ title: '会话标题', cwd: '/data/ida/ai/foo' })
  expect(result.messages.map(message => [message.role, message.text])).toEqual([
    ['user', '先看一下进度'], ['assistant', '进度停在上游同步']])
})

it('finds matching messages in one session by literal text, case-insensitively', async () => {
  const q = query()
  const result = await runRecall(q, args({ session_id: 's-new', query: 'superagent' }), signal) as { matches: Record<string, unknown>[] }
  expect(q.filterEvents).toHaveBeenCalledWith('s-new', [{ kind: 'text', text: 'superagent' }])
  expect(result.matches).toEqual([expect.objectContaining({ seq: 3, type: 'user/message', text: '我们需要继续完善 superagent 插件' })])
})

it('pages a long session backwards by before_seq and limit', async () => {
  const q = query()
  const result = await runRecall(q, args({ session_id: 's-new', before_seq: 4, limit: 1 }), signal) as { messages: Record<string, unknown>[]; next_before_seq?: number }
  expect(result.messages.map(message => message.seq)).toEqual([3])
  expect(result.next_before_seq).toBe(3)
})
