import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

function fakeCtx({ promptsSucceed = true } = {}) {
  let handler = null
  const effects = []
  const disposed = []
  const events = {}
  const prompts = []
  const ctx = {
    logger: () => ({ info() {}, warn(msg) { disposed.push('WARN ' + msg) }, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register() { return () => {} } }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'sessionController') return {
        create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {},
        prompt: async (req) => { prompts.push(req); if (!promptsSucceed) throw new Error('worker unavailable'); return { accepted: true } },
      }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps) && deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else cb(ctx) },
    effect(fn) { const cleanup = fn(); effects.push(cleanup); return cleanup },
  }
  return {
    ctx, effects, disposed, prompts, events,
    request: (body) => new Promise((resolve) => {
      const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    }),
  }
}

function setupState(dir, tasks = []) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, streams: [], tasks, decisions: [], approvals: [], gate: [], chat: [], handled: [], learningLog: [], suggestions: [], consultations: [] }))
  return stateFile
}

function scopeRegistry() {
  const tools = new Map()
  const restrictions = []
  return {
    tools, restrictions,
    register(def) { if (tools.has(def.name)) throw new Error('tool "' + def.name + '" is already registered in this scope'); tools.set(def.name, def); return () => tools.delete(def.name) },
    restrict(filter) { const registration = { ...filter }; restrictions.push(registration); return () => { const at = restrictions.indexOf(registration); if (at >= 0) restrictions.splice(at, 1) } },
  }
}

async function created(fake, sessionId, registry) {
  const agent = { session: { id: sessionId }, ctx: { tools: registry } }
  for (const cb of fake.events['agent/created'] || []) await cb({ agent })
  return agent
}

function tmp(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pa-hotfix-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
    try { await fn(dir) } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
  }
}

test('hot reload releases the previous instance agent-scoped tools so the new instance can bind and read fresh state', tmp(async (dir) => {
  const stateFile = setupState(dir, [{ id: 't-old', title: '旧任务', owner: 'ai', state: 'doing', flag: 'run', sessionId: 'worker-1', events: [] }])
  const registry = scopeRegistry()
  const oldFake = fakeCtx(); apply(oldFake.ctx, { stateFile })
  await new Promise(resolve => setTimeout(resolve, 20))
  await created(oldFake, 'sec-1', registry); await created(oldFake, 'worker-1', registry)
  assert.equal(registry.tools.get('task_create').execute !== undefined, true)
  const create = oldFake.effects.at(-1)
  assert.equal(typeof create, 'function', 'the plugin registers a disposer for its agent tools')
  create()
  assert.deepEqual([...registry.tools.keys()], [])
  assert.deepEqual(registry.restrictions, [])
  assert.equal(oldFake.effects.at(-1), create)

  const newFake = fakeCtx(); apply(newFake.ctx, { stateFile })
  await new Promise(resolve => setTimeout(resolve, 20))
  await created(newFake, 'sec-1', registry); await created(newFake, 'worker-1', registry)
  assert.equal(registry.tools.size, 14)
  assert.equal(registry.restrictions.length, 1)
  await created(newFake, 'sec-1', registry)
  await oldFake.events['agent/created'][0]({ agent: { session: { id: 'sec-1' }, ctx: { tools: registry, register() { throw new Error('disposed instance must not reattach') }, restrict() { throw new Error('disposed instance must not reattach') } } } })
  const worker = await newFake.request({ action: 'state' })
  assert.equal(worker.ok, true)
  assert.equal(registry.tools.size, 14)
  const createdTask = await registry.tools.get('task_create').execute({ title: '热重载后新任务', detail: '证明秘书工具写进新实例状态' }, {})
  assert.match(createdTask.text, /已创建任务/)
  const fresh = await newFake.request({ action: 'state' })
  const id = createdTask.text.match(/t\d+/)[0]
  assert.ok(fresh.state.tasks.some(t => t.id === id), 'the tool bound after reload writes into the live instance state')
  const onDisk = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.ok(onDisk.tasks.some(t => t.id === id), 'and the task is durable')
  assert.equal(oldFake.effects.at(-1), create, 'disposing twice is harmless')
}))

test('a failed second attach rolls back partial registrations and keeps later attaches possible', tmp(async (dir) => {
  const stateFile = setupState(dir)
  const fake = fakeCtx(); apply(fake.ctx, { stateFile })
  await new Promise(resolve => setTimeout(resolve, 20))
  const registry = scopeRegistry()
  let failOnce = true
  const flaky = {
    register: (def) => registry.register(def),
    restrict(filter) { if (failOnce) { failOnce = false; throw new Error('temporary failure') } return registry.restrict(filter) },
    getAll: () => [{ name: 'bash' }],
  }
  const agent = { session: { id: 'sec-1' }, ctx: { tools: flaky } }
  for (const cb of fake.events['agent/created'] || []) { await cb({ agent }).catch(() => {}) }
  assert.deepEqual([...registry.tools.keys()], [])
  assert.deepEqual(registry.restrictions, [])
  await created(fake, 'sec-1', flaky)
  assert.equal(registry.restrictions.length, 1)
  assert.equal(registry.tools.size, 14)
}))

test('attach intersects the secretary allow list with inherited tools actually offered by this profile', tmp(async (dir) => {
  const stateFile = setupState(dir)
  const fake = fakeCtx(); apply(fake.ctx, { stateFile })
  await new Promise(resolve => setTimeout(resolve, 20))
  const calls = []
  const scoped = {
    register(def) { calls.push('register:' + def.name) },
    getAll() { return [{ name: 'bash' }, { name: 'read' }, { name: 'task_list' }] },
    restrict(filter) { calls.push(filter); return () => {} },
  }
  const tools = { ctx: { tools: scoped }, restrict() { throw new Error('global restrict used') } }
  await created(fake, 'sec-1', tools)
  assert.equal(calls.filter(c => typeof c === 'string' && c.startsWith('register:')).length, 14)
  assert.deepEqual(calls.at(-1), { allow: ['bash', 'read'] })
}))
