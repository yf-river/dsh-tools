import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { __test } from '../index.js'

const {
  applySessionEvent, createMarkersState, readMarkers, writeMarkers, latestTurnInterrupted,
  assessCrashRisk, markerCandidates, claimAndRestore, resumeNotice, writeSnapshot,
  pendingPath, reportPath, markersPath, readJsonFile,
  isInfrastructureInterruption, latestTurnInfrastructure, autoContinueNotice, createAutoContinuation,
  findPendingAsk, questionResumeNotice,
} = __test

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'restart-recovery-'))
  return Promise.resolve().then(() => fn(dir)).finally(() => rmSync(dir, { recursive: true, force: true }))
}

function fakeSession(id, { origin } = {}) {
  return { id, header: origin === undefined ? {} : { origin } }
}

test('markers: turn/start opens a marker and a normal turn/end removes it', () => {
  const markers = createMarkersState(undefined, { pid: 1, bootTime: 1000 })
  const session = fakeSession('s1')
  assert.equal(applySessionEvent(markers, session, { type: 'turn/start' }, 2000), true)
  assert.equal(markers.sessions.s1.startedAt, 2000)
  assert.equal(markers.sessions.s1.since, 2000)
  assert.equal(applySessionEvent(markers, session, { type: 'turn/end', data: { reason: { kind: 'completed' } } }, 3000), true)
  assert.equal(markers.sessions.s1, undefined)
})

test('markers: a disposed turn/end marks the turn as interrupted instead of clearing it', () => {
  const markers = createMarkersState(undefined, { pid: 1, bootTime: 1000 })
  const session = fakeSession('s1')
  applySessionEvent(markers, session, { type: 'turn/start', data: { turn: 1 } }, 2000)
  const changed = applySessionEvent(markers, session, {
    type: 'turn/end',
    data: { reason: { kind: 'aborted', reason: { kind: 'disposed' } } },
  }, 3000)
  assert.equal(changed, true)
  assert.equal(markers.sessions.s1.interruptedAt, 3000)
  assert.equal(applySessionEvent(markers, session, { type: 'turn/start', data: { turn: 2 } }, 4000), true)
  assert.equal(markers.sessions.s1.interruptedAt, undefined, 'a fresh turn clears the previous interrupt mark')
  assert.equal(markers.sessions.s1.startedAt, 4000)
})

test('markers: title updates and subagent sessions are ignored', () => {
  const markers = createMarkersState(undefined, { pid: 1, bootTime: 1000 })
  const session = fakeSession('s1')
  applySessionEvent(markers, session, { type: 'turn/start' }, 2000)
  applySessionEvent(markers, session, { type: 'session/title', data: { title: '修复续跑' } }, 2500)
  assert.equal(markers.sessions.s1.title, '修复续跑')
  const sub = fakeSession('sub', { origin: 'subagent' })
  assert.equal(applySessionEvent(markers, sub, { type: 'turn/start' }, 2000), false)
  assert.equal(markers.sessions.sub, undefined)
})

test('latestTurnInterrupted reads the reopened session log', () => {
  const agentWith = events => ({ session: { ownEvents: () => events } })
  assert.equal(latestTurnInterrupted(agentWith([{ type: 'turn/start' }, { type: 'turn/end', data: { reason: { kind: 'interrupted' } } }])), true)
  assert.equal(latestTurnInterrupted(agentWith([{ type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'disposed' } } } }])), true)
  assert.equal(latestTurnInterrupted(agentWith([{ type: 'turn/start' }])), true)
  assert.equal(latestTurnInterrupted(agentWith([{ type: 'turn/end', data: { reason: { kind: 'completed' } } }])), false)
  // A fresh turn after an interrupted one makes the latest turn closed normally.
  assert.equal(latestTurnInterrupted(agentWith([
    { type: 'turn/end', data: { reason: { kind: 'interrupted' } } },
    { type: 'turn/start' },
    { type: 'turn/end', data: { reason: { kind: 'completed' } } },
  ])), false)
})

test('crash risk: only an unexpected stop before settle is held', () => {
  const config = { minUptimeMs: 60000, crashPolicy: 'ask' }
  assert.equal(assessCrashRisk(undefined, 2, config, 100000).risk, false)
  assert.equal(assessCrashRisk({ pid: 1, startedAt: 1000, settled: false, intentional: false }, 2, config, 100000).risk, true)
  assert.equal(assessCrashRisk({ pid: 1, startedAt: 1000, settled: true, intentional: false }, 2, config, 100000).risk, false)
  assert.equal(assessCrashRisk({ pid: 1, startedAt: 1000, settled: false, intentional: true }, 2, config, 100000).risk, false)
  assert.equal(assessCrashRisk({ pid: 1, startedAt: 1000, settled: false, intentional: false }, 2, { ...config, crashPolicy: 'resume' }, 100000).risk, false)
  assert.equal(assessCrashRisk({ pid: 2, startedAt: 1000, settled: false, intentional: false }, 2, config, 100000).risk, false, 'same pid is a hot reload')
  const young = assessCrashRisk({ pid: 1, startedAt: 95000, settled: false, intentional: false }, 2, config, 100000)
  assert.equal(young.risk, true)
  assert.equal(young.ranForMs, 5000)
})

test('markers survive a same-pid hot reload and open markers carry over to a new pid', () => {
  const previous = { version: 1, process: { pid: 10, startedAt: 100, settled: true, intentional: false }, sessions: { s1: { since: 200 } } }
  const reloaded = createMarkersState(readMarkersFrom(previous), { pid: 10, bootTime: 999 })
  assert.equal(reloaded.sessions.s1.since, 200)
  assert.equal(reloaded.process.startedAt, 100)
  const fresh = createMarkersState(readMarkersFrom(previous), { pid: 11, bootTime: 999 })
  assert.deepEqual(fresh.sessions, { s1: { since: 200 } }, 'open markers wait for the recovery pass to clear them')
  assert.equal(fresh.process.startedAt, 999)
  assert.equal(fresh.process.settled, false)
})

function readMarkersFrom(value) {
  return value
}

test('markerCandidates skips sessions already covered by the snapshot and stale markers', () => {
  const now = Date.now()
  const candidates = markerCandidates({
    a: { since: now },
    b: { since: now },
    old: { since: now - 90 * 60 * 1000 },
  }, [{ sessionId: 'a' }], 30 * 60 * 1000, now)
  assert.deepEqual(candidates.map(item => item.sessionId), ['b'])
  assert.equal(candidates[0].source, 'marker')
})

function recoveryContext({ sessions = {}, followup = [], fail = {} } = {}) {
  const goalsResumed = []
  const calls = { followup, goalsResumed }
  const agents = new Map()
  for (const [id, info] of Object.entries(sessions)) agents.set(id, info)
  const ctx = {
    get(name) {
      if (name === 'sessionController') {
        return {
          async resolveAgent(id) {
            if (fail[id] !== undefined) return { error: { message: fail[id] } }
            const info = agents.get(id)
            if (info === undefined) return { error: { message: 'not-found' } }
            return { agent: info.agent }
          },
        }
      }
      if (name === 'goals') {
        return {
          get: agent => agent.goal,
          resume(agent, ref) { goalsResumed.push([agent.id, ref]) },
        }
      }
      return undefined
    },
    logger: { info() {}, warn() {} },
  }
  return { ctx, calls }
}

function makeAgent(id, { status = 'idle', goal, events = [], queued = [] } = {}) {
  const followups = []
  const appends = []
  const agent = {
    id,
    status,
    goal,
    session: { ownEvents: () => events },
    followup(message) { followups.push(message); queued.push(message) },
    inbox: { nextTurn: [], append(kind, message) { appends.push([kind, message]) } },
    followups,
    appends,
  }
  return agent
}

test('crash-loop hold leaves state.json for the user decision and does not resume', async () => {
  await withDir(async (dir) => {
    const agent = makeAgent('s1')
    const { ctx } = recoveryContext({ sessions: { s1: { agent } } })
    writeSnapshot(dir, [{ sessionId: 's1', turnOpen: true }], [])
    writeMarkers(dir, {
      version: 1,
      process: { pid: 999, startedAt: 1000, settled: false, intentional: false },
      sessions: { s1: { since: 2000 } },
    })
    const config = { dir, sessions: ['*'], maxAgeMs: 60 * 60 * 1000, keepArchives: 5, minUptimeMs: 60000, crashPolicy: 'ask' }
    const report = await claimAndRestore(ctx, config, { pid: 1000, now: () => 105000 })
    assert.equal(report.status, 'held')
    assert.equal(report.trigger, 'held-for-decision')
    assert.equal(agent.followups.length, 0)
    assert.equal(existsSync(join(dir, 'state.json')), true, 'snapshot kept for the held decision')
    assert.equal(existsSync(pendingPath(dir)), true)
    assert.equal(readFileSync(join(dir, 'journal.log'), 'utf8').includes('held for a user decision'), true)
  })
})

test('a resume decision restores the held snapshot once: notice, queued input and goal', async () => {
  await withDir(async (dir) => {
    const queued = [
      { id: 'q1', role: 'user', content: [{ type: 'text', text: 'first' }] },
      { id: 'q2', role: 'user', content: [{ type: 'text', text: 'second' }] },
    ]
    const agent = makeAgent('s1', { goal: { id: 'g1', phase: 'active', activation: 'disarmed', revision: 3 } })
    const { ctx, calls } = recoveryContext({ sessions: { s1: { agent } } })
    writeSnapshot(dir, [{ sessionId: 's1', turnOpen: true, queued, goalId: 'g1', goalPhase: 'active', goalRevision: 3 }], [])
    writeMarkers(dir, { version: 1, process: { pid: 999, startedAt: 1000, settled: false, intentional: false }, sessions: { s1: { since: 2000 } } })
    const config = { dir, sessions: ['*'], maxAgeMs: 60 * 60 * 1000, keepArchives: 5, minUptimeMs: 60000, crashPolicy: 'ask' }
    await claimAndRestore(ctx, config, { pid: 1000, now: () => 105000 })
    const report = await claimAndRestore(ctx, config, { pid: 1000, now: () => 106000, decision: 'resume' })
    assert.equal(report.status, 'ok')
    assert.equal(report.trigger, 'snapshot')
    assert.equal(report.resumed.length, 1)
    assert.equal(report.resumed[0].sessionId, 's1')
    assert.equal(report.resumed[0].noticeQueued, true)
    assert.equal(report.queuedRestored, 2)
    assert.equal(report.goalsRearmed, 1)
    assert.equal(agent.followups.length, 2, 'notice first, then first queued message through followup')
    assert.equal(agent.followups[0].source.kind, 'restart-resume')
    assert.equal(agent.followups[1].id, 'q1')
    assert.deepEqual(agent.appends.map(item => item[1].id), ['q2'])
    assert.deepEqual(calls.goalsResumed, [['s1', { id: 'g1', revision: 3 }]])
    assert.equal(existsSync(pendingPath(dir)), false)
    assert.equal(existsSync(join(dir, 'state.json')), false, 'the snapshot was claimed once')
  })
})

test('a dismiss decision archives the held snapshot and restores nothing', async () => {
  await withDir(async (dir) => {
    const agent = makeAgent('s1')
    const { ctx } = recoveryContext({ sessions: { s1: { agent } } })
    writeSnapshot(dir, [{ sessionId: 's1', turnOpen: true }], [])
    writeMarkers(dir, { version: 1, process: { pid: 999, startedAt: 1000, settled: false, intentional: false }, sessions: { s1: {} } })
    const config = { dir, sessions: ['*'], maxAgeMs: 60 * 60 * 1000, keepArchives: 5, minUptimeMs: 60000, crashPolicy: 'ask' }
    await claimAndRestore(ctx, config, { pid: 1000, now: () => 105000 })
    const report = await claimAndRestore(ctx, config, { pid: 1000, now: () => 106000, decision: 'dismiss' })
    assert.equal(report.status, 'dismissed')
    assert.equal(agent.followups.length, 0)
    assert.equal(existsSync(pendingPath(dir)), false)
    assert.equal(existsSync(join(dir, 'state.json')), false)
  })
})

test('markers alone resume a crashed turn and skip a marker whose turn finished normally', async () => {
  await withDir(async (dir) => {
    const open = makeAgent('s-open', { events: [{ type: 'turn/start' }] })
    const finished = makeAgent('s-done', { events: [{ type: 'turn/start' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }] })
    const { ctx } = recoveryContext({ sessions: { 's-open': { agent: open }, 's-done': { agent: finished } } })
    writeMarkers(dir, {
      version: 1,
      process: { pid: 999, startedAt: 1000, settled: true, intentional: false },
      sessions: { 's-open': { since: 800000, title: 'open' }, 's-done': { since: 800000 } },
    })
    const config = { dir, sessions: ['*'], maxAgeMs: 60 * 60 * 1000, keepArchives: 5, minUptimeMs: 60000, crashPolicy: 'ask' }
    const report = await claimAndRestore(ctx, config, { pid: 1000, now: () => 900000 })
    assert.equal(report.trigger, 'markers')
    assert.equal(open.followups.length, 1)
    assert.equal(open.followups[0].content[0].text.includes('重启前快照：'), true)
    assert.equal(open.followups[0].content[0].text.includes(markersPath(dir)), true)
    assert.equal(finished.followups.length, 0)
    assert.deepEqual(report.skipped.map(item => item.sessionId), ['s-done'])
    assert.equal(report.resumed[0].source, 'marker')
  })
})

test('a normal settled restart resumes from the snapshot and reports counts', async () => {
  await withDir(async (dir) => {
    const agent = makeAgent('s1')
    const { ctx } = recoveryContext({ sessions: { s1: { agent } } })
    writeSnapshot(dir, [{ sessionId: 's1', turnOpen: true }], [])
    writeMarkers(dir, { version: 1, process: { pid: 999, startedAt: 1000, settled: true, intentional: true }, sessions: {} })
    const config = { dir, sessions: ['*'], maxAgeMs: 60 * 60 * 1000, keepArchives: 5, minUptimeMs: 60000, crashPolicy: 'ask' }
    const report = await claimAndRestore(ctx, config, { pid: 1000, now: () => 900000 })
    assert.equal(report.status, 'ok')
    assert.equal(report.trigger, 'snapshot')
    assert.equal(report.resumed.length, 1)
    const saved = readJsonFile(reportPath(dir))
    assert.equal(saved.resumed[0].sessionId, 's1')
    const journal = readFileSync(join(dir, 'journal.log'), 'utf8')
    assert.match(journal, /recovery summary ok \| snapshot \| resumed 1 \| failed 0 \| skipped 0 \| queued 0 \| goals re-armed 0 \| reading 0/)
  })
})

test('the recovery report records failed sessions with a reason', async () => {
  await withDir(async (dir) => {
    const { ctx } = recoveryContext({ sessions: {}, fail: { s1: 'writer held' } })
    writeSnapshot(dir, [{ sessionId: 's1', turnOpen: true }], [])
    const config = { dir, sessions: ['*'], maxAgeMs: 60 * 60 * 1000, keepArchives: 5, minUptimeMs: 60000, crashPolicy: 'ask' }
    const report = await claimAndRestore(ctx, config, { pid: 1000, now: () => 900000 })
    assert.equal(report.status, 'partial')
    assert.equal(report.failed[0].sessionId, 's1')
    assert.equal(report.failed[0].stage, 'reopen')
    assert.equal(report.failed[0].error, 'writer held')
  })
})

test('an existing state.json without markers or a process record still resumes', async () => {
  await withDir(async (dir) => {
    const agent = makeAgent('s1')
    const { ctx } = recoveryContext({ sessions: { s1: { agent } } })
    writeFileSync(join(dir, 'state.json'), JSON.stringify({
      createdAt: new Date().toISOString(),
      pid: 42,
      sessions: [{ sessionId: 's1', turnOpen: true }],
    }))
    const config = { dir, sessions: ['*'], maxAgeMs: 60 * 60 * 1000, keepArchives: 5, minUptimeMs: 60000, crashPolicy: 'ask' }
    const report = await claimAndRestore(ctx, config, { pid: 1000, now: () => Date.now() })
    assert.equal(agent.followups.length, 1)
    assert.equal(report.resumed.length, 1)
  })
})

test('the status summary reads the latest recovery report', async () => {
  await withDir(async (dir) => {
    assert.equal(readJsonFile(reportPath(dir)), undefined)
    writeFileSync(reportPath(dir), JSON.stringify({ status: 'ok', resumed: [{ sessionId: 's1' }] }))
    assert.equal(readJsonFile(reportPath(dir)).status, 'ok')
  })
})

test('recovery report keeps per-session maps for resumed and failed sessions', async () => {
  await withDir(async (dir) => {
    const healthy = makeAgent('s1')
    writeSnapshot(dir, [{ sessionId: 's1', turnOpen: true, source: 'snapshot' }], [])
    const okCtx = recoveryContext({ sessions: { s1: { agent: healthy } } }).ctx
    const config = { dir, sessions: ['*'], maxAgeMs: 60 * 60 * 1000, keepArchives: 5, minUptimeMs: 60000, crashPolicy: 'ask' }
    const okReport = await claimAndRestore(okCtx, config, { pid: 1000, now: () => 900000 })
    assert.equal(okReport.resumedSessions.s1.status, 'resumed')
    assert.equal(okReport.resumedSessions.s1.source, 'snapshot')
    assert.equal(okReport.resumedSessions.s1.noticeQueued, true)
    assert.equal(okReport.resumedSessions.s1.goalRearmed, false)
    assert.ok(okReport.resumedSessions.s1.at)
    assert.deepEqual(okReport.failedSessions, {})
    const saved = JSON.parse(readFileSync(reportPath(dir), 'utf8'))
    assert.equal(saved.resumedSessions.s1.noticeQueued, true)

    const badDir = join(dir, 'bad')
    writeSnapshot(dir, [{ sessionId: 's2', turnOpen: true }], [])
    const badCtx = recoveryContext({ sessions: {}, fail: { s2: 'writer held' } }).ctx
    const badReport = await claimAndRestore(badCtx, { ...config, dir }, { pid: 1000, now: () => 900000 })
    assert.equal(badReport.failedSessions.s2.status, 'failed')
    assert.equal(badReport.failedSessions.s2.stage, 'reopen')
    assert.equal(badReport.failedSessions.s2.error, 'writer held')
    const savedBad = JSON.parse(readFileSync(reportPath(dir), 'utf8'))
    assert.equal(savedBad.failedSessions.s2.error, 'writer held')
    assert.deepEqual(savedBad.resumedSessions, {})
    void badDir
  })
})

test('infrastructure interruption classification covers disposed turns and provider ABORTED, not user aborts', () => {
  assert.equal(isInfrastructureInterruption({ kind: 'aborted', reason: { kind: 'disposed' } }), true)
  assert.equal(isInfrastructureInterruption({ kind: 'error', error: { code: 'ABORTED', message: 'CodeBuddy 请求已取消' } }), true)
  assert.equal(isInfrastructureInterruption({ kind: 'aborted', reason: { kind: 'user' } }), false)
  assert.equal(isInfrastructureInterruption({ kind: 'aborted', reason: { kind: 'parent' } }), false)
  assert.equal(isInfrastructureInterruption({ kind: 'error', error: { code: 'TIMEOUT' } }), false)
  assert.equal(isInfrastructureInterruption({ kind: 'completed' }), false)
})

test('latestTurnInfrastructure reads the latest turn/end reason', () => {
  const agentWith = events => ({ session: { ownEvents: () => events } })
  assert.equal(latestTurnInfrastructure(agentWith([{ type: 'turn/start' }, { type: 'turn/end', data: { reason: { kind: 'error', error: { code: 'ABORTED' } } } }])), true)
  assert.equal(latestTurnInfrastructure(agentWith([{ type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'disposed' } } } }])), true)
  assert.equal(latestTurnInfrastructure(agentWith([{ type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } }])), false)
  assert.equal(latestTurnInfrastructure(agentWith([{ type: 'turn/end', data: { reason: { kind: 'completed' } } }])), false)
  assert.equal(latestTurnInfrastructure(agentWith([{ type: 'turn/start' }])), false)
})

test('autoContinueNotice asks to resume without duplicating unknown work', () => {
  const notice = autoContinueNotice('CodeBuddy 请求已取消')
  assert.equal(notice.role, 'user')
  assert.equal(notice.source.kind, 'restart-resume')
  const text = notice.content[0].text
  assert.match(text, /基础设施中断/)
  assert.match(text, /CodeBuddy 请求已取消/)
  assert.match(text, /已经完成的部分不要重做/)
  assert.match(text, /结果未知/)
  assert.match(text, /不要直接重复可能有副作用的操作/)
})

function autoContinueContext({ agents = {} } = {}) {
  const map = new Map(Object.entries(agents))
  return {
    get(name) {
      if (name === 'agents') return { get: id => map.get(id), list: () => [...map.values()] }
      if (name === 'llm') return { listProviders: () => [{ id: 'codebuddy', name: 'CodeBuddy' }] }
      return undefined
    },
    logger: { info() {}, warn() {} },
  }
}

function autoAgent(id, { status = 'idle', events = [], provider = 'codebuddy' } = {}) {
  const followups = []
  const agent = {
    id,
    status,
    session: { ownEvents: () => events, requestContext: () => ({ provider, model: 'deepseek-v4.1-flash' }) },
    model: { current: () => ({ provider, model: 'deepseek-v4.1-flash' }) },
    followup(message) { followups.push(message) },
  }
  return { agent, followups }
}

function markersFor() {
  return createMarkersState(undefined, { pid: 1, bootTime: 1000 })
}

const autoConfig = dir => ({
  dir, sessions: ['*'], maxAutoContinues: 3, autoContinueDelayMs: 5, autoContinueMaxWaitMs: 2000,
})

const abortedTurn = [{ type: 'turn/start' }, { type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'CodeBuddy 请求已取消', code: 'ABORTED' } } } }]

function endTurn(controller, markers, id, reason, persist = () => {}) {
  applySessionEvent(markers, { id, header: {} }, { type: 'turn/end', data: { reason } }, Date.now())
  return controller.note({ id, header: {} }, { type: 'turn/end', data: { reason } }, persist)
}

test('auto-continue: a provider ABORTED turn is continued once after a reload', async () => {
  await withDir(async (dir) => {
    const { agent, followups } = autoAgent('s1', { events: abortedTurn })
    const ctx = autoContinueContext({ agents: { s1: agent } })
    const markers = markersFor()
    const controller = createAutoContinuation(ctx, autoConfig(dir), markers)
    try {
      const changed = endTurn(controller, markers, 's1', { kind: 'error', error: { message: 'CodeBuddy 请求已取消', code: 'ABORTED' } })
      assert.equal(changed, true)
      assert.equal(markers.sessions.s1.autoContinues, 1)
      await delay(80)
      assert.equal(followups.length, 1)
      assert.equal(followups[0].source.kind, 'restart-resume')
      assert.match(followups[0].content[0].text, /基础设施中断/)
      assert.match(readFileSync(join(dir, 'journal.log'), 'utf8'), /auto-continued interrupted session/)
    } finally { controller.dispose() }
  })
})

test('auto-continue: waits for the replacement provider adapter before continuing', async () => {
  await withDir(async (dir) => {
    const { agent, followups } = autoAgent('s1', { events: abortedTurn })
    let providers = []
    const ctx = {
      get(name) {
        if (name === 'agents') return { get: () => agent }
        if (name === 'llm') return { listProviders: () => providers }
        return undefined
      },
      logger: { info() {}, warn() {} },
    }
    const markers = markersFor()
    const controller = createAutoContinuation(ctx, autoConfig(dir), markers)
    try {
      endTurn(controller, markers, 's1', { kind: 'error', error: { message: 'CodeBuddy 请求已取消', code: 'ABORTED' } })
      await delay(80)
      assert.equal(followups.length, 0)
      providers = [{ id: 'codebuddy', name: 'CodeBuddy' }]
      await delay(400)
      assert.equal(followups.length, 1)
    } finally { controller.dispose() }
  })
})

test('auto-continue: consecutive retries are bounded and a normal turn/end resets the count', async () => {
  await withDir(async (dir) => {
    const { agent, followups } = autoAgent('s1', { events: abortedTurn })
    const ctx = autoContinueContext({ agents: { s1: agent } })
    const markers = markersFor()
    const config = { ...autoConfig(dir), autoContinueDelayMs: 0 }
    const controller = createAutoContinuation(ctx, config, markers)
    try {
      for (let i = 0; i < 3; i += 1) {
        const did = endTurn(controller, markers, 's1', { kind: 'error', error: { message: 'x', code: 'ABORTED' } })
        assert.equal(did, true)
        await delay(30)
      }
      assert.equal(followups.length, 3)
      const blocked = endTurn(controller, markers, 's1', { kind: 'error', error: { message: 'x', code: 'ABORTED' } })
      assert.equal(blocked, false, 'a fourth infrastructure interruption in one turn is not continued')
      await delay(30)
      assert.equal(followups.length, 3)
      assert.equal(markers.sessions.s1, undefined)
      // A normal turn/end clears the marker and resets the count for the next interruption.
      applySessionEvent(markers, { id: 's1', header: {} }, { type: 'turn/start', data: { turn: 2 } }, Date.now())
      applySessionEvent(markers, { id: 's1', header: {} }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }, Date.now())
      assert.equal(markers.sessions.s1, undefined)
      applySessionEvent(markers, { id: 's1', header: {} }, { type: 'turn/start', data: { turn: 3 } }, Date.now())
      const did = endTurn(controller, markers, 's1', { kind: 'error', error: { message: 'x', code: 'ABORTED' } })
      assert.equal(did, true)
      await delay(30)
      assert.equal(followups.length, 4)
      assert.equal(markers.sessions.s1.autoContinues, 1)
    } finally { controller.dispose() }
  })
})

test('auto-continue: user aborts, normal errors and intentional restarts are not continued', async () => {
  await withDir(async (dir) => {
    const { agent, followups } = autoAgent('s1', { events: abortedTurn })
    const { agent: userAborted, followups: userFollowups } = autoAgent('s2', { events: [{ type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } }] })
    const ctx = autoContinueContext({ agents: { s1: agent, s2: userAborted } })
    const markers = markersFor()
    const controller = createAutoContinuation(ctx, autoConfig(dir), markers)
    try {
      assert.equal(endTurn(controller, markers, 's1', { kind: 'error', error: { message: 'timeout', code: 'TIMEOUT' } }), false)
      assert.equal(endTurn(controller, markers, 's2', { kind: 'aborted', reason: { kind: 'user' } }), false)
      assert.equal(endTurn(controller, markers, 's2', { kind: 'aborted', reason: { kind: 'parent' } }), false)
      await delay(40)
      assert.equal(followups.length, 0)
      assert.equal(userFollowups.length, 0)
      markers.process.intentional = true
      assert.equal(endTurn(controller, markers, 's1', { kind: 'error', error: { message: 'x', code: 'ABORTED' } }), false)
      await delay(40)
      assert.equal(followups.length, 0)
    } finally { controller.dispose() }
  })
})

test('auto-continue: a turn that changed before dispatch is not continued', async () => {
  await withDir(async (dir) => {
    const { agent, followups } = autoAgent('s1', { events: [{ type: 'turn/end', data: { reason: { kind: 'completed' } } }] })
    const ctx = autoContinueContext({ agents: { s1: agent } })
    const markers = markersFor()
    const config = { ...autoConfig(dir), autoContinueDelayMs: 10 }
    const controller = createAutoContinuation(ctx, config, markers)
    try {
      endTurn(controller, markers, 's1', { kind: 'error', error: { message: 'x', code: 'ABORTED' } })
      agent.session.ownEvents = () => [{ type: 'turn/start' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }]
      await delay(80)
      assert.equal(followups.length, 0)
    } finally { controller.dispose() }
  })
})

test('findPendingAsk recognises native and PTC asks cut by host disposal', () => {
  const questions = [
    { id: 'scope', header: '本轮范围', question: '做到哪一层？', options: [{ label: '后端接口', description: '先做接口' }, { label: '前端页面' }], multi_select: true },
  ]
  const ptcEvents = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'tool/ptc-dispatch-start', data: { subCallId: 'run_1:ptc:1', name: 'ask_user_question', arguments: { questions } } },
    { type: 'tool/ptc-dispatch', data: { subCallId: 'run_1:ptc:1', name: 'ask_user_question', isError: true, content: [{ type: 'text', text: 'Error: {"kind":"disposed"}' }] } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'disposed' } } } },
  ]
  const ptc = findPendingAsk(ptcEvents)
  assert.equal(ptc.callId, 'run_1:ptc:1')
  assert.equal(ptc.via, 'ptc')
  assert.equal(ptc.status, 'interrupted')
  assert.deepEqual(ptc.questions, questions)

  const nativeEvents = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'tool/call', data: { callId: 'ask_1', name: 'ask_user_question', arguments: JSON.stringify({ questions }) } },
    { type: 'tool/result', data: { message: { toolCallId: 'ask_1', content: [{ type: 'text', text: 'aborted' }] }, error: { name: 'UserQuestionError', code: 'ASK_ABORTED' } } },
  ]
  const native = findPendingAsk(nativeEvents)
  assert.equal(native.callId, 'ask_1')
  assert.equal(native.via, 'native')
  assert.equal(native.status, 'interrupted')

  // An open ask whose result was never recorded is still waiting for an answer.
  const open = findPendingAsk(nativeEvents.slice(0, 2))
  assert.equal(open.status, 'open')
})

test('findPendingAsk ignores answered, cancelled, timed-pending, and previous-turn asks', () => {
  const questions = [{ id: 'q', question: '要删掉吗？' }]
  const answered = [
    { type: 'turn/start' },
    { type: 'tool/call', data: { callId: 'ask_1', name: 'ask_user_question', arguments: JSON.stringify({ questions }) } },
    { type: 'tool/result', data: { message: { toolCallId: 'ask_1', isError: false, content: [{ type: 'text', text: '{"answers":[{"id":"q","selected":["删掉"]}]}' }] } } },
  ]
  assert.equal(findPendingAsk(answered), undefined)
  const cancelled = [
    { type: 'turn/start' },
    { type: 'tool/call', data: { callId: 'ask_1', name: 'ask_user_question', arguments: JSON.stringify({ questions }) } },
    { type: 'tool/result', data: { message: { toolCallId: 'ask_1', isError: true, content: [{ type: 'text', text: 'cancelled' }] }, error: { name: 'UserQuestionError', code: 'ASK_CANCELLED' } } },
  ]
  assert.equal(findPendingAsk(cancelled), undefined)
  const timedPending = [
    { type: 'turn/start' },
    { type: 'tool/ptc-dispatch-start', data: { subCallId: 'run_1:ptc:1', name: 'ask_user_question', arguments: { questions } } },
    { type: 'tool/ptc-dispatch', data: { subCallId: 'run_1:ptc:1', name: 'ask_user_question', isError: false, content: [{ type: 'text', text: '{"pending":true,"callId":"run_1:ptc:1"}' }] } },
  ]
  assert.equal(findPendingAsk(timedPending), undefined)
  const laterTurn = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'tool/call', data: { callId: 'ask_1', name: 'ask_user_question', arguments: JSON.stringify({ questions }) } },
    { type: 'tool/result', data: { message: { toolCallId: 'ask_1', isError: true, content: [{ type: 'text', text: 'Error: {"kind":"disposed"}' }] } } },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'disposed' } } } },
    { type: 'turn/start', data: { turn: 2 } },
  ]
  assert.equal(findPendingAsk(laterTurn), undefined)
})

test('a restart snapshot with an unanswered ask re-queues the question, not a generic continue', async () => {
  await withDir(async (dir) => {
    const questions = [{ id: 'scope', question: '做到哪一层？', options: [{ label: '后端接口' }] }]
    const events = [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'tool/ptc-dispatch-start', data: { subCallId: 'run_1:ptc:1', name: 'ask_user_question', arguments: { questions } } },
      { type: 'tool/ptc-dispatch', data: { subCallId: 'run_1:ptc:1', name: 'ask_user_question', isError: true, content: [{ type: 'text', text: 'Error: {"kind":"disposed"}' }] } },
    ]
    const agent = makeAgent('s1', { events })
    const pending = findPendingAsk(events)
    const { ctx } = recoveryContext({ sessions: { s1: { agent } } })
    writeSnapshot(dir, [{ sessionId: 's1', turnOpen: true, pendingAsk: pending }], [])
    const config = { dir, sessions: ['*'], maxAgeMs: 60 * 60 * 1000, keepArchives: 5, minUptimeMs: 60000, crashPolicy: 'ask' }
    const report = await claimAndRestore(ctx, config, { pid: 1000, now: () => 900000 })
    assert.equal(report.resumed.length, 1)
    assert.equal(report.resumed[0].pendingAskRequeued, true)
    assert.equal(agent.followups.length, 1)
    const text = agent.followups[0].content[0].text
    assert.match(text, /ask_user_question/)
    assert.match(text, /不要自行假设答案/)
    assert.match(text, /原问题：/)
    assert.deepEqual(JSON.parse(text.slice(text.indexOf('原问题：') + 4, text.indexOf('重启前快照：'))), questions)
    assert.match(text, /重启前快照：/)
    assert.doesNotMatch(text, /请按 goal 继续推进/)
    assert.match(readFileSync(join(dir, 'journal.log'), 'utf8'), /queued the unanswered-question notice s1 \| run_1:ptc:1/)
  })
})

test('marker recovery also repeats an unanswered ask from the Session log', async () => {
  await withDir(async (dir) => {
    const questions = [{ id: 'q', question: '继续吗？', options: [{ label: '继续' }, { label: '停止' }] }]
    const events = [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'tool/call', data: { callId: 'ask_1', name: 'ask_user_question', arguments: JSON.stringify({ questions }) } },
      { type: 'tool/result', data: { message: { toolCallId: 'ask_1', isError: true, content: [{ type: 'text', text: 'Error: ask_user_question was aborted' }] }, error: { name: 'UserQuestionError', code: 'ASK_ABORTED' } } },
      { type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'disposed' } } } },
    ]
    const agent = makeAgent('s1', { events })
    const { ctx } = recoveryContext({ sessions: { s1: { agent } } })
    writeMarkers(dir, { version: 1, process: { pid: 999, startedAt: 1000, settled: true, intentional: false }, sessions: { s1: { since: 800000 } } })
    const config = { dir, sessions: ['*'], maxAgeMs: 60 * 60 * 1000, keepArchives: 5, minUptimeMs: 60000, crashPolicy: 'ask' }
    const report = await claimAndRestore(ctx, config, { pid: 1000, now: () => 900000 })
    assert.equal(report.resumed[0].pendingAskRequeued, true)
    assert.equal(agent.followups.length, 1)
    const text = agent.followups[0].content[0].text
    assert.match(text, /原问题：/)
    const raw = text.slice(text.indexOf('原问题：') + 4)
    const end = raw.lastIndexOf(']') + 1
    assert.deepEqual(JSON.parse(raw.slice(0, end)), questions)
  })
})

test('a restart with an answered ask keeps the ordinary continue notice', async () => {
  await withDir(async (dir) => {
    const questions = [{ id: 'q', question: '选哪个？', options: [{ label: 'A' }, { label: 'B' }] }]
    const events = [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'tool/call', data: { callId: 'ask_1', name: 'ask_user_question', arguments: JSON.stringify({ questions }) } },
      { type: 'tool/result', data: { message: { toolCallId: 'ask_1', isError: false, content: [{ type: 'text', text: '{"answers":[{"id":"q","selected":["A"]}]}' }] } } },
    ]
    const agent = makeAgent('s1', { events })
    const { ctx } = recoveryContext({ sessions: { s1: { agent } } })
    writeSnapshot(dir, [{ sessionId: 's1', turnOpen: true }], [])
    const config = { dir, sessions: ['*'], maxAgeMs: 60 * 60 * 1000, keepArchives: 5, minUptimeMs: 60000, crashPolicy: 'ask' }
    const report = await claimAndRestore(ctx, config, { pid: 1000, now: () => 900000 })
    assert.equal(report.resumed[0].noticeQueued, true)
    assert.equal(report.resumed[0].pendingAskRequeued, undefined)
    assert.match(agent.followups[0].content[0].text, /按 goal 继续推进/)
  })
})

test('questionResumeNotice carries the question batch verbatim and forbids assuming answers', () => {
  const pending = { callId: 'c1', via: 'ptc', status: 'interrupted', questions: [{ id: 'scope', question: '范围？', options: [{ label: 'A' }], multi_select: true }] }
  const notice = questionResumeNotice(pending, '/tmp/processed-1.json')
  assert.equal(notice.role, 'user')
  assert.equal(notice.source.kind, 'restart-resume')
  const text = notice.content[0].text
  assert.match(text, /不要自行假设答案/)
  assert.match(text, /立即调用 ask_user_question/)
  assert.ok(text.includes('/tmp/processed-1.json'))
})

test('resumeNotice keeps the snapshot path and adds tool, subagent and goal guidance', () => {
  const notice = resumeNotice('/tmp/processed-1.json')
  const text = notice.content[0].text
  assert.equal(notice.role, 'user')
  assert.equal(notice.source.kind, 'restart-resume')
  assert.ok(text.includes('/tmp/processed-1.json'))
  assert.match(text, /结果未知/)
  assert.match(text, /先核对/)
  assert.match(text, /子代理/)
  assert.match(text, /不会自己回复/)
  assert.match(text, /重新委托或继续/)
  assert.match(text, /goal/)
  assert.match(text, /不要只完成当前一步/)
  assert.match(text, /先核对工作区和任务进度，已经完成的部分不要重做/)
  assert.match(text, /如果任务已经验收，只汇报结果，不要重复执行/)
})
