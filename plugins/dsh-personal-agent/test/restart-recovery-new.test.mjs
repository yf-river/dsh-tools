import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed } from '../lib/core.mjs'
import { RECOVERY_WAIT_MS, reconcileAfterRestart, inRecoveryWindow } from '../lib/restart-recovery.mjs'

function seedWithRunningTask(resilience) {
  const s = createSeed()
  s.tasks.push({ id: 't1', title: '续跑改造', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'w1', sub: '正在跑', detail: '原说明', workerState: 'running', ...(resilience ? { resilience } : {}) })
  return s
}

test('new recovery: no conclusion during the recovery window', () => {
  assert.equal(RECOVERY_WAIT_MS, 120_000)
  const s = seedWithRunningTask()
  const bootAt = 10_000
  const out = reconcileAfterRestart(s, { now: bootAt + 30_000, bootAt, report: null, reportFresh: false, waitMs: RECOVERY_WAIT_MS })
  const t = s.tasks[0]
  assert.equal(t.flag, 'run'); assert.equal(t.flagText, '运行中'); assert.equal(t.workerState, 'recovering')
  assert.equal(t.resilience?.bootReconciledAt, undefined); assert.equal(t.error, undefined); assert.equal(out.pending.length, 1); assert.equal(out.interrupted.length, 0)
})

test('new recovery: a late fresh report revives a task already marked interrupted', () => {
  const s = seedWithRunningTask({ resumeCount: 0, bootReconciledAt: 5_000 })
  s.tasks[0].flag = 'wait'; s.tasks[0].flagText = '中断了'; s.tasks[0].workerState = 'idle'; s.tasks[0].sub = 'Worker 这一轮被中断了（服务重启过）'
  const report = { at: '2026-12-28T08:04:59.225Z', trigger: 'snapshot+markers', resumedSessions: { w1: { status: 'resumed', at: '2026-12-28T08:04:59.225Z', source: 'snapshot', noticeQueued: true } } }
  const out = reconcileAfterRestart(s, { now: 20_000, bootAt: 5_000, report, reportFresh: true, maxAutoResumes: 3 })
  const t = s.tasks[0]
  assert.equal(t.flag, 'run'); assert.equal(t.flagText, '运行中'); assert.equal(t.workerState, 'running'); assert.equal(t.error, '')
  assert.equal(t.sub, '重启后已自动续上，续跑第 1 次'); assert.equal(t.resilience.resumeCount, 1); assert.equal(out.resumed.length, 1)
  assert.equal(out.attach[0].via, 'restart-resume'); assert.equal(t.events.some(e => e.type === 'resumed' && e.afterRestart === true), true)
  const again = reconcileAfterRestart(s, { now: 21_000, bootAt: 5_000, report, reportFresh: true, maxAutoResumes: 3 })
  assert.equal(t.resilience.resumeCount, 1); assert.equal(again.resumed.length, 0)
})

test('new recovery: after the wait, a missed worker gets one guarded resend with a cap', () => {
  const s = seedWithRunningTask()
  const bootAt = 10_000
  const first = reconcileAfterRestart(s, { now: bootAt + RECOVERY_WAIT_MS + 1, bootAt, report: null, reportFresh: false, waitMs: RECOVERY_WAIT_MS, autoContinue: true, maxAutoResumes: 3 })
  const t = s.tasks[0]
  assert.equal(first.resend.length, 1); assert.equal(first.resend[0].sessionId, 'w1')
  assert.match(first.resend[0].prompt, /先核对工作区和任务进度/); assert.equal(t.resilience.resumeCount, 1)
  assert.equal(t.events.filter(e => e.type === 'auto-continue').length, 1)
  const second = reconcileAfterRestart(s, { now: bootAt + RECOVERY_WAIT_MS + 2_000, bootAt, report: null, reportFresh: false, waitMs: RECOVERY_WAIT_MS, autoContinue: true, maxAutoResumes: 3 })
  assert.equal(second.resend.length, 0); assert.equal(second.interrupted.length, 0)
  const capped = seedWithRunningTask({ resumeCount: 3 })
  const out = reconcileAfterRestart(capped, { now: bootAt + RECOVERY_WAIT_MS + 1, bootAt, report: { at: 'x', resumedSessions: {} }, reportFresh: true, autoContinue: true, maxAutoResumes: 3 })
  assert.equal(out.resend.length, 0); assert.equal(out.interrupted[0].reason, 'resume-limit'); assert.equal(capped.tasks[0].flagText, '中断了')
})

test('new recovery: a batched follower waiting on merge review is never resumed as an interrupted worker', () => {
  for (const reviewState of ['pending', 'notified', 'running', 'batched']) {
    const s = createSeed()
    s.tasks.push({ id: 'f', title: '等待合并复核', state: 'doing', flag: 'run', flagText: reviewState === 'batched' ? '随交付复核中' : '秘书复核中', sessionId: 'w1', workerState: 'idle', finishedAt: 123, report: '原始汇报', review: { id: 'f:123', state: reviewState, ...(reviewState === 'batched' ? { batchLead: 'lead' } : {}) }, events: [] })
    const out = reconcileAfterRestart(s, { now: 10_000 + RECOVERY_WAIT_MS + 1, bootAt: 10_000, report: null, reportFresh: false, waitMs: RECOVERY_WAIT_MS, autoContinue: true, maxAutoResumes: 3 })
    assert.equal(out.resend.length, 0, reviewState); assert.equal(out.interrupted.length, 0, reviewState)
    assert.equal(s.tasks[0].review.state, reviewState); assert.equal(s.tasks[0].finishedAt, 123); assert.equal(s.tasks[0].report, '原始汇报')
  }
})

test('new recovery: late report after an automatic resend is idempotent', () => {
  const s = seedWithRunningTask()
  const bootAt = 10_000
  reconcileAfterRestart(s, { now: bootAt + RECOVERY_WAIT_MS + 1, bootAt, report: null, reportFresh: false, autoContinue: true })
  const report = { at: new Date(bootAt + 1_000).toISOString(), resumedSessions: { w1: { status: 'resumed', at: new Date(bootAt + 1_000).toISOString(), noticeQueued: true } } }
  const out = reconcileAfterRestart(s, { now: bootAt + RECOVERY_WAIT_MS + 2_000, bootAt, report, reportFresh: true, autoContinue: true })
  assert.equal(s.tasks[0].resilience.resumeCount, 1); assert.equal(out.resumed.length, 0); assert.equal(out.running.length, 1); assert.equal(s.tasks[0].flagText, '运行中')
})
