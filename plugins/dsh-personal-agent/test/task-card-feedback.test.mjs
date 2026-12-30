import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply } from '../index.js'
import { normalizeTaskCard, renderTaskCard, ensureTaskShape, buildReviewNotice } from '../lib/core.mjs'

function fakeCtx() {
  let handler = null
  const events = {}
  const prompts = []
  const agents = new Map()
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'agents') return { get: (sid) => agents.get(sid), list: () => [] }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async (req) => { prompts.push(req); return { accepted: true } } }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps) && deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else cb(ctx) },
    effect(fn) { return fn() },
  }
  return { ctx, events, prompts, agents, request: (body) => new Promise((resolve) => { const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }; const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }; handler(req, res, { principal: { kind: 'owner' } }) }) }
}
function setupState(dir, state) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, streams: [], tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], learningLog: [], suggestions: [], consultations: [], ...state }))
  return stateFile
}
function tmp(fn) { return async () => { const dir = mkdtempSync(join(tmpdir(), 'pa-card-')); const prev = process.env.DSH_HOME; process.env.DSH_HOME = dir; try { await fn(dir) } finally { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) } } }

test('task card normalize/render: seven fields, empty and legacy tasks stay compatible', () => {
  const card = normalizeTaskCard({ what: '做 A', problem: '现在没 A', definitionOfDone: 'A 能用', boundary: '不动 B', verification: '跑单测', decisions: '无，我都能定', assumptions: '先按这个做' })
  assert.equal(card.what, '做 A'); assert.equal(card.definitionOfDone, 'A 能用'); assert.equal(card.boundary, '不动 B')
  const text = renderTaskCard(card)
  for (const label of ['要做什么：做 A', '要解决什么：现在没 A', '怎么算做完：A 能用', '不做什么 / 边界：不动 B', '怎么验证：跑单测', '需要你定的：无，我都能定', '默认假设：先按这个做']) assert.ok(text.includes(label), 'missing ' + label)
  assert.equal(normalizeTaskCard({}), null)
  assert.equal(normalizeTaskCard(null), null)
  assert.equal(renderTaskCard(null), '')
  const legacy = { id: 't-old', title: '旧任务', owner: 'ai' }; ensureTaskShape(legacy); assert.equal(legacy.card, undefined)
  const empty = { id: 't-empty', title: '空卡', owner: 'ai', card: { what: '  ' } }; ensureTaskShape(empty); assert.equal(empty.card, undefined)
  const kept = { id: 't-kept', title: '有卡', owner: 'ai', card: { what: '  做 A  ', definitionOfDone: ['A 能用', 'B 不坏'] } }; ensureTaskShape(kept)
  assert.equal(kept.card.what, '做 A'); assert.equal(kept.card.definitionOfDone, 'A 能用\nB 不坏')
})

test('review notice carries the user-confirmed task card and the three-layer deviation rule', () => {
  const t = { id: 't1', title: '做 A', owner: 'ai', state: 'doing', flag: 'done', detail: '目标：A 能用', card: { what: '做 A', definitionOfDone: 'A 能用', boundary: '不动 B', verification: '跑单测' }, events: [] }
  const notice = buildReviewNotice({ tasks: [t] }, t)
  assert.ok(notice.text.includes('任务卡（用户确认过的，请逐条对照验收）：'))
  assert.ok(notice.text.includes('要做什么：做 A') && notice.text.includes('怎么算做完：A 能用'))
  assert.ok(notice.text.includes('偏差分三层处理'))
  assert.ok(notice.text.includes('执行偏差') && notice.text.includes('理解偏差'))
  const old = { id: 't2', title: '旧任务', owner: 'ai', state: 'doing', flag: 'done', detail: '旧说明', events: [] }
  assert.equal(buildReviewNotice({ tasks: [old] }, old).text.includes('任务卡（用户确认过的'), false)
})

test('secretary prompt keeps 1-15, adds clarification principle, task card fields and three-layer deviation', tmp(async (dir) => {
  const stateFile = setupState(dir, {})
  const fake = fakeCtx(); apply(fake.ctx, { stateFile })
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const start = src.indexOf('const SECRETARY_PROMPT = ['); const block = src.slice(start, src.indexOf('].join', start))
  for (const n of ['1. 理解先于回答','2. 能自己判断的小事直接办','3. 先分辨提问','4. 只有用户明确答复','5. 任务和状态','6. Worker 汇报','7. 回复清楚','8. Worker 完成后由你复核','9. 专业咨询','10. 咨询是','11. 分清','12. 速记','13. 派活前先出卡','14. 任务卡是派活的载体','15. 对照任务卡验收', '17. 换架构 / 换实现按首次实现来做']) assert.ok(block.includes(n), 'missing item ' + n)
  assert.ok(block.includes('这个答案会不会改变我接下来怎么做'))
  assert.ok(block.includes('不设“最多问 N 个”的限额'))
  assert.ok(block.includes('用户确认前不调用 task_create'))
  for (const f of ['①要做什么','②要解决什么','③怎么算做完','④不做什么 / 边界','⑤怎么验证','⑥需要你定的','⑦结尾请用户回“可以”或改哪条']) assert.ok(block.includes(f), 'missing card field ' + f)
  assert.ok(block.includes('card（含 project，按卡内容自然填）'))
  assert.ok(block.includes('七栏加「所属项目」元信息一栏'))
  assert.ok(block.includes('执行偏差') && block.includes('理解偏差') && block.includes('brief_save'))
  assert.ok(block.includes('task_feedback'))
  assert.equal(src.includes('name: "task_feedback"'), true)
  assert.equal(src.includes('用户确认过的任务卡（请逐条对照完成）'), true)
}))

test('task_feedback tool sends concrete execution gap back to the same worker only for review/verify tasks', tmp(async (dir) => {
  const tasks = [
    { id: 't-verify', title: '待验收', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', detail: '完成', events: [], sessionId: 'worker-1' },
    { id: 't-run', title: '在跑', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', events: [], sessionId: 'worker-2' },
  ]
  const stateFile = setupState(dir, { tasks })
  const fake = fakeCtx(); apply(fake.ctx, { stateFile })
  await new Promise(r => setTimeout(r, 20))
  fake.agents.set('worker-1', { session: { id: 'worker-1' } })
  fake.agents.set('worker-2', { session: { id: 'worker-2' } })
  const reg = new Map()
  const scoped = { register(d) { reg.set(d.name, d); return () => reg.delete(d.name) }, restrict() { return () => {} } }
  for (const cb of fake.events['agent/created'] || []) await cb({ agent: { session: { id: 'sec-1' }, ctx: { tools: { ctx: { tools: scoped }, restrict() { return () => {} } } } } })
  const def = reg.get('task_feedback')
  assert.ok(def, 'task_feedback registered')
  const bad = await def.execute({ id: 't-run', feedback: '缺一条' }, {})
  assert.match(bad.text, /不在待复核或待验收/)
  assert.equal(fake.prompts.length, 0)
  const blank = await def.execute({ id: 't-verify', feedback: '   ' }, {})
  assert.match(blank.text, /不能为空/)
  const good = await def.execute({ id: 't-verify', feedback: '验收标准第 2 条没做到：缺少截图' }, {})
  assert.match(good.text, /已把缺口发回原 Worker/)
  assert.equal(fake.prompts.length, 1)
  assert.equal(fake.prompts[0].sessionId, 'worker-1')
  assert.match(fake.prompts[0].content[0].text, /缺少截图/)
  assert.match(fake.prompts[0].content[0].text, /对照任务卡/)
  const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(saved.tasks.find(t => t.id === 't-verify').flag, 'run')
}))

test('task_create persists card and dispatch prompt carries the user-confirmed card alongside detail/plan', tmp(async (dir) => {
  const stateFile = setupState(dir, {})
  const fake = fakeCtx()
  const workerPrompts = []
  fake.ctx.get = ((orig) => (name) => {
    if (name === 'sessionController') return {
      create: async () => ({ sessionId: 'worker-new' }), rename: async () => {}, selectModel: async () => {},
      prompt: async (req) => { workerPrompts.push(req); return { accepted: true } },
    }
    if (name === 'agents') return { get: () => ({ session: {}, ctx: { tools: {} } }), list: () => [] }
    const ws = orig(name)
    if (name === 'workspaceRegistry') return { list: () => [{ id: 'ws-1', path: dir }], get: () => ({ id: 'ws-1', path: dir }), create: async () => ({ id: 'ws-1', path: dir }) }
    return ws
  })(fake.ctx.get)
  apply(fake.ctx, { stateFile })
  await new Promise(r => setTimeout(r, 20))
  const reg = new Map()
  const scoped = { register(d) { reg.set(d.name, d); return () => reg.delete(d.name) }, restrict() { return () => {} } }
  for (const cb of fake.events['agent/created'] || []) await cb({ agent: { session: { id: 'sec-1' }, ctx: { tools: { ctx: { tools: scoped }, restrict() { return () => {} } } } } })
  const create = reg.get('task_create')
  assert.ok(create)
  const out = await create.execute({ title: '做 A', detail: '目标：A 能用；不做 B', goal: '让 A 能用', plan: '按方案 1', card: { what: '做 A', problem: '现在没 A', definitionOfDone: 'A 能用', boundary: '不动 B', verification: '跑单测', decisions: '无，我都能定', assumptions: '先按这个做' } }, {})
  assert.match(out.text, /已创建任务/)
  const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
  const t = saved.tasks.find(x => x.title === '做 A')
  assert.ok(t, 'task saved')
  assert.equal(t.card.what, '做 A'); assert.equal(t.card.definitionOfDone, 'A 能用'); assert.equal(t.card.boundary, '不动 B'); assert.equal(t.card.assumptions, '先按这个做')
  assert.equal(t.plan, '按方案 1')
  const prompt = workerPrompts.map(p => p.content.map(c => c.text || '').join('\n')).join('\n')
  assert.ok(prompt.includes('用户确认过的任务卡') && prompt.includes('怎么算做完：A 能用') && prompt.includes('不做什么 / 边界：不动 B') && prompt.includes('怎么验证：跑单测'), 'dispatch prompt missing card fields')
  // old tasks without card still work: task_create with no card
  const out2 = await create.execute({ title: '做 C', detail: '只做 C' }, {})
  assert.match(out2.text, /已创建任务/)
  const saved2 = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(saved2.tasks.find(x => x.title === '做 C').card, undefined)
}))