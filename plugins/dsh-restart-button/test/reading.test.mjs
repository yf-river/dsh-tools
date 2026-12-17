import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { __test } from '../index.js'

const { collectReading, restoreReading, writeSnapshot, claimAndRestore, whitelisted, resolveConfig } = __test

/** A fake Host context carrying only the services these helpers read. */
function fakeCtx({ sessionStatus, agents, goals } = {}) {
  const services = { sessionStatus, agents, goals }
  return { get: name => services[name], logger: { info() {}, warn() {} } }
}

test('collectReading keeps only sessions with a non-empty reading record', () => {
  const records = new Map([
    ['s1', { completedTurn: 4, readTurn: 2, manualUnread: false, failed: false }],
    ['s2', { completedTurn: 0, readTurn: 0, manualUnread: false, failed: false }],
    ['s3', { completedTurn: 0, readTurn: 0, manualUnread: true, failed: false }],
  ])
  const ctx = fakeCtx({ sessionStatus: { records } })
  assert.deepEqual(collectReading(ctx).map(r => r.sessionId), ['s1', 's3'])
})

test('collectReading copies the fields that drive the reminder', () => {
  const records = new Map([['s1', { completedTurn: 7, readTurn: 3, manualUnread: true, failed: true }]])
  const [entry] = collectReading(fakeCtx({ sessionStatus: { records } }))
  assert.deepEqual(entry, { sessionId: 's1', completedTurn: 7, readTurn: 3, manualUnread: true, failed: true })
})

test('collectReading is empty when the service or its map is absent', () => {
  assert.deepEqual(collectReading(fakeCtx({})), [])
  assert.deepEqual(collectReading(fakeCtx({ sessionStatus: {} })), [])
})

test('restoreReading writes the records back and publishes each one', () => {
  const published = []
  const status = {
    records: new Map(),
    publish(sessionId, record) { published.push([sessionId, record]) },
  }
  const ctx = fakeCtx({ sessionStatus: status })
  const dir = mkdtempSync(join(tmpdir(), 'restart-reading-'))
  try {
    const n = restoreReading(ctx, dir, [
      { sessionId: 's1', completedTurn: 4, readTurn: 2, manualUnread: false, failed: false },
      { sessionId: 's2', completedTurn: 1, readTurn: 1, manualUnread: true, failed: true },
    ])
    assert.equal(n, 2)
    assert.deepEqual([...status.records.keys()].sort(), ['s1', 's2'])
    assert.deepEqual(status.records.get('s1'), { completedTurn: 4, readTurn: 2, manualUnread: false, failed: false })
    assert.deepEqual(status.records.get('s2'), { completedTurn: 1, readTurn: 1, manualUnread: true, failed: true })
    assert.equal(published.length, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('restoreReading tolerates malformed entries and missing services', () => {
  const dir = mkdtempSync(join(tmpdir(), 'restart-reading-'))
  try {
    assert.equal(restoreReading(fakeCtx({}), dir, []), 0)
    assert.equal(restoreReading(fakeCtx({}), dir, [{ sessionId: 's1' }]), 0)
    const status = { records: new Map(), publish() {} }
    const n = restoreReading(fakeCtx({ sessionStatus: status }), dir, [
      null,
      { completedTurn: 2 },
      { sessionId: '', completedTurn: 2 },
      { sessionId: 's1', completedTurn: 'x', readTurn: -1, manualUnread: 1, failed: 'yes' },
    ])
    assert.equal(n, 1)
    assert.deepEqual(status.records.get('s1'), { completedTurn: 0, readTurn: 0, manualUnread: false, failed: false })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the reading snapshot is plain JSON that round-trips', () => {
  const records = new Map([['s1', { completedTurn: 12, readTurn: 9, manualUnread: false, failed: true }]])
  const snapshot = collectReading(fakeCtx({ sessionStatus: { records } }))
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), snapshot)
})

test('whitelist matching still covers exact ids and prefixes', () => {
  assert.equal(whitelisted(['*'], 'anything'), true)
  assert.equal(whitelisted(['session-*'], 'session-a'), true)
  assert.equal(whitelisted(['session-a'], 'session-ab'), false)
  assert.equal(whitelisted(['session-'], 'session-a'), false)
  assert.equal(whitelisted([], 'session-a'), false)
})

test('config defaults keep the resume whitelist empty', () => {
  assert.deepEqual(resolveConfig({}).sessions, [])
  assert.deepEqual(resolveConfig({ sessions: ['*'] }).sessions, ['*'])
})

test('a snapshot without sessions still restores reading reminders once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'restart-reading-'))
  try {
    const before = new Map([['s1', { completedTurn: 15, readTurn: 11, manualUnread: false, failed: false }]])
    const snapshot = collectReading(fakeCtx({ sessionStatus: { records: before } }))
    writeSnapshot(dir, [], snapshot)

    // The next process starts with an empty sessionStatus map.
    const records = new Map()
    const published = []
    const status = { records, publish(id, record) { published.push([id, record]) } }
    const ctx = fakeCtx({ sessionStatus: status })
    await claimAndRestore(ctx, { dir, maxAgeMs: 60000, keepArchives: 20 })

    assert.deepEqual(records.get('s1'), { completedTurn: 15, readTurn: 11, manualUnread: false, failed: false })
    assert.equal(published.length, 1)

    // The state file was claimed, so a second boot has nothing left to replay.
    const again = new Map()
    await claimAndRestore(fakeCtx({ sessionStatus: { records: again, publish() {} } }), { dir, maxAgeMs: 60000, keepArchives: 20 })
    assert.equal(again.size, 0)
    assert.match(readFileSync(join(dir, 'journal.log'), 'utf8'), /restored reading reminders 1 session\(s\)/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an existing record is never overwritten by the snapshot', () => {
  const present = { completedTurn: 3, readTurn: 3, manualUnread: false, failed: false }
  const map = new Map([['s1', present]])
  const status = { records: map, publish(id) { if (id === 's1') throw new Error('must not publish a skipped record') } }
  const dir = mkdtempSync(join(tmpdir(), 'restart-reading-'))
  try {
    const n = restoreReading(fakeCtx({ sessionStatus: status }), dir, [
      { sessionId: 's1', completedTurn: 1, readTurn: 0, manualUnread: true, failed: false },
      { sessionId: 's2', completedTurn: 2, readTurn: 0, manualUnread: true, failed: false },
    ])
    assert.equal(n, 1)
    assert.equal(map.get('s1'), present, 'the live record wins')
    assert.deepEqual(map.get('s2'), { completedTurn: 2, readTurn: 0, manualUnread: true, failed: false })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the unified restart takes the snapshot at exit time and goes through the launcher', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'restart-control-'))
  try {
    const events = []
    const exits = []
    const ctx = {
      get: name => name === 'appExit' ? (code) => exits.push(code) : undefined,
      logger: { info() {}, warn() {} },
    }
    const control = __test.createRestartControl(
      ctx,
      { dir, sessions: ['*'], startDelayMs: 0, maxAgeMs: 60000, keepArchives: 5 },
      () => { events.push('snapshot'); return 2 },
      { supervisor: () => 'systemd', schedule: (fn) => { events.push('scheduled'); setTimeout(fn, 0) } },
    )
    const outcome = control.requestRestart('session-seal', { delayMs: 0 })
    assert.deepEqual(outcome, { ok: true, supervisor: 'systemd', pending: true, delayMs: 0 })
    assert.deepEqual(events, ['scheduled'], 'no snapshot until the scheduled exit')
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.deepEqual(events, ['scheduled', 'snapshot'])
    assert.deepEqual(exits, [0])
    assert.match(readFileSync(join(dir, 'journal.log'), 'utf8'), /restart requested session-seal \| supervisor systemd \| delay 0ms/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the unified restart refuses without a supervisor and never exits', () => {
  const dir = mkdtempSync(join(tmpdir(), 'restart-control-'))
  try {
    let snapshots = 0
    let scheduled = 0
    const control = __test.createRestartControl(
      { get: () => undefined, logger: { info() {}, warn() {} } },
      { dir, sessions: ['*'], startDelayMs: 0, maxAgeMs: 60000, keepArchives: 5 },
      () => { snapshots += 1; return 0 },
      { supervisor: () => undefined, schedule: () => { scheduled += 1 } },
    )
    assert.deepEqual(control.requestRestart('http-route'), { ok: false, error: 'no-supervisor' })
    assert.equal(snapshots, 0)
    assert.equal(scheduled, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a delayed restart is clamped and snapshots only when it fires', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'restart-control-'))
  try {
    const scheduled = []
    const control = __test.createRestartControl(
      { get: () => undefined, logger: { info() {}, warn() {} } },
      { dir, sessions: [], startDelayMs: 0, maxAgeMs: 60000, keepArchives: 5 },
      () => 0,
      { supervisor: () => 'systemd', schedule: (fn, ms) => { scheduled.push({ fn, ms }) } },
    )
    assert.equal(control.requestRestart('agent-command', { delayMs: 999999 }).delayMs, 15000)
    assert.equal(control.requestRestart('agent-command', { delayMs: -5 }).delayMs, 0)
    assert.equal(control.requestRestart('agent-command', { delayMs: 'soon' }).delayMs, 150)
    assert.equal(scheduled.length, 3)
    assert.deepEqual(scheduled.map(entry => entry.ms), [15000, 0, 150])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
