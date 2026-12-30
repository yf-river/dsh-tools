import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

function harness({ archived = [], headers = [], listFails = false, createdId = 'session-fresh' } = {}) {
  let handler = null
  const calls = { create: [], rename: [], list: 0 }
  const events = {}
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register() {} }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'sessionController') return {
        create: async (req) => { calls.create.push(req); return { sessionId: createdId } },
        rename: async (req) => { calls.rename.push(req) },
        selectModel: async () => {},
        prompt: async () => ({ accepted: true }),
      }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }), archivedSessionIds: archived }
      if (name === 'sessionPersistence') return {
        list: async () => { calls.list += 1; if (listFails) throw new Error('persistence unavailable'); return headers.map(h => ({ header: h })) },
      }
      return undefined
    },
    on(name, cb) { events[name] = cb; return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  const request = (body) => new Promise((resolve) => {
    const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
    const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
    handler(req, res, { principal: { kind: 'owner' } })
  })
  return { ctx, calls, request, events }
}

async function withState(state, opts, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-secretary-seal-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    const stateFile = join(dir, 'personal-agent', 'state.json')
    writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'session-old', secretarySessionNamed: true, tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [], briefInjected: {}, ...state }))
    const { ctx, calls, request, events } = harness(opts)
    apply(ctx, { stateFile })
    await fn({ request, calls, stateFile, events })
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; try { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 25 }) } catch {} }
}

test('secretary session sealed by auto-seal: follows parentSession chain to the live successor and persists it', async () => {
  await withState({}, {
    archived: ['session-old', 'session-mid', 'session-side'],
    headers: [
      { id: 'session-old', createdAt: 1 },
      { id: 'session-mid', createdAt: 2, parentSession: 'session-old' },
      { id: 'session-new', createdAt: 3, parentSession: 'session-mid' },
      { id: 'session-ordinary-fork', createdAt: 4 },
      { id: 'session-side', createdAt: 5, parentSession: 'session-old', origin: 'side' },
    ],
  }, async ({ request, calls, stateFile }) => {
    const body = await request({ action: 'state' })
    assert.equal(body.secretarySessionId, 'session-new')
    assert.deepEqual(calls.create, [])
    assert.deepEqual(calls.rename, [])
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.secretarySessionId, 'session-new')
    assert.equal(saved.secretarySessionNamed, true)
  })
})

test('secretary session archived while persistence scan fails: keeps pointer for a later retry', async () => {
  await withState({}, { archived: ['session-old'], listFails: true }, async ({ request, calls, stateFile }) => {
    const body = await request({ action: 'state' })
    assert.equal(body.secretarySessionId, 'session-old')
    assert.deepEqual(calls.create, [])
    assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).secretarySessionId, 'session-old')
  })
})

test('secretary session archived without any successor: falls back to creating a fresh named secretary session', async () => {
  await withState({}, { archived: ['session-old'], headers: [{ id: 'session-old', createdAt: 1 }], createdId: 'session-fresh' }, async ({ request, calls, stateFile }) => {
    const body = await request({ action: 'state' })
    assert.equal(body.secretarySessionId, 'session-fresh')
    assert.equal(calls.create.length, 1)
    assert.equal(calls.rename.length, 1)
    assert.equal(calls.rename[0].title, '人生搭子')
    assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).secretarySessionId, 'session-fresh')
  })
})
test('auto-seal creates successor agent: agent/created adopts it immediately before the old archive lands', async () => {
  await withState({}, { headers: [] }, async ({ calls, stateFile, events }) => {
    await events['agent/created']({ agent: { session: { id: 'session-new', header: { id: 'session-new', parentSession: 'session-old' } } } })
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.secretarySessionId, 'session-new')
    assert.equal(saved.secretarySessionNamed, true)
    assert.deepEqual(calls.create, [])
  })
})

test('ordinary fork and side/subagent children of the secretary are not adopted', async () => {
  await withState({}, { headers: [] }, async ({ stateFile, events }) => {
    await events['agent/created']({ agent: { session: { id: 'session-fork', header: { id: 'session-fork' } } } })
    await events['agent/created']({ agent: { session: { id: 'session-side', header: { id: 'session-side', parentSession: 'session-old', origin: 'side' } } } })
    await events['agent/created']({ agent: { session: { id: 'session-sub', header: { id: 'session-sub', parentSession: 'session-old', origin: 'subagent' } } } })
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.secretarySessionId, 'session-old')
  })
})
