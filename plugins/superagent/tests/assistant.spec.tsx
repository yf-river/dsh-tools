// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { StatusPanel, groupTasks } from '../src/client/assistant.tsx'
import type { TaskView } from '../src/app/task-model.ts'
import { zh } from '../src/client/locales.ts'
import type { T } from '../src/client/text.ts'

declare global { var IS_REACT_ACT_ENVIRONMENT: boolean }
globalThis.IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => vi.unstubAllGlobals())
const t = ((key: keyof typeof zh) => zh[key] ?? key) as T
const task = (patch: Partial<TaskView>): TaskView => ({
  id: 't', revision: 1, title: '任务', description: '', directory: '/tmp', strategy: 'shared', assets: [],
  waitingForWorker: false, bucket: 'active', label: 'running', summary: '', retryable: false,
  tickets: [], run: 0, createdAt: '', updatedAt: '', ...patch,
})

it('groups working, needs-you and recently finished tasks', () => {
  const groups = groupTasks([
    task({ id: 'a', title: '运行中', label: 'running' }),
    task({ id: 'b', title: '问题', label: 'needs-you', question: '选哪个方案？' }),
    task({ id: 'c', title: '待验收', label: 'done' }),
    task({ id: 'd', title: '完成', bucket: 'archived', label: 'done' }),
    task({ id: 'e', title: '待办', bucket: 'todo', label: 'idle' }),
  ])
  expect(groups.running.map(item => item.id)).toEqual(['a'])
  expect(groups.needsYou.map(item => item.id)).toEqual(['b', 'c'])
  expect(groups.recent.map(item => item.id)).toEqual(['d'])
})

it('renders the same tasks with question or summary and calls open actions', async () => {
  let opened: TaskView | undefined
  let all = 0
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container)
  const call = async () => ({ items: [task({ id: 'a', title: '整理周报', label: 'needs-you', question: '用本周数据吗？' })], counts: { todo: 0, active: 1, archived: 0 } })
  await act(async () => { root.render(<StatusPanel t={t} call={call as never} sessionId="s" openTask={item => { opened = item }} openAll={() => { all++ }} />) })
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  expect(container.textContent).toContain(zh['assistantStatus.needsYou'])
  expect(container.textContent).toContain('整理周报')
  expect(container.textContent).toContain('用本周数据吗？')
  const row = [...container.querySelectorAll('button')].find(button => button.textContent?.includes('整理周报'))!
  await act(async () => { row.click() })
  expect(opened?.id).toBe('a')
  const viewAll = [...container.querySelectorAll('button')].find(button => button.textContent === zh['assistantStatus.all'])!
  await act(async () => { viewAll.click() })
  expect(all).toBe(1)
  act(() => root.unmount()); container.remove()
})
