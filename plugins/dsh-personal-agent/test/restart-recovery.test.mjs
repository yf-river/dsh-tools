import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSeed, ensureTaskShape } from '../lib/core.mjs'
import { DEFAULT_MAX_AUTO_RESUMES, RESTART_RESUME_GUARD, reconcileAfterRestart, resumeCountOf, restartResumeLabel, withResumeGuard, recoveryEntryFor, isResumedEntry, isFreshRecoveryReport, isInfrastructureTurnEnd } from '../lib/restart-recovery.mjs'

function seedWithRunningTask(resilience) {
  const s = createSeed()
  s.tasks.push({ id: 't1', title: '续跑改造', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'w1', sub: '正在跑', detail: '原说明', workerState: 'running', ...(resilience ? { resilience } : {}) })
  return s
}

test('restart recovery: a resumed worker keeps the task 运行中 and records resumeCount', () => {
  const s = seedWithRunningTask()
  const report = { at: new Date().toISOString(), trigger: 'snapshot', resumedSessions: { w1: { status: 'resumed', at: '2026-12-22T02:00:00.000Z', source: 'snapshot', noticeQueued: true, goalRearmed: false, queuedRestored: 0 } } }
  const out = reconcileAfterRestart(s, { now: 1000, bootAt: 900, report, reportFresh: true, agentRunning: () => false , waitMs: 0})
  const t = s.tasks[0]
  assert.equal(t.flag, 'run'); assert.equal(t.flagText, '运行中'); assert.equal(t.error, '')
  assert.equal(t.resilience.resumeCount, 1); assert.equal(t.resilience.lastResumedAt, 1000)
  assert.equal(t.sub, '重启后已自动续上，续跑第 1 次')
  assert.deepEqual(out.attach, [{ taskId: 't1', sessionId: 'w1', via: 'restart-resume', resumeCount: 1 }])
  assert.ok(t.events.some(e => e.type === 'resumed' && e.afterRestart === true && e.resumeCount === 1))
  // Same report again must not double count.
  const again = reconcileAfterRestart(s, { now: 2000, bootAt: 900, report, reportFresh: true, agentRunning: () => false , waitMs: 0})
  assert.equal(t.resilience.resumeCount, 1); assert.equal(again.attach.length, 0)
})

test('restart recovery: failure, missing or stale report marks the task 中断了', () => {
  const failed = seedWithRunningTask()
  reconcileAfterRestart(failed, { now: 1000, bootAt: 900, waitMs: 0, reportFresh: true, report: { at: 'x', resumedSessions: {}, failedSessions: { w1: { status: 'failed', stage: 'reopen', error: 'not-found' } } } })
  assert.equal(failed.tasks[0].flagText, '中断了'); assert.equal(failed.tasks[0].flag, 'wait')
  const missing = seedWithRunningTask()
  reconcileAfterRestart(missing, { now: 1000, bootAt: 900, waitMs: 0, reportFresh: true, report: { at: 'x', resumedSessions: {} } })
  assert.equal(missing.tasks[0].flagText, '中断了')
  const stale = seedWithRunningTask()
  reconcileAfterRestart(stale, { now: 1000, bootAt: 900, waitMs: 0, reportFresh: false, report: { at: 'old', resumedSessions: { w1: { status: 'resumed' } } } })
  assert.equal(stale.tasks[0].flagText, '中断了')
})

test('restart recovery: waits for report while restart-button is still starting, then resumes', () => {
  const s = seedWithRunningTask()
  const pending = reconcileAfterRestart(s, { now: 1000, bootAt: 900, report: null, reportFresh: false, restartButtonActive: true })
  assert.equal(s.tasks[0].flagText, '运行中'); assert.equal(s.tasks[0].workerState, 'recovering'); assert.equal(pending.pending.length, 1)
  const report = { at: new Date(Date.now()).toISOString(), trigger: 'snapshot', resumedSessions: { w1: { status: 'resumed', at: new Date().toISOString() } } }
  const done = reconcileAfterRestart(s, { now: 2000, bootAt: 900, report, reportFresh: true, restartButtonActive: true , waitMs: 0})
  assert.equal(s.tasks[0].flagText, '运行中'); assert.equal(s.tasks[0].resilience.resumeCount, 1); assert.equal(done.resumed.length, 1)
})

test('restart recovery: already-running agent re-attaches without counting a resume', () => {
  const s = seedWithRunningTask()
  const out = reconcileAfterRestart(s, { now: 1000, bootAt: 900, report: null, reportFresh: false, agentRunning: sid => sid === 'w1' , waitMs: 0})
  assert.equal(resumeCountOf(s.tasks[0]), 0); assert.equal(out.running.length, 1); assert.equal(out.attach[0].via, 'already-running')
})

test('restart recovery: auto-resume limit stops the task and explains why', () => {
  const s = seedWithRunningTask({ resumeCount: DEFAULT_MAX_AUTO_RESUMES, lastResumedAt: 1 })
  const report = { at: new Date().toISOString(), resumedSessions: { w1: { status: 'resumed', at: new Date().toISOString() } } }
  const out = reconcileAfterRestart(s, { now: 5000, bootAt: 900, report, reportFresh: true, agentRunning: () => false , waitMs: 0})
  const t = s.tasks[0]
  assert.equal(t.flagText, '中断了'); assert.match(t.error, /上限/); assert.equal(t.resilience.resumeCount, DEFAULT_MAX_AUTO_RESUMES)
  assert.equal(out.interrupted[0].reason, 'resume-limit')
})

test('restart recovery: a task marked 中断了 during shutdown is revived when restart-button resumed it', () => {
  const s = createSeed()
  s.tasks.push({ id: 't1', title: '续跑改造', state: 'doing', flag: 'wait', flagText: '中断了', sessionId: 'w1', sub: 'Worker 这一轮被中断了（服务重启过）', error: '中断', workerState: 'idle' })
  const report = { at: new Date().toISOString(), trigger: 'snapshot', resumedSessions: { w1: { status: 'resumed', at: new Date().toISOString(), noticeQueued: true } } }
  const out = reconcileAfterRestart(s, { now: 1000, bootAt: 900, report, reportFresh: true, agentRunning: () => false , waitMs: 0})
  assert.equal(s.tasks[0].flagText, '运行中'); assert.equal(s.tasks[0].flag, 'run'); assert.equal(s.tasks[0].resilience.resumeCount, 1); assert.equal(out.resumed.length, 1)
  const plain = createSeed()
  plain.tasks.push({ id: 't2', title: 'x', state: 'doing', flag: 'wait', flagText: '中断了', sessionId: 'w2' })
  reconcileAfterRestart(plain, { now: 1000, bootAt: 900, waitMs: 0, report: { at: 'x', resumedSessions: {} }, reportFresh: true })
  assert.equal(plain.tasks[0].flagText, '中断了'); assert.equal(plain.tasks[0].resilience, undefined)
})

test('restart recovery: legacy list-shaped report entries are understood', () => {
  const report = { at: 't', resumed: [{ sessionId: 'w1', noticeQueued: true }] }
  assert.equal(isResumedEntry(recoveryEntryFor(report, 'w1')), true)
  assert.equal(isResumedEntry(recoveryEntryFor({ at: 't', skipped: [{ sessionId: 'w1', reason: 'nothing-to-resume' }] }, 'w1')), false)
  assert.equal(isFreshRecoveryReport({ at: '2026-12-22T00:00:00.000Z' }, Date.parse('2026-12-22T00:00:10.000Z')), false)
})

test('worker resume guard asks to verify progress and not redo verified work', () => {
  const text = withResumeGuard('请继续完成这件事。')
  assert.match(text, /先核对工作区和任务进度/)
  assert.match(text, /已经完成的部分不要重做/)
  assert.match(text, /如果任务已验收，只汇报结果，不要重复执行/)
  assert.equal(withResumeGuard(text), text)
  assert.equal(withResumeGuard(''), RESTART_RESUME_GUARD)
})

test('infrastructure turn end: hot-reload cancellations are recognized, user aborts are not', () => {
  assert.equal(isInfrastructureTurnEnd({ kind: 'error', error: { code: 'ABORTED', message: 'CodeBuddy 请求已取消' } }), true)
  assert.equal(isInfrastructureTurnEnd({ kind: 'aborted', reason: { kind: 'disposed' } }), true)
  assert.equal(isInfrastructureTurnEnd({ kind: 'aborted', reason: { kind: 'user' } }), false)
  assert.equal(isInfrastructureTurnEnd({ kind: 'aborted', reason: { kind: 'parent' } }), false)
  assert.equal(isInfrastructureTurnEnd({ kind: 'error', error: { code: 'TIMEOUT' } }), false)
  assert.equal(isInfrastructureTurnEnd({ kind: 'completed' }), false)
})

test('resilience display label reads resumeCount and survives old state backfill', () => {
  const old = { id: 't1', title: '旧任务', state: 'doing', flag: 'run', flagText: '运行中' }
  ensureTaskShape(old)
  assert.deepEqual(old.resilience, { resumeCount: 0 })
  assert.equal(restartResumeLabel(old), '')
  old.resilience = { resumeCount: 2 }
  assert.equal(restartResumeLabel(old), '重启后已自动续上，续跑第 2 次')
})
