// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
beforeEach(() => vi.stubGlobal('ResizeObserver',class { observe(){} disconnect(){} }))
afterEach(()=>{vi.unstubAllGlobals();sessionStorage.clear()})
function mount(component: React.ReactNode) {
  const container=document.createElement('div');document.body.append(container);const root=createRoot(container)
  act(()=>root.render(component))
  return {container,dispose:()=>{act(()=>root.unmount());container.remove()}}
}
it('starts the associated task from native conversation controls and keeps an action menu for narrow layouts',async()=>{
 const {TaskConversation}=await import('../src/client/tasks.tsx'),{zh}=await import('../src/client/locales.ts'),{translator}=await import('./fixtures/panel.tsx')
 let task={id:'local-task',revision:2,title:'读取文件',description:'只读取',directory:'/project',strategy:'shared',assets:[],bucket:'todo',label:'idle',sessionId:'task-local-task',tickets:[],run:0,events:[],attachments:[],routes:[],retryable:false,waitingForWorker:false,summary:'',createdAt:'',updatedAt:''}
 const transport=vi.fn(async(path:string,method:string,body?:unknown)=>{
  if(method==='POST'){expect(path).toBe('tasks/local-task/start');expect(body).toMatchObject({revision:2});task={...task,revision:3,bucket:'active',label:'running'}}
  return new Response(JSON.stringify(task))
 })
 const back=vi.fn(),view=mount(<TaskConversation sessionId="task-local-task" t={translator(zh)} transport={transport} back={back}/> )
 try{
  await act(async()=>{await new Promise(r=>setTimeout(r,30))})
  expect(transport).toHaveBeenCalledWith('task-session/task-local-task','GET',undefined)
  // 原生控件直接列在会话头部，不再有窄屏折叠菜单。
  const actions=view.container.querySelector('.dt-actions') as HTMLElement
  expect(actions).not.toBeNull()
  const start=[...actions.querySelectorAll('button')].find(b=>b.textContent==='开始执行') as HTMLButtonElement
  expect(start).toBeDefined();await act(async()=>{start.click();await new Promise(r=>setTimeout(r,30))})
  expect(view.container.textContent).toContain('执行中');expect(actions.textContent).not.toContain('开始执行')
 }finally{view.dispose()}
})

it('shows the worker, its directory and the activity of a task before the Session', async () => {
  const { TaskPanel } = await import('../src/client/tasks.tsx')
  const { zh } = await import('../src/client/locales.ts')
  const { translator } = await import('./fixtures/panel.tsx')
  const detail = {
    id: 't1', revision: 1, title: '改派发', description: '把三合一', directory: '/repo', strategy: 'shared',
    assets: [], bucket: 'active', label: 'running', sessionId: 'worker-t1', tickets: [], run: 1,
    events: [{ id: 'e1', kind: 'started', text: '开始执行', assets: [], at: '2026-11-15T00:00:00.000Z' }],
    attachments: [], routes: [], retryable: false, waitingForWorker: false, summary: '改 tasks.ts',
    createdAt: '', updatedAt: '2026-11-15T00:00:00.000Z',
    execution: { directory: '/repo/.worktrees/one-click', strategy: 'shared', reason: '用户指定', branch: 'task/one-click' },
  }
  const transport = vi.fn(async (path: string) => {
    if (path.startsWith('tasks/t1')) return new Response(JSON.stringify(detail))
    if (path.startsWith('task-slots')) return new Response(JSON.stringify({ max: 3, used: 1, running: [], queued: [] }))
    if (path.startsWith('task-directories')) return new Response(JSON.stringify([]))
    return new Response(JSON.stringify({ items: [detail], counts: { active: 1, todo: 0, archived: 0 } }))
  })
  const view = mount(<TaskPanel t={translator(zh)} transport={transport as never} openSession={vi.fn()} onSettings={vi.fn()}/>)
  try {
    // 等列表加载完，再点第一行的标题进详情。
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)) })
    const open = view.container.querySelector('.dt-ticket .dt-open') as HTMLButtonElement | null
    expect(open).not.toBeNull()
    await act(async () => { open!.click(); await new Promise(resolve => setTimeout(resolve, 40)) })
    const text = view.container.textContent ?? ''
    expect(text).toContain('改派发')
    expect(text).toContain('worker-t1')
    expect(text).toContain('/repo/.worktrees/one-click')
    expect(text).toContain('task/one-click')
    expect(text).toContain('开始执行')
  } finally { view.dispose() }
})
