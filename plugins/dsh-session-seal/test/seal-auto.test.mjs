import test from 'node:test'
import assert from 'node:assert/strict'

import {
  activeWork,
  createAutoSealer,
  qualifiesBySize,
  resolveAutoConfig,
  supervisorOf,
} from '../auto-seal.js'

const MiB = 1024 * 1024

/** A minimal fake Host context for the auto-seal controller. */
function fakeCtx({ sessions = [], agents = [], stats = {}, archived = [], goals, appExit, appReady } = {}) {
  const sessionMap = new Map(sessions.map(entry => [entry.id, entry]))
  const agentMap = new Map(agents)
  let flushCount = 0
  return {
    get flushCount() { return flushCount },
    get(name) {
      if (name === 'sessions') {
        return {
          list: () => [...sessionMap.values()],
          get: id => sessionMap.get(id),
          flush: async () => {
            flushCount += 1
            return true
          },
        }
      }
      if (name === 'agents') return { list: () => [...agentMap.values()], get: id => agentMap.get(id) }
      if (name === 'sessionPersistence') return { stat: async id => stats[id] }
      if (name === 'workspaceRegistry') return { archivedSessionIds: archived }
      if (name === 'goals') return goals
      if (name === 'appExit') return appExit
      if (name === 'appReady') return appReady
      return undefined
    },
  }
}

function session(id, header = {}) {
  return { id, header: { id, createdAt: 0, isSeeded: false, ...header } }
}

const quietLogger = { info() {}, warn() {} }

test('resolveAutoConfig applies defaults and rejects invalid values', () => {
  const defaults = resolveAutoConfig(undefined)
  assert.deepEqual(defaults, {
    enabled: false,
    thresholdBytes: 8 * MiB,
    scanIntervalMs: 60000,
    restartAfterSeal: true,
    restartDelayMs: 5000,
    restartRetryMs: 5000,
    cooldownMs: 600000,
  })

  const custom = resolveAutoConfig({ autoSeal: true, thresholdBytes: 4 * MiB, restartAfterSeal: false })
  assert.equal(custom.enabled, true)
  assert.equal(custom.thresholdBytes, 4 * MiB)
  assert.equal(custom.restartAfterSeal, false)

  assert.throws(() => resolveAutoConfig({ autoSeal: 'yes' }), /autoSeal/)
  assert.throws(() => resolveAutoConfig({ thresholdBytes: 0 }), /thresholdBytes/)
  assert.throws(() => resolveAutoConfig({ scanIntervalMs: 0 }), /scanIntervalMs/)
  assert.throws(() => resolveAutoConfig({ cooldownMs: -1 }), /cooldownMs/)
})

test('qualifiesBySize only accepts a materialized artifact at or above the threshold', () => {
  assert.equal(qualifiesBySize({ sizeBytes: 8 * MiB }, 8 * MiB), true)
  assert.equal(qualifiesBySize({ sizeBytes: 8 * MiB - 1 }, 8 * MiB), false)
  assert.equal(qualifiesBySize({}, 8 * MiB), false)
  assert.equal(qualifiesBySize(undefined, 8 * MiB), false)
})

test('activeWork detects running, queued, and active goals', () => {
  assert.deepEqual(activeWork({ status: 'idle', inbox: { nextTurn: [], nextStep: [] } }, undefined),
    { active: false, running: false, queued: 0, goal: false })
  assert.equal(activeWork({ status: 'running', inbox: { nextTurn: [], nextStep: [] } }, undefined).active, true)
  assert.equal(activeWork({ status: 'idle', inbox: { nextTurn: [{}], nextStep: [] } }, undefined).active, true)
  assert.equal(activeWork({ status: 'idle', inbox: { nextTurn: [], nextStep: [{}] } }, undefined).active, true)
  const goals = { get: () => ({ phase: 'active' }) }
  assert.equal(activeWork({ status: 'idle', inbox: { nextTurn: [], nextStep: [] } }, goals).active, true)
  const paused = { get: () => ({ phase: 'paused' }) }
  assert.equal(activeWork({ status: 'idle', inbox: { nextTurn: [], nextStep: [] } }, paused).active, false)
})

test('supervisorOf recognizes systemd and pm2 only', () => {
  assert.equal(supervisorOf({ INVOCATION_ID: 'x' }), 'systemd')
  assert.equal(supervisorOf({ PM2_HOME: 'x' }), 'pm2')
  assert.equal(supervisorOf({}), undefined)
})

test('seals a large idle ordinary Session and schedules a restart', async () => {
  const ctx = fakeCtx({
    sessions: [session('s1')],
    agents: [['s1', { id: 's1', status: 'idle', inbox: { nextTurn: [], nextStep: [] } }]],
    stats: { s1: { sizeBytes: 9 * MiB } },
    appExit: () => { exits.push('exit') },
    appReady: { onReady: listener => listener() },
  })
  const exits = []
  const sealed = []
  const sealer = createAutoSealer({
    ctx,
    seal: async (id) => {
      sealed.push(id)
      return { newSessionId: 's2' }
    },
    config: resolveAutoConfig({ autoSeal: true, restartDelayMs: 1 }),
    env: { INVOCATION_ID: 'unit' },
    logger: quietLogger,
  })

  assert.equal(ctx.get('sessions').flush !== undefined, true)
  const result = await sealer.checkSession('s1')
  assert.equal(result.outcome, 'sealed')
  assert.deepEqual(sealed, ['s1'])
  assert.equal(ctx.flushCount, 1)

  await sealer.attemptRestart()
  assert.deepEqual(exits, ['exit'])
  sealer.dispose()
})

test('skips subagent and side Sessions, archived Sessions, and busy Sessions', async () => {
  const ctx = fakeCtx({
    sessions: [
      session('sub', { origin: 'subagent' }),
      session('side', { origin: 'side' }),
      session('archived'),
      session('busy'),
    ],
    agents: [['busy', { id: 'busy', status: 'running', inbox: { nextTurn: [], nextStep: [] } }]],
    stats: {
      sub: { sizeBytes: 20 * MiB },
      side: { sizeBytes: 20 * MiB },
      archived: { sizeBytes: 20 * MiB },
      busy: { sizeBytes: 20 * MiB },
    },
    archived: ['archived'],
    appExit: () => { throw new Error('must not exit') },
  })
  let calls = 0
  const sealer = createAutoSealer({
    ctx,
    seal: async () => { calls += 1; return { newSessionId: 'x' } },
    config: resolveAutoConfig({ autoSeal: true }),
    env: { INVOCATION_ID: 'unit' },
    logger: quietLogger,
  })

  assert.equal((await sealer.checkSession('sub')).outcome, 'not-ordinary')
  assert.equal((await sealer.checkSession('side')).outcome, 'not-ordinary')
  assert.equal((await sealer.checkSession('archived')).outcome, 'archived')
  assert.equal((await sealer.checkSession('busy')).outcome, 'busy')
  assert.equal(calls, 0)
  sealer.dispose()
})

test('below-threshold Sessions are not sealed', async () => {
  const ctx = fakeCtx({
    sessions: [session('small')],
    agents: [['small', { id: 'small', status: 'idle', inbox: { nextTurn: [], nextStep: [] } }]],
    stats: { small: { sizeBytes: 2 * MiB } },
  })
  let calls = 0
  const sealer = createAutoSealer({
    ctx,
    seal: async () => { calls += 1; return {} },
    config: resolveAutoConfig({ autoSeal: true }),
    env: { INVOCATION_ID: 'unit' },
    logger: quietLogger,
  })
  assert.equal((await sealer.checkSession('small')).outcome, 'below-threshold')
  assert.equal(calls, 0)
  sealer.dispose()
})

test('a failing seal cools down so a scan does not retry it immediately', async () => {
  let clock = 1000
  const ctx = fakeCtx({
    sessions: [session('big')],
    agents: [['big', { id: 'big', status: 'idle', inbox: { nextTurn: [], nextStep: [] } }]],
    stats: { big: { sizeBytes: 10 * MiB } },
  })
  let calls = 0
  const sealer = createAutoSealer({
    ctx,
    seal: async () => {
      calls += 1
      const error = new Error('no compaction')
      error.code = 'NO_COMPACTION'
      throw error
    },
    config: resolveAutoConfig({ autoSeal: true, cooldownMs: 60000 }),
    now: () => clock,
    env: { INVOCATION_ID: 'unit' },
    logger: quietLogger,
  })

  assert.equal((await sealer.checkSession('big')).outcome, 'failed')
  assert.equal((await sealer.checkSession('big')).outcome, 'cooldown')
  clock += 60001
  assert.equal((await sealer.checkSession('big')).outcome, 'failed')
  assert.equal(calls, 2)
  sealer.dispose()
})

test('concurrent checks for the same Session do not seal twice', async () => {
  const ctx = fakeCtx({
    sessions: [session('big')],
    agents: [['big', { id: 'big', status: 'idle', inbox: { nextTurn: [], nextStep: [] } }]],
    stats: { big: { sizeBytes: 10 * MiB } },
  })
  let calls = 0
  let release
  const gate = new Promise(resolve => { release = resolve })
  const sealer = createAutoSealer({
    ctx,
    seal: async () => {
      calls += 1
      await gate
      return { newSessionId: 'new' }
    },
    config: resolveAutoConfig({ autoSeal: true }),
    env: { INVOCATION_ID: 'unit' },
    logger: quietLogger,
  })
  const first = sealer.checkSession('big')
  const second = await sealer.checkSession('big')
  assert.equal(second.outcome, 'in-flight')
  release()
  assert.equal((await first).outcome, 'sealed')
  assert.equal(calls, 1)
  sealer.dispose()
})

test('restart is skipped without a supervisor and deferred while an Agent has active work', async () => {
  const exits = []
  const appExit = () => { exits.push('exit') }

  const noSupervisor = createAutoSealer({
    ctx: fakeCtx({ appExit }),
    seal: async () => ({}),
    config: resolveAutoConfig({ autoSeal: true }),
    env: {},
    logger: quietLogger,
  })
  assert.equal((await noSupervisor.attemptRestart()).outcome, 'no-supervisor')
  assert.deepEqual(exits, [])

  const blocked = createAutoSealer({
    ctx: fakeCtx({
      agents: [['running', { id: 'running', status: 'running', inbox: { nextTurn: [], nextStep: [] } }]],
      appExit,
    }),
    seal: async () => ({}),
    config: resolveAutoConfig({ autoSeal: true, restartRetryMs: 100 }),
    env: { INVOCATION_ID: 'unit' },
    logger: quietLogger,
  })
  assert.equal((await blocked.attemptRestart()).outcome, 'deferred')
  assert.deepEqual(exits, [])
  blocked.dispose()
  noSupervisor.dispose()
})

test('a Session with an active goal is not sealed', async () => {
  const ctx = fakeCtx({
    sessions: [session('goal')],
    agents: [['goal', { id: 'goal', status: 'idle', inbox: { nextTurn: [], nextStep: [] } }]],
    stats: { goal: { sizeBytes: 20 * MiB } },
    goals: { get: () => ({ phase: 'active' }) },
  })
  let calls = 0
  const sealer = createAutoSealer({
    ctx,
    seal: async () => { calls += 1; return {} },
    config: resolveAutoConfig({ autoSeal: true }),
    env: { INVOCATION_ID: 'unit' },
    logger: quietLogger,
  })
  assert.equal((await sealer.checkSession('goal')).outcome, 'busy')
  assert.equal(calls, 0)
  sealer.dispose()
})

test('scan inspects live Sessions in order and start runs the first scan after readiness', async () => {
  const ctx = fakeCtx({
    sessions: [session('big'), session('small')],
    agents: [
      ['big', { id: 'big', status: 'idle', inbox: { nextTurn: [], nextStep: [] } }],
      ['small', { id: 'small', status: 'idle', inbox: { nextTurn: [], nextStep: [] } }],
    ],
    stats: { big: { sizeBytes: 9 * MiB }, small: { sizeBytes: MiB } },
  })
  const sealed = []
  const sealer = createAutoSealer({
    ctx,
    seal: async (id) => {
      sealed.push(id)
      return { newSessionId: 'successor' }
    },
    config: resolveAutoConfig({ autoSeal: true, restartAfterSeal: false }),
    env: { INVOCATION_ID: 'unit' },
    logger: quietLogger,
  })

  const results = await sealer.scan()
  assert.deepEqual(results.map(result => [result.sessionId, result.outcome]), [
    ['big', 'sealed'],
    ['small', 'below-threshold'],
  ])
  assert.deepEqual(sealed, ['big'])

  let readyListener
  const readyCtx = fakeCtx({
    sessions: [session('big')],
    agents: [['big', { id: 'big', status: 'idle', inbox: { nextTurn: [], nextStep: [] } }]],
    stats: { big: { sizeBytes: 9 * MiB } },
    appReady: { onReady: (listener) => { readyListener = listener; return () => {} } },
  })
  const started = []
  const startedSealer = createAutoSealer({
    ctx: readyCtx,
    seal: async (id) => {
      started.push(id)
      return { newSessionId: 'successor' }
    },
    config: resolveAutoConfig({ autoSeal: true, restartAfterSeal: false }),
    env: { INVOCATION_ID: 'unit' },
    logger: quietLogger,
  })
  startedSealer.start()
  assert.equal(typeof readyListener, 'function')
  assert.deepEqual(started, [])
  readyListener()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(started, ['big'])
  startedSealer.dispose()
  sealer.dispose()
})

test('an automatic restart goes through the unified restart control when it is mounted', async () => {
  const exits = []
  const requests = []
  const ctx = fakeCtx({
    appExit: () => { exits.push('exit') },
  })
  const originalGet = ctx.get
  ctx.get = (name) => {
    if (name === 'restartControl') {
      return {
        requestRestart: (reason, options) => {
          requests.push({ reason, options })
          return { ok: true, supervisor: 'systemd', pending: true, delayMs: options?.delayMs ?? 150 }
        },
      }
    }
    return originalGet(name)
  }
  const sealer = createAutoSealer({
    ctx,
    seal: async () => ({}),
    config: resolveAutoConfig({ autoSeal: true }),
    env: { INVOCATION_ID: 'unit' },
    logger: quietLogger,
  })
  const result = await sealer.attemptRestart()
  assert.equal(result.outcome, 'restarting')
  assert.deepEqual(requests, [{ reason: 'session-seal', options: undefined }])
  assert.deepEqual(exits, [], 'the unified control owns the exit')
  sealer.dispose()
})

test('without restart-button or appExit the fallback restart hook is used', async () => {
  let called = 0
  const sealer = createAutoSealer({
    ctx: fakeCtx(),
    seal: async () => ({}),
    config: resolveAutoConfig({ autoSeal: true }),
    env: { INVOCATION_ID: 'unit' },
    logger: quietLogger,
    requestRestart: async () => { called += 1; return { ok: true } },
  })
  assert.equal((await sealer.attemptRestart()).outcome, 'restarting')
  assert.equal(called, 1)
  sealer.dispose()
})

test('a failed fallback restart hook reports no-exit without marking restarting', async () => {
  const sealer = createAutoSealer({
    ctx: fakeCtx(),
    seal: async () => ({}),
    config: resolveAutoConfig({ autoSeal: true }),
    env: { INVOCATION_ID: 'unit' },
    logger: quietLogger,
    requestRestart: async () => ({ ok: false, error: 'no-systemd-run' }),
  })
  assert.equal((await sealer.attemptRestart()).outcome, 'no-exit')
  sealer.dispose()
})
