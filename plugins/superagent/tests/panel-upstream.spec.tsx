// @vitest-environment jsdom
/** 上游同步页：页签、列表、标记、扫描、设置、草稿吸收任务都走 Gateway 路由。 */
import { webcrypto } from 'node:crypto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { beforeEach, expect, it, vi } from 'vitest'
import { UpstreamPage } from '../src/client/upstream.tsx'
import { PAGES } from '../src/client/index.tsx'
import { usePanelServer, server } from './fixtures/panel-server.ts'
import { translator, settle, all, click, find, tab, type as typeInto } from './fixtures/panel.tsx'
import { zh } from '../src/client/locales.ts'
import type { ApiTransport } from '../src/client/task-api.ts'

declare global { var IS_REACT_ACT_ENVIRONMENT: boolean }
globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
let container: HTMLElement | undefined
const unmount = () => { act(() => { root?.unmount() }); root = undefined; container?.remove() }
usePanelServer(unmount)
beforeEach(() => { vi.stubGlobal('crypto', webcrypto) })

/** 复用 panel-server 的 fetch stub，并显式消费 body 让 pending 计数归零。 */
const transport: ApiTransport = async (path, method, body) => {
  const response = await fetch(`/orchestrator/api/${path}`, {
    method, headers: { 'x-orchestrator-request': '1', 'content-type': 'application/json' },
    ...body === undefined ? {} : { body: JSON.stringify(body) },
  })
  const text = await response.text()
  return new Response(text, { status: response.status, headers: { 'content-type': 'application/json' } })
}
async function mount() {
  container = document.createElement('div'); document.body.append(container)
  root = createRoot(container)
  await act(async () => { root!.render(<UpstreamPage t={translator(zh)} transport={transport}/>) })
  await settle()
}

it('助理菜单栏包含上游同步页', () => {
  expect(PAGES).toContain('upstream')
  expect(zh['panel.upstream']).toBe('上游同步')
})

it('打开页面读取快照与待吸收清单，并展示插件与条目', async () => {
  await mount()
  expect(server.requests.some(request => request.path === 'upstream/snapshot' && request.method === 'GET')).toBe(true)
  expect(server.requests.some(request => request.path.startsWith('upstream/items?') && request.method === 'GET')).toBe(true)
  const content = document.body.textContent ?? ''
  expect(content).toContain(zh['upstream.title'])
  expect(content).toContain('提示词建议')
  expect(content).toContain('feat: support new model')
  expect(content).toContain(zh['upstream.verdict.open'])
  expect(all('.dt-upstream-plugin')).toHaveLength(1)
  expect(all('.dt-upstream-item')).toHaveLength(1)
})

it('标记采纳只发一条 mark 请求，切换页签读取同步记录', async () => {
  await mount()
  await click(zh['upstream.adopt'])
  expect(server.upstream.marked.some(mark => mark.ids.length === 1 && mark.status === 'adopted')).toBe(true)
  await click(tab(zh['upstream.tab.runs']))
  expect(server.requests.some(request => request.path.startsWith('upstream/runs?') && request.method === 'GET')).toBe(true)
  expect(document.body.textContent).toContain(zh['upstream.runStatus.completed'])
})

it('立即扫描发出 POST upstream/scan', async () => {
  await mount()
  await click(find(zh['upstream.scan'], '.dt-upstream-plugin-actions button'))
  expect(server.upstream.scans).toContain('dsh-suggest-prompt')
})

it('设置抽屉可保存上游分支', async () => {
  await mount()
  await click(find(zh['upstream.settings'], '.dt-upstream-plugin-actions button'))
  const inputs = all('.dt-sheet input') as HTMLInputElement[]
  const branch = inputs.find(input => input.value === 'main')
  expect(branch).toBeDefined()
  await typeInto(branch!, 'dev')
  await click(zh['upstream.save'])
  expect(server.requests.some(request => request.method === 'PUT' && request.path === 'upstream/config'
    && (request.body as { upstreamBranch?: string } | undefined)?.upstreamBranch === 'dev')).toBe(true)
})

it('创建吸收任务只发 POST upstream/absorb，草稿不自动派活', async () => {
  await mount()
  await act(async () => { (all('.dt-upstream-check input')[0] as HTMLInputElement).click() })
  await settle()
  await click(zh['upstream.absorb'])
  const absorb = server.upstream.absorbs.find(item => typeof item === 'object' && item !== null
    && (item as { copyOnly?: boolean }).copyOnly !== true) as { ids: string[]; copyOnly?: boolean } | undefined
  expect(absorb?.ids).toHaveLength(1)
  expect(server.requests.some(request => request.method === 'POST' && request.path === 'upstream/absorb')).toBe(true)
  expect(document.body.textContent).toContain(zh['upstream.absorbDone'].replace('{id}', 'task-upstream-1'))
})
