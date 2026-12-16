// @vitest-environment jsdom
/** 上游同步页：多上游卡片、分组、标记、扫描、设置与草稿吸收任务都走 Gateway 路由。 */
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

it('打开页面读取快照与待吸收清单，并展示插件、上游与条目', async () => {
  await mount()
  expect(server.requests.some(request => request.path === 'upstream/snapshot' && request.method === 'GET')).toBe(true)
  expect(server.requests.some(request => request.path.startsWith('upstream/items?') && request.method === 'GET')).toBe(true)
  const content = document.body.textContent ?? ''
  expect(content).toContain(zh['upstream.title'])
  expect(content).toContain('提示词建议')
  expect(content).toContain('feat: support new model')
  expect(content).toContain(zh['upstream.verdict.open'])
  expect(all('.dt-upstream-plugin')).toHaveLength(1)
  expect(all('.dt-upstream-source')).toHaveLength(1)
  expect(all('.dt-upstream-item')).toHaveLength(2) // 含「全选」行
})

it('一个插件列两条上游时都能看到，标签各按自己的状态显示', async () => {
  server.upstream.plugins = [{
    id: 'upstream-demo', name: '上游演示', localPath: 'plugins/upstream-demo',
    localDirectory: '/tmp/dsh-superagent-repo/plugins/upstream-demo', protectedPaths: ['package.json'],
    enabled: true, note: '', status: 'pending', pending: 2, adopted: 0, ignored: 0,
    sources: [
      { id: 'context', label: '上下文洞察', url: 'https://github.com/bowenliang123/dsh-context', branch: 'main',
        subdir: '', baselineSha: 'a'.repeat(40), protectedPaths: [], pluginId: 'upstream-demo', localDirectory: '/tmp',
        cursorSha: 'b'.repeat(40), headSha: 'b'.repeat(40), lastScanAt: '', status: 'pending', error: '',
        activeRunId: '', pending: 1, adopted: 0, ignored: 0 },
      { id: 'cost-meter', label: '费用计量', url: 'https://github.com/Han-1413141/dsh-cost-meter', branch: 'master',
        subdir: '', baselineSha: 'c'.repeat(40), protectedPaths: [], pluginId: 'upstream-demo', localDirectory: '/tmp',
        cursorSha: '', headSha: '', lastScanAt: '', status: 'error', error: '网络不可达',
        activeRunId: '', pending: 1, adopted: 0, ignored: 0 },
    ],
  }]
  await mount()
  const sources = all('.dt-upstream-source')
  expect(sources).toHaveLength(2)
  const content = document.body.textContent ?? ''
  expect(content).toContain('上下文洞察')
  expect(content).toContain('费用计量')
  expect(content).toContain('网络不可达')
  expect(sources[1]?.getAttribute('data-status')).toBe('error')
})

it('标记采纳只发一条 mark 请求，切换页签读取同步记录', async () => {
  await mount()
  await click(zh['upstream.adopt'])
  expect(server.upstream.marked.some(mark => mark.ids.length === 1 && mark.status === 'adopted')).toBe(true)
  await click(tab(zh['upstream.tab.runs']))
  expect(server.requests.some(request => request.path.startsWith('upstream/runs?') && request.method === 'GET')).toBe(true)
  expect(document.body.textContent).toContain(zh['upstream.runStatus.completed'])
})

it('立即扫描发 POST upstream/scan 并带上上游 id', async () => {
  await mount()
  await click(find(zh['upstream.scan'], '.dt-upstream-source-actions button'))
  expect(server.upstream.scans).toContainEqual({ pluginId: 'dsh-suggest-prompt', sourceId: 'default' })
})

it('「扫描全部上游」不带 sourceId', async () => {
  await mount()
  await click(find(zh['upstream.scanAll'], '.dt-upstream-plugin-actions button'))
  expect(server.upstream.scans).toContainEqual({ pluginId: 'dsh-suggest-prompt' })
})

it('按目录分组筛选只保留该组条目', async () => {
  server.upstream.items = [
    { id: 'a', pluginId: 'dsh-suggest-prompt', sourceId: 'default', title: 'src 改动', summary: '', paths: ['src/index.ts'],
      commitShas: ['c'.repeat(40)], firstCommitAt: '', lastCommitAt: '2026-12-02T05:00:00Z', verdict: 'open',
      presence: 'local', confidence: 'high', status: 'open', reason: 'clean', createdAt: '', adoptedAt: '',
      taskId: '', resolvedAt: '' },
    { id: 'b', pluginId: 'dsh-suggest-prompt', sourceId: 'default', title: 'docs 改动', summary: '', paths: ['docs/a.md'],
      commitShas: ['d'.repeat(40)], firstCommitAt: '', lastCommitAt: '2026-12-02T04:00:00Z', verdict: 'open',
      presence: 'local', confidence: 'high', status: 'open', reason: 'clean', createdAt: '', adoptedAt: '',
      taskId: '', resolvedAt: '' },
  ]
  await mount()
  expect(all('.dt-upstream-item')).toHaveLength(3)
  await click(find('docs · 1', '.dt-upstream-groups .dt-pill'))
  const rows = all('.dt-upstream-item')
  expect(rows).toHaveLength(2)
  expect(document.body.textContent).toContain('docs 改动')
  expect(document.body.textContent).not.toContain('src 改动')
})

it('设置抽屉可编辑第二条上游并保存整份列表', async () => {
  await mount()
  await click(find(zh['upstream.settings'], '.dt-upstream-source-actions button'))
  await click(zh['upstream.addSource'])
  const inputs = all('.dt-sheet input') as HTMLInputElement[]
  const branches = inputs.filter(input => input.value === 'main')
  expect(branches.length).toBeGreaterThanOrEqual(2)
  await typeInto(branches[branches.length - 1]!, 'release')
  await click(zh['upstream.save'])
  const saved = server.requests.find(request => request.method === 'PUT' && request.path === 'upstream/config')
    ?.body as { upstreams?: { id: string; branch: string }[] } | undefined
  expect(saved?.upstreams).toHaveLength(2)
  expect(saved?.upstreams?.[1]?.branch).toBe('release')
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

it('开启自动扫描时页头显示间隔与下次时间', async () => {
  server.upstream.schedule = { enabled: true, intervalMinutes: 30, nextAt: '2026-12-05T14:00:00Z' }
  await mount()
  const content = document.body.textContent ?? ''
  expect(content).toContain('30')
  expect(content).not.toContain(zh['upstream.scheduleOff'])
})

it('条目超过一页时显示「显示 N / M」与加载更多，点一次多取 100 条', async () => {
  server.upstream.items = Array.from({ length: 150 }, (_, index) => ({
    id: `item-${index}`, pluginId: 'dsh-suggest-prompt', sourceId: 'default', title: `改动 ${index}`,
    summary: '', paths: ['src/a.ts'], commitShas: ['c'.repeat(40)], firstCommitAt: '', lastCommitAt: '2026-12-02T05:00:00Z',
    verdict: 'open' as const, presence: 'local' as const, confidence: 'high' as const, status: 'open' as const,
    reason: 'clean' as const, createdAt: '', adoptedAt: '', taskId: '', resolvedAt: '',
  }))
  await mount()
  expect(document.body.textContent).toContain(zh['upstream.showMore'])
  expect(all('.dt-upstream-item')).toHaveLength(101) // 100 条 + 全选行
  await click(zh['upstream.showMore'])
  expect(server.requests.some(request => request.path.includes('limit=200'))).toBe(true)
})

it('标记后回一句「已把 N 条标为 X」，否则条目从筛选里消失会像没生效', async () => {
  await mount()
  await click(zh['upstream.adopt'])
  expect(document.body.textContent).toContain(
    zh['upstream.marked'].replace('{count}', '1').replace('{status}', zh['upstream.status.adopted']))
})
