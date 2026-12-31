import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply } from '../index.js'
import { normalizeTaskCard, renderTaskCard } from '../lib/core.mjs'

const INDEX = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

function harness(dir, streams = []) {
  const tools = new Map(); const events = {}; const workerPrompts = []
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register: () => () => {} }
      if (name === 'tools') return { register(def) { tools.set(def.name, def); return () => {} } }
      if (name === 'agents') return { get: () => ({ session: {}, ctx: { tools: {} } }), list: () => [] }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'worker-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async (req) => { workerPrompts.push(req); return { accepted: true } } }
      if (name === 'workspaceRegistry') return { list: () => [{ id: 'ws-1', path: dir }], get: () => ({ id: 'ws-1', path: dir }), create: async () => ({ id: 'ws-1', path: dir }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: { register() {} } }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  ctx.effect = (fn) => fn()
  const stateFile = join(dir, 'personal-agent', 'state.json')
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, streams, tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], learningLog: [], suggestions: [], consultations: [] }))
  return {
    ctx, stateFile, workerPrompts,
    attach: async () => { for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id: 'sec-1' }, ctx: { tools: { ctx: { tools: ctx.get('tools') }, restrict() { return () => {} } } } } }) },
    tool: async (name, args) => { await tools.get(name).execute(args, {}) },
    saved: () => JSON.parse(readFileSync(stateFile, 'utf8')),
  }
}

test('task card carries project metadata and renders 所属项目', () => {
  const card = normalizeTaskCard({ what: '派一条 CWE 相关任务', project: 'CWE' })
  assert.equal(card.project, 'CWE')
  assert.equal(Object.keys(card).length, 7)
  assert.match(renderTaskCard(card), /所属项目：CWE/)
  assert.equal(normalizeTaskCard({ project: 'x'.repeat(100) }).project, 'x'.repeat(80))
})

test('task_create resolves the confirmed project from card.project or args.project', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-project-meta-'))
  const prev = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const h = harness(dir, [{ id: 's-cwe', title: 'CWE', createdAt: 1, brief: { version: 0, decisions: [], links: { sessions: [], files: [], tasks: [] }, updatedAt: 1, updatedBy: '' } }])
    apply(h.ctx, { stateFile: h.stateFile })
    await new Promise(r => setTimeout(r, 20)); await h.attach()
    assert.match(INDEX, /name: "task_create"[\s\S]*project: \{ type: "string", description: "用户确认的所属项目；名字后带（新建）表示新建项目" \}/)
    assert.match(INDEX, /（新建）/)
    await h.tool('task_create', { title: '挂到已有 CWE', detail: '已确认的项目', card: { what: '挂到 CWE', project: 'CWE' } })
    const existing = h.saved().tasks.find(t => t.title === '挂到已有 CWE')
    assert.ok(existing)
    assert.equal(existing.streamId, 's-cwe')
    assert.equal(existing.card.project, 'CWE')
    await h.tool('task_create', { title: '新建 CWT 能力域', detail: '首次出现的项目', project: 'CWT（新建）' })
    const created = h.saved()
    const fresh = created.tasks.find(t => t.title === '新建 CWT 能力域')
    const cwt = created.streams.find(s => s.title === 'CWT')
    assert.ok(cwt, 'new project must be created only at confirmation time')
    assert.equal(fresh.streamId, cwt.id)
  } finally { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('project candidates come from the catalog and confirmation is required before task_create', () => {
  assert.match(readFileSync(new URL('../lib/core.mjs', import.meta.url), 'utf8'), /【活跃项目小目录】/)
  assert.match(readFileSync(new URL('../lib/core.mjs', import.meta.url), 'utf8'), /出卡时给「所属项目」候选；候选都不是才在名字后标（新建）/)
  assert.match(INDEX, /按工作手册「二、出卡规范」出卡/)
  assert.match(INDEX, /用户确认前不调用 task_create、不派 Worker、不改代码/)
  assert.match(readFileSync('/data/ida/openviking/data/viking/default/user/default/memories/preferences/default/人生搭子秘书工作手册.md', 'utf8'), /2，所属项目：取长期存在的系统/)
})