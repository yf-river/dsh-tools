import { expect, it } from 'vitest'
import { deriveTask, TASK_BUCKETS, TASK_LABELS, type TaskDeriveInput } from '../src/app/stage.ts'
import type { Ticket } from '../src/core/index.ts'

const now = '2026-11-15T00:00:00.000Z'
/** 构造一张只带推导所需字段的工单。 */
function ticket(over: Partial<Ticket> = {}): Pick<Ticket, 'ended' | 'attention' | 'delivery' | 'assignments' | 'undelivered'> {
  return { assignments: [], undelivered: [], ...over } as Pick<Ticket, 'ended' | 'attention' | 'delivery' | 'assignments' | 'undelivered'>
}
const input = (over: Partial<TaskDeriveInput> = {}): TaskDeriveInput => ({ run: 0, events: [], ...over })

it('every derivation lands in a declared bucket and label', () => {
  const cases: TaskDeriveInput[] = [
    input(), input({ run: 1 }), input({ run: 1, ticket: ticket() }),
    input({ run: 1, ticket: ticket({ attention: { id: 'a', question: '哪个目录？' } }) }),
    input({ run: 1, ticket: ticket({ assignments: [{ id: 'a', state: 'running', createdAt: now }] }) }),
    input({ run: 1, events: [{ kind: 'confirmed' }] }),
    input({ run: 1, events: [{ kind: 'cancelled' }] }),
  ]
  for (const value of cases) {
    const result = deriveTask(value)
    expect(TASK_BUCKETS).toContain(result.bucket)
    expect(TASK_LABELS).toContain(result.label)
  }
})

it('a task never started sits in todo', () => {
  expect(deriveTask(input())).toEqual({ bucket: 'todo', label: 'idle', detail: '' })
})

it('a task preparing its directory stays in todo and reports the failure it hit', () => {
  expect(deriveTask(input({ preparation: { state: 'routing' } }))).toMatchObject({ bucket: 'todo', label: 'preparing' })
  expect(deriveTask(input({ preparation: { state: 'preparing' } }))).toMatchObject({ bucket: 'todo', label: 'preparing' })
  expect(deriveTask(input({ preparation: { state: 'error', error: '目录不存在' } })))
    .toEqual({ bucket: 'todo', label: 'prepare-failed', detail: '目录不存在' })
})

it('a submitted task without a ticket reports Router as still deciding, or as failed', () => {
  expect(deriveTask(input({ run: 1 }))).toEqual({ bucket: 'active', label: 'preparing', detail: '' })
  expect(deriveTask(input({ run: 1, routingError: '模型调用失败' })))
    .toEqual({ bucket: 'active', label: 'prepare-failed', detail: '模型调用失败' })
})

it('a question, a failed delivery, or a blocked report needs a person before anything else', () => {
  expect(deriveTask(input({ run: 1, ticket: ticket({ attention: { id: 'a', question: '用哪个分支？' } }) })))
    .toEqual({ bucket: 'active', label: 'needs-you', detail: '用哪个分支？' })
  expect(deriveTask(input({ run: 1, ticket: ticket({ delivery: { error: '会话不可用', at: now } }) })))
    .toEqual({ bucket: 'active', label: 'needs-you', detail: '会话不可用' })
  for (const state of ['blocked', 'failed'] as const) {
    expect(deriveTask(input({ run: 1, ticket: ticket({ assignments: [{ id: 'a', state: 'running', createdAt: now, report: { state, summary: '缺凭据', at: now } }] }) })))
      .toEqual({ bucket: 'active', label: 'needs-you', detail: '缺凭据' })
  }
})

it('a question outranks a running worker, because no automatic step can answer it', () => {
  const running = { id: 'a', state: 'running' as const, createdAt: now }
  expect(deriveTask(input({ run: 1, ticket: ticket({ assignments: [running], attention: { id: 'a', question: '继续吗？' } }) })))
    .toMatchObject({ label: 'needs-you' })
})

it('a ready report stays in active until the owner confirms it', () => {
  const ready = { id: 'a', state: 'ended' as const, createdAt: now, report: { state: 'ready' as const, summary: '改完了', at: now } }
  expect(deriveTask(input({ run: 1, ticket: ticket({ assignments: [ready] }) })))
    .toEqual({ bucket: 'active', label: 'done', detail: '改完了' })
})

it('a running worker reads as background when its shell jobs or subagents outlive the turn', () => {
  const running = { id: 'a', state: 'running' as const, createdAt: now }
  expect(deriveTask(input({ run: 1, ticket: ticket({ assignments: [running] }) }))).toMatchObject({ label: 'running' })
  expect(deriveTask(input({ run: 1, ticket: ticket({ assignments: [running] }), background: true }))).toMatchObject({ label: 'background' })
})

it('a submitted task whose worker has not started is queued', () => {
  for (const assignments of [[], [{ id: 'a', state: 'pending' as const, createdAt: now }]]) {
    expect(deriveTask(input({ run: 1, ticket: ticket({ assignments }) }))).toMatchObject({ bucket: 'active', label: 'queued' })
  }
})

it('confirming archives the task as done and cancelling archives it as cancelled', () => {
  expect(deriveTask(input({ run: 1, events: [{ kind: 'confirmed' }] }))).toEqual({ bucket: 'archived', label: 'done', detail: '' })
  expect(deriveTask(input({ run: 1, events: [{ kind: 'cancelled' }] }))).toEqual({ bucket: 'archived', label: 'cancelled', detail: '' })
})

it('reopening a finished task returns it to todo', () => {
  for (const kind of ['confirmed', 'cancelled']) {
    expect(deriveTask(input({ run: 1, events: [{ kind }, { kind: 'reopened' }] }))).toMatchObject({ bucket: 'todo', label: 'idle' })
  }
})

it('a later confirmation outranks an earlier cancellation', () => {
  expect(deriveTask(input({ run: 1, events: [{ kind: 'cancelled' }, { kind: 'reopened' }, { kind: 'confirmed' }] })))
    .toMatchObject({ bucket: 'archived', label: 'done' })
})

it('renders what a dispatch produced, so the conversation shows the worker it started', async () => {
  const { renderTask } = await import('../src/app/task-tools.ts')
  const rendered = renderTask({ task_id: 't1', title: '改派发', label: 'running', worker: 'worker-3f2a',
    directory: '/data/ida/ai/superagent/.worktrees/one-click', branch: 'task/one-click-dispatch', url: '#superagent/tasks/t1' })
  expect(rendered).toContain('**改派发**')
  expect(rendered).toContain('worker-3f2a')
  expect(rendered).toContain('/data/ida/ai/superagent/.worktrees/one-click')
  expect(rendered).toContain('task/one-click-dispatch')
  expect(renderTask({ error: '任务不存在' })).toBe('任务不存在')
})

it('reads a dropped report and an ended ticket as work that produced a result', () => {
  const dropped = { id: 'a', state: 'ended' as const, createdAt: now, report: { state: 'dropped' as const, summary: '无需处理', at: now } }
  expect(deriveTask(input({ run: 1, ticket: ticket({ assignments: [dropped] }) })))
    .toEqual({ bucket: 'active', label: 'done', detail: '' })
  expect(deriveTask(input({ run: 1, ticket: ticket({ ended: { at: now, by: 'executor', outcome: 'completed' } }) })))
    .toMatchObject({ bucket: 'active', label: 'done' })
})

it('keeps a re-opened task whose preparation failed in todo, not in active', () => {
  expect(deriveTask(input({ run: 3, events: [{ kind: 'started' }, { kind: 'confirmed' }, { kind: 'reopened' }],
    preparation: { state: 'error', error: '目录被删了' } })))
    .toEqual({ bucket: 'todo', label: 'prepare-failed', detail: '目录被删了' })
})

it('reports a task whose latest report is a plain progress note as running', () => {
  const progress = { id: 'a', state: 'running' as const, createdAt: now, report: { state: 'progress' as const, summary: '改到一半', at: now } }
  expect(deriveTask(input({ run: 1, ticket: ticket({ assignments: [progress] }) })))
    .toMatchObject({ bucket: 'active', label: 'running' })
})

it('prefers the newest assignment when an earlier one reported failure', () => {
  const failed = { id: 'a', state: 'ended' as const, createdAt: now, report: { state: 'failed' as const, summary: '失败', at: now } }
  const retried = { id: 'b', state: 'running' as const, createdAt: now }
  expect(deriveTask(input({ run: 1, ticket: ticket({ assignments: [failed, retried] }) })))
    .toMatchObject({ bucket: 'active', label: 'running' })
})

it('treats a task with no events and no run as saved, even when it has a directory', () => {
  expect(deriveTask(input({ run: 0, events: [] }))).toEqual({ bucket: 'todo', label: 'idle', detail: '' })
})
