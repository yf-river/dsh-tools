// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, it, vi } from 'vitest'
import { MealsPage } from '../src/client/meals.tsx'
import { zh } from '../src/client/locales.ts'
import { translator } from './fixtures/panel.tsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe(){} disconnect(){} }))

it('renders the recipes tab', async () => {
  const transport = vi.fn(async (path: string) => {
    if (path.startsWith('meals/recipes')) return new Response(JSON.stringify({ items: [{ id: 'r1', name: '鸡蛋羹', category: '早餐', difficulty: '★', favorite: false }], categories: [] }))
    return new Response(JSON.stringify({ revision: 0, healthRevision: 0, taskStatuses: {}, state: {
      preferences: { goal:'',activity:'',restrictions:'',people:1,prepTime:'',notes:'' }, favorites: [],
      entries: [], shopping: [], plans: [], batches: [], drafts: [],
      profile: { weightKg:null,heightCm:null,bodyFatPercent:null,goal:'maintain',trainingDays:3,trainingTime:'evening',proteinPerKg:null,fatPerKg:null } } }))
  })
  const c = document.createElement('div'); document.body.append(c)
  const root = createRoot(c)
  await act(async () => { root.render(<MealsPage t={translator(zh)} transport={transport as never}/>) })
  await act(async () => { await new Promise(r => setTimeout(r, 50)) })
  const tab = [...c.querySelectorAll('button')].find(b => b.textContent?.trim() === '菜谱')
  console.log('页签数:', c.querySelectorAll('button').length, '| 找到菜谱页签:', !!tab)
  expect(tab).toBeTruthy()
  await act(async () => { tab!.click(); await new Promise(r => setTimeout(r, 80)) })
  console.log('点击后文本:', c.textContent?.slice(0, 200))
  expect(c.textContent).toContain('鸡蛋羹')
  await act(async () => root.unmount())
})
