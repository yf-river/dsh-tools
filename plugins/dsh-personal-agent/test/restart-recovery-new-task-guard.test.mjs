import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed } from '../lib/core.mjs'
import { RECOVERY_WAIT_MS, reconcileAfterRestart, wasRunningBeforeBoot } from '../lib/restart-recovery.mjs'

const BOOT_AT = 1_798_448_575_464
const REPORT = { at: '2026-12-28T09:03:11.327Z', trigger: 'snapshot+markers', resumedSessions: { 'old-session': { status: 'resumed', at: '2026-12-28T09:03:11.327Z', noticeQueued: true } } }

function seedWith(tasks) {
  const s = createSeed()
  s.tasks.push(...tasks)
  return s
}

function newTask(overrides = {}) {
  return { id: 'new1', title: '启动后新建', state: 'doing', flag: 'run', flagText: '运行中', sub: '正在跑', workerState: 'running', createdAt: BOOT_AT + 129_732, updatedAt: BOOT_AT + 129_732, progress: [], ...overrides }
}

test('new task created after boot is untouched after the recovery window even without a sessionId', () => {
  const t = newTask()
  const s = seedWith([t])
  const out = reconcileAfterRestart(s, { now: BOOT_AT + RECOVERY_WAIT_MS + 10_000, bootAt: BOOT_AT, report: REPORT, reportFresh: true, waitMs: RECOVERY_WAIT_MS, autoContinue: true, maxAutoResumes: 3 })
  assert.equal(t.flag, 'run'); assert.equal(t.flagText, '运行中'); assert.equal(t.workerState, 'running')
  assert.equal(t.error, undefined); assert.equal(t.resilience, undefined); assert.equal(t.sub, '正在跑')
  assert.equal(out.pending.length, 0); assert.equal(out.resend.length, 0); assert.equal(out.attach.length, 0); assert.equal(out.interrupted.length, 0); assert.equal(out.changed, false)
})

test('new task created after boot is untouched inside the recovery window too', () => {
  const t = newTask({ createdAt: BOOT_AT + 1_000 })
  const s = seedWith([t])
  const out = reconcileAfterRestart(s, { now: BOOT_AT + 30_000, bootAt: BOOT_AT, report: null, reportFresh: false, waitMs: RECOVERY_WAIT_MS, autoContinue: true })
  assert.equal(t.flag, 'run'); assert.equal(t.flagText, '运行中'); assert.equal(t.workerState, 'running')
  assert.equal(t.resilience, undefined); assert.equal(out.pending.length, 0); assert.equal(out.resend.length, 0); assert.equal(out.changed, false)
})

test('new task with a sessionId that is missing from the report is not resent or interrupted', () => {
  const t = newTask({ sessionId: 'fresh-session', events: [{ type: 'dispatched', at: BOOT_AT + 132_000, sessionId: 'fresh-session' }] })
  const s = seedWith([t])
  const out = reconcileAfterRestart(s, { now: BOOT_AT + RECOVERY_WAIT_MS + 10_000, bootAt: BOOT_AT, report: REPORT, reportFresh: true, waitMs: RECOVERY_WAIT_MS, autoContinue: true, maxAutoResumes: 3 })
  assert.equal(t.flag, 'run'); assert.equal(t.resilience, undefined); assert.equal(out.resend.length, 0); assert.equal(out.interrupted.length, 0); assert.equal(out.attach.length, 0); assert.equal(out.changed, false)
})

test('pre-boot task dispatched only after boot is skipped rather than marked interrupted', () => {
  const t = newTask({ id: 'old1', createdAt: BOOT_AT - 500, sessionId: 's1', events: [{ type: 'dispatched', at: BOOT_AT + 2_000, sessionId: 's1' }] })
  const s = seedWith([t])
  const out = reconcileAfterRestart(s, { now: BOOT_AT + RECOVERY_WAIT_MS + 10_000, bootAt: BOOT_AT, report: REPORT, reportFresh: true, waitMs: RECOVERY_WAIT_MS, autoContinue: true })
  assert.equal(t.flag, 'run'); assert.equal(t.flagText, '运行中'); assert.equal(t.resilience, undefined); assert.equal(out.changed, false)
})

test('pre-boot task never dispatched is skipped rather than marked interrupted', () => {
  const t = newTask({ id: 'old2', createdAt: BOOT_AT - 500, events: [] })
  const s = seedWith([t])
  const out = reconcileAfterRestart(s, { now: BOOT_AT + RECOVERY_WAIT_MS + 10_000, bootAt: BOOT_AT, report: REPORT, reportFresh: true, autoContinue: true })
  assert.equal(t.flag, 'run'); assert.equal(t.resilience, undefined); assert.equal(out.interrupted.length, 0); assert.equal(out.changed, false)
})

test('pre-boot running task still follows the old interruption path when its worker is not back', () => {
  const t = newTask({ id: 'old3', createdAt: BOOT_AT - 60_000, sessionId: 'old-session-missing', events: [{ type: 'dispatched', at: BOOT_AT - 59_000, sessionId: 'old-session-missing' }] })
  const s = seedWith([t])
  const out = reconcileAfterRestart(s, { now: BOOT_AT + RECOVERY_WAIT_MS + 10_000, bootAt: BOOT_AT, report: REPORT, reportFresh: true, waitMs: RECOVERY_WAIT_MS, autoContinue: false, agentRunning: () => false })
  assert.equal(t.flag, 'wait'); assert.equal(t.flagText, '中断了'); assert.equal(t.resilience.bootReconciledAt, BOOT_AT); assert.equal(out.interrupted.length, 1)
})

test('a new task wrongly marked interrupted by this boot is revived once, without resend', () => {
  const t = newTask({ flag: 'wait', flagText: '中断了', workerState: 'running', error: '这一轮执行时服务重启了，Worker 被中断，最后的状态未知。可以点「重新执行」让它重做。', sessionId: 'fresh-session', sub: '正在：读代码', resilience: { resumeCount: 0, bootReconciledAt: BOOT_AT } })
  const s = seedWith([t])
  const opts = { now: BOOT_AT + RECOVERY_WAIT_MS + 10_000, bootAt: BOOT_AT, report: REPORT, reportFresh: true, waitMs: RECOVERY_WAIT_MS, autoContinue: true, maxAutoResumes: 3 }
  const out = reconcileAfterRestart(s, opts)
  assert.equal(t.flag, 'run'); assert.equal(t.flagText, '运行中'); assert.equal(t.workerState, 'running'); assert.equal(t.error, ''); assert.equal(t.sub, '正在：读代码')
  assert.equal(t.resilience.bootReconciledAt, BOOT_AT); assert.equal(t.resilience.resumeCount, 0)
  assert.equal(out.running.length, 1); assert.equal(out.resend.length, 0); assert.equal(out.interrupted.length, 0); assert.equal(out.changed, true)
  const again = reconcileAfterRestart(s, opts)
  assert.equal(again.changed, false); assert.equal(again.running.length, 0); assert.equal(t.resilience.resumeCount, 0); assert.equal(t.flag, 'run')
})

test('wasRunningBeforeBoot handles missing or zero bootAt conservatively', () => {
  const t = newTask()
  assert.equal(wasRunningBeforeBoot(t, 0), true)
  assert.equal(wasRunningBeforeBoot(t, NaN), true)
  assert.equal(wasRunningBeforeBoot(t, BOOT_AT), false)
  assert.equal(wasRunningBeforeBoot({ ...t, createdAt: BOOT_AT - 1, sessionId: 's' }, BOOT_AT), true)
  assert.equal(wasRunningBeforeBoot({ ...t, createdAt: undefined, events: [{ type: 'dispatched', at: BOOT_AT - 1 }], sessionId: 's' }, BOOT_AT), true)
  assert.equal(wasRunningBeforeBoot({ ...t, createdAt: undefined, events: [] }, BOOT_AT), false)
})
