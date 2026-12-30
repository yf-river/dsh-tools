import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply } from '../index.js'
import { COPY_ONLY_UI_NOTE } from '../lib/adapters.mjs'

function harness(dir) {
  let handler = null
  const events = {}
  const workerPrompts = []
  const agents = new Map()
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'agents') return { get: () => ({ session: {}, ctx: { tools: {} } }), list: () => [] }
      if (name === 'sessionController') return {
        create: async () => ({ sessionId: 'worker-new' }), rename: async () => {}, selectModel: async () => {},
        prompt: async (req) => { workerPrompts.push(req); return { accepted: true } },
      }
      if (name === 'workspaceRegistry') return { list: () => [{ id: 'ws-1', path: dir }], get: () => ({ id: 'ws-1', path: dir }), create: async () => ({ id: 'ws-1', path: dir }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return {
    ctx, events, workerPrompts,
    tool: async (name, args) => {
      const reg = new Map()
      const scoped = { register(d) { reg.set(d.name, d); return () => reg.delete(d.name) }, restrict() { return () => {} } }
      for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id: 'sec-1' }, ctx: { tools: { ctx: { tools: scoped }, restrict() { return () => {} } } } } })
      const def = reg.get(name)
      assert.ok(def, 'tool registered: ' + name)
      return def.execute(args, {})
    },
  }
}

function env(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pa-7improve-'))
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    mkdirSync(join(dir, 'skills', 'ui'), { recursive: true })
    mkdirSync(join(dir, 'skills', 'dsh-restart'), { recursive: true })
    writeFileSync(join(dir, 'skills', 'ui', 'SKILL.md'), '---\nname: ui\ndescription: 界面\n---\n')
    writeFileSync(join(dir, 'skills', 'dsh-restart', 'SKILL.md'), '---\nname: dsh-restart\ndescription: 重启\n---\n')
    writeFileSync(join(dir, 'personal-agent', 'state.json'), JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, streams: [], tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], learningLog: [], suggestions: [], consultations: [] }))
    const prev = process.env.DSH_HOME
    process.env.DSH_HOME = dir
    try { await fn(dir) } finally { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
  }
}

test('dispatch brief carries the replacement-style handover template: fixed four lines + requirement checks + scope actions', env(async (dir) => {
  const stateFile = join(dir, 'personal-agent', 'state.json')
  const h = harness(dir)
  apply(h.ctx, { stateFile })
  await new Promise(r => setTimeout(r, 20))
  const out = await h.tool('task_create', { title: '去掉按钮文案', detail: '只改 client.js 里的按钮文案，把「提交」改为「发送」，行为不变。若旧 StatusPanel 仍挂载则同步处理。不要重启 8080、不 git push、不写 state.json。', skills: ['ui', 'dsh-restart'] })
  assert.match(out.text, /已创建任务/)
  const prompt = h.workerPrompts.map(p => p.content.map(c => c.text || '').join('\n')).join('\n')
  assert.match(prompt, /汇报末尾必须按固定四行写/)
  for (const k of ['结论：', '新决定：', '新问题：', '改动文件：', '原要求核对', '已完成\/未做\/待验证', '范围外动作：', '替换式交付', '已删除清单 + 全仓检索无残留 + 当前链路验证']) assert.ok(prompt.includes(k), 'brief missing ' + k)
  assert.doesNotMatch(prompt, /本次要求内改动|顺手发现并修的问题/)
  assert.match(prompt, /先用 grep 在代码\/构建层查注册与引用（组件名、addTab、register 等）确认真实挂载/)
  assert.match(prompt, /确认挂载才改，未确认挂载就不改/)
  assert.match(prompt, /只说明不改|只说明不修改/)
  assert.match(prompt, /主线改完先交付并逐条核对原要求/)
  assert.match(prompt, /只写进「新问题」交回|只写进「新问题」交回/)
  assert.ok(prompt.includes(COPY_ONLY_UI_NOTE), 'copy-only note must be in brief')
  assert.match(prompt, /这次请先读并遵循这些 skill：ui\n/)
  assert.doesNotMatch(prompt, /这次请先读并遵循这些 skill：[^\n]*dsh-restart/)
  const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.deepEqual(saved.tasks[0].skills, ['ui'])
}))

test('task_create keeps ui + dsh-restart for runtime UI changes and adds no copy-only note', env(async (dir) => {
  const stateFile = join(dir, 'personal-agent', 'state.json')
  const h = harness(dir)
  apply(h.ctx, { stateFile })
  await new Promise(r => setTimeout(r, 20))
  await h.tool('task_create', { title: '按钮点击跳转', detail: '改 client.js 的按钮逻辑：点击后跳转到任务详情，并调用后端接口。', skills: ['ui', 'dsh-restart'] })
  const prompt = h.workerPrompts.map(p => p.content.map(c => c.text || '').join('\n')).join('\n')
  assert.match(prompt, /这次请先读并遵循这些 skill：ui、dsh-restart/)
  assert.ok(!prompt.includes(COPY_ONLY_UI_NOTE))
  const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.deepEqual(saved.tasks[0].skills, ['ui', 'dsh-restart'])
}))