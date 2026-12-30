/** Pure startup recovery rules shared by the secretary host and its tests. */
import { addTaskEvent } from './core.mjs'

export const DEFAULT_MAX_AUTO_RESUMES = 3
export const RESTART_RESUME_GUARD = '续跑提醒：先核对工作区和任务进度，已经完成的部分不要重做；如果任务已验收，只汇报结果，不要重复执行。'
export const RECOVERING_SUB = '重启后正在核对续跑结果…'
export const RESENDING_SUB = '重启后自动补发续跑中…'
/** How long after boot the secretary waits for restart-button's recovery report before treating tasks as interrupted. */
export const RECOVERY_WAIT_MS = 120_000
/** Keep watching for a late report a little longer so an interrupted task can still be revived. */
export const RECOVERY_LATE_WATCH_MS = 600_000
/** Fill-in prompt sent when restart-button did not revive a worker and the secretary resends the continuation itself. */
export const AUTO_CONTINUE_TEXT = '服务重启过，上一轮被中断了。请先核对工作区和任务进度，从断点继续把这件事做完；已经完成的部分不要重做，已经验收的部分只汇报结果。完成后按固定四行简短汇报。'

/**
 * Whether a turn/end reason is a host infrastructure interruption (hot-reload
 * adapter disposal or a request cancelled by that disposal), not user intent
 * or an ordinary model failure.
 * @param reason - `turn/end` reason.
 * @returns true for provider ABORTED errors and disposed aborts.
 */
export function isInfrastructureTurnEnd(reason) {
  if (!reason || typeof reason !== 'object') return false
  return (reason.kind === 'error' && reason.error?.code === 'ABORTED')
    || (reason.kind === 'aborted' && reason.reason?.kind === 'disposed')
}

/** True while restart-button may still be preparing/writing its report for this boot. */
export function inRecoveryWindow(bootAt, now, waitMs = RECOVERY_WAIT_MS) {
  return Number.isFinite(bootAt) && bootAt > 0 && now - bootAt < waitMs
}

export function resumeCountOf(task) {
  const n = Number(task && task.resilience && task.resilience.resumeCount)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

export function restartResumeLabel(task) {
  const n = resumeCountOf(task)
  return n > 0 ? '重启后已自动续上，续跑第 ' + n + ' 次' : ''
}

export function resumeGuardText() {
  return RESTART_RESUME_GUARD
}

/** Append the anti-duplicate guard once; works for both brief and resume prompts. */
export function withResumeGuard(text) {
  const s = String(text || '')
  if (s.includes('已经完成的部分不要重做') && s.includes('已验收')) return s
  return s ? s + '\n' + RESTART_RESUME_GUARD : RESTART_RESUME_GUARD
}

/** Find one session's entry in a restart-button recovery report (new map or legacy arrays). */
export function recoveryEntryFor(report, sessionId) {
  if (!report || typeof report !== 'object' || !sessionId) return null
  const map = report.resumedSessions
  if (map && typeof map === 'object' && !Array.isArray(map)) {
    const entry = map[sessionId]
    if (entry && typeof entry === 'object') return entry
  }
  const pick = (list, status) => {
    if (!Array.isArray(list)) return null
    const hit = list.find(x => x && x.sessionId === sessionId)
    return hit ? { at: report.at || null, source: hit.source, stage: hit.stage, error: hit.error, reason: hit.reason, ...hit, status: hit.status || status } : null
  }
  return pick(report.resumed, 'resumed') || pick(report.failed, 'failed') || pick(report.skipped, 'skipped')
}

export function isResumedEntry(entry) {
  if (!entry || typeof entry !== 'object') return false
  if (entry.status === 'failed' || entry.status === 'skipped') return false
  if (entry.resumed === true || entry.status === 'resumed') return true
  return entry.noticeQueued === true || entry.goalRearmed === true || Number(entry.queuedRestored) > 0
}

/** A recovery report is fresh for this process when it was written after the process booted. */
export function isFreshRecoveryReport(report, bootAt, toleranceMs = 5000) {
  if (!report || typeof report !== 'object') return false
  const at = Date.parse(String(report.at || ''))
  if (!Number.isFinite(at)) return false
  if (!Number.isFinite(bootAt)) return true
  return at >= bootAt - toleranceMs
}

function interruptTask(task, error) {
  task.flag = 'wait'; task.flagText = '中断了'; task.workerState = 'idle'; task.currentActivity = ''
  task.sub = 'Worker 这一轮被中断了（服务重启过）'
  task.error = error || '这一轮执行时服务重启了，Worker 被中断，最后的状态未知。可以点「重新执行」让它重做。'
  task.detail = task.detail || '这一轮执行被服务重启中断了，结果未知。'
}

function markRecovering(task) {
  task.state = 'doing'; task.flag = 'run'; task.flagText = '运行中'; task.workerState = 'recovering'; task.currentActivity = ''
  task.sub = RECOVERING_SUB
}

function reviveTask(task, label) {
  task.state = 'doing'; task.flag = 'run'; task.flagText = '运行中'
  task.workerState = 'running'; task.currentActivity = ''; task.error = ''
  task.sub = label
}

/** Whether a report entry already revived this task before (keeps late reports idempotent). */
function revivedByKey(task, reportAt) {
  const key = 'restart-resume:' + (reportAt || '') + ':'
  return Array.isArray(task.events) && task.events.some(e => e && e.afterRestart === true && typeof e.key === 'string' && e.key.startsWith(key))
}

/** Whether this boot already queued an automatic continuation prompt for the worker session. */
function autoContinueEvent(task, bootAt) {
  return (task.events || []).find(e => e && e.type === 'auto-continue' && e.bootAt === bootAt) || null
}

/**
 * Whether a task was already running before this host booted. Tasks created or
 * first dispatched after boot belong to the new process and must never be
 * reconciled as restart victims. When bootAt is unknown, keep the old behavior.
 */
export function wasRunningBeforeBoot(task, bootAt) {
  if (!(Number.isFinite(bootAt) && bootAt > 0)) return true
  const created = Number(task && task.createdAt)
  if (Number.isFinite(created) && created >= bootAt) return false
  const dispatched = (Array.isArray(task && task.events) ? task.events : [])
    .filter(e => e && e.type === 'dispatched' && Number.isFinite(Number(e.at)))
  if (dispatched.some(e => Number(e.at) >= bootAt)) return false
  if (task && task.sessionId) return true
  return dispatched.some(e => Number(e.at) < bootAt)
}

/**
 * Reconcile tasks that were running before a restart against restart-button's
 * recovery report. Returns the tasks whose listeners must be re-attached and
 * tasks that need their continuation prompt resent by the host.
 */
export function reconcileAfterRestart(state, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const bootAt = Number.isFinite(options.bootAt) ? options.bootAt : 0
  const maxAutoResumes = Number.isFinite(options.maxAutoResumes) ? Math.max(0, Math.floor(options.maxAutoResumes)) : DEFAULT_MAX_AUTO_RESUMES
  const report = options.report || null
  const fresh = options.reportFresh === true
  const waitMs = Number.isFinite(options.waitMs) ? options.waitMs : RECOVERY_WAIT_MS
  const autoContinue = options.autoContinue === true
  const deferring = !fresh && options.final !== true && inRecoveryWindow(bootAt, now, waitMs)
  const agentRunning = typeof options.agentRunning === 'function' ? options.agentRunning : () => false
  const outcome = { resumed: [], running: [], pending: [], interrupted: [], resend: [], attach: [], changed: false }
  for (const task of (state && state.tasks) || []) {
    if (!task || task.state !== 'doing') continue
    // 等待秘书复核/合并复核的任务不算在跑 Worker：由 review 通知与释放逻辑接手，不按中断处理、不续跑。
    if (['pending', 'notified', 'running', 'batched'].includes(String(task.review?.state || ''))) continue
    const wasRunning = task.flag === 'run'
    // A turn/end during shutdown marks the task 中断了 before this process dies; a
    // restart-button resume in the new process revives it instead of leaving it stuck.
    const wasInterrupted = task.flag === 'wait' && task.flagText === '中断了'
    const wasRecovering = task.workerState === 'recovering'
    if (!wasRunning && !wasInterrupted && !wasRecovering) continue
    // Older builds reconciled tasks created after a boot and marked them 中断了
    // before their Worker had a session. Such a task was created at/after the
    // boot that wrote bootReconciledAt, so that boot cannot have interrupted it:
    // revive it in place once, without resending anything or touching resilience.
    const markedAt = Number(task.resilience?.bootReconciledAt)
    const created = Number(task.createdAt)
    if (wasInterrupted && Number.isFinite(markedAt) && markedAt > 0 && Number.isFinite(created) && created >= markedAt) {
      const keepingSub = task.sub && task.sub !== 'Worker 这一轮被中断了（服务重启过）'
      reviveTask(task, keepingSub ? task.sub : '运行中')
      outcome.running.push({ taskId: task.id, sessionId: task.sessionId || '' })
      if (task.sessionId) outcome.attach.push({ taskId: task.id, sessionId: task.sessionId, via: 'already-running', resumeCount: resumeCountOf(task) })
      outcome.changed = true
      continue
    }
    if (!wasRunningBeforeBoot(task, bootAt)) continue
    const reconciledAtBoot = !!(bootAt && task.resilience && task.resilience.bootReconciledAt === bootAt)
    const sessionId = task.sessionId
    const liveRunning = !!sessionId && agentRunning(sessionId) === true
    const entry = fresh && sessionId ? recoveryEntryFor(report, sessionId) : null
    const resumedByRestart = fresh && isResumedEntry(entry)
    const reportAt = entry ? (entry.at || report?.at || null) : null
    const queuedAuto = autoContinueEvent(task, bootAt)
    // A late report revives a task even if an earlier pass already marked it
    // interrupted for this boot; the event key keeps the revival idempotent.
    if (resumedByRestart) {
      if (revivedByKey(task, reportAt)) {
        if (reconciledAtBoot || liveRunning) continue
        task.resilience = { ...(task.resilience || {}), bootReconciledAt: bootAt || now }
        reviveTask(task, restartResumeLabel(task))
        outcome.running.push({ taskId: task.id, sessionId })
        outcome.attach.push({ taskId: task.id, sessionId, via: 'already-running', resumeCount: resumeCountOf(task) })
        outcome.changed = true
        continue
      }
      if (queuedAuto) {
        task.resilience = { ...(task.resilience || {}), bootReconciledAt: bootAt || now }
        reviveTask(task, restartResumeLabel(task))
        outcome.running.push({ taskId: task.id, sessionId })
        outcome.attach.push({ taskId: task.id, sessionId, via: 'already-running', resumeCount: resumeCountOf(task) })
        outcome.changed = true
        continue
      }
      const previous = resumeCountOf(task)
      if (previous >= maxAutoResumes) {
        interruptTask(task, '这个任务重启后已经自动续上 ' + previous + ' 次，达到自动续跑上限（' + maxAutoResumes + ' 次），不再自动续跑。请核对 Worker 会话结果，必要时点「重新执行」。')
        task.resilience = { ...(task.resilience || {}), maxAutoResumes, lastLimitAt: now, bootReconciledAt: bootAt || now }
        addTaskEvent(state, task.id, 'failed', { at: now, kind: 'resume-limit', why: '重启续跑次数超限', key: 'restart-resume-limit:' + (reportAt || now) })
        outcome.interrupted.push({ taskId: task.id, sessionId, reason: 'resume-limit' })
        outcome.changed = true
        continue
      }
      const count = previous + 1
      task.resilience = {
        ...(task.resilience || {}),
        resumeCount: count,
        lastResumedAt: now,
        lastRecoveryAt: reportAt,
        lastTrigger: report?.trigger || '',
        lastSource: entry.source || '',
        maxAutoResumes,
        bootReconciledAt: bootAt || now,
      }
      reviveTask(task, restartResumeLabel(task))
      addTaskEvent(state, task.id, 'resumed', { at: now, afterRestart: true, resumeCount: count, reportAt, key: 'restart-resume:' + (reportAt || now) + ':' + count })
      outcome.resumed.push({ taskId: task.id, sessionId, resumeCount: count })
      outcome.attach.push({ taskId: task.id, sessionId, via: 'restart-resume', resumeCount: count })
      outcome.changed = true
      continue
    }
    if (reconciledAtBoot) continue
    if (wasInterrupted && !autoContinue) {
      // A shutdown-interrupted task is either revived once the report arrives or left as-is.
      outcome.interrupted.push({ taskId: task.id, sessionId: sessionId || '', reason: 'interrupted-before-restart' })
      continue
    }
    if (!liveRunning) {
      if (deferring && sessionId) {
        if (!wasRecovering || task.workerState !== 'recovering' || task.flag !== 'run') {
          markRecovering(task)
          task.resilience = { ...(task.resilience || {}), recoveringSince: now }
          outcome.changed = true
        }
        outcome.pending.push({ taskId: task.id, sessionId })
        continue
      }
      const previous = resumeCountOf(task)
      if (autoContinue && sessionId && previous < maxAutoResumes) {
        const count = previous + 1
        task.resilience = {
          ...(task.resilience || {}),
          resumeCount: count,
          lastResumedAt: now,
          lastTrigger: 'auto-continue',
          maxAutoResumes,
          bootReconciledAt: bootAt || now,
        }
        markRecovering(task)
        task.sub = RESENDING_SUB
        addTaskEvent(state, task.id, 'auto-continue', { at: now, bootAt, afterRestart: true, resumeCount: count, key: 'restart-auto-continue:' + (bootAt || now) + ':' + (sessionId || task.id) + ':' + count })
        outcome.resend.push({ taskId: task.id, sessionId, count, prompt: withResumeGuard(AUTO_CONTINUE_TEXT), reason: fresh ? (entry ? (entry.status || 'not-resumed') : 'not-in-report') : 'no-recovery-report' })
        outcome.changed = true
        continue
      }
      if (autoContinue && sessionId && previous >= maxAutoResumes) {
        interruptTask(task, '这个任务重启后已经自动续上 ' + previous + ' 次，达到自动续跑上限（' + maxAutoResumes + ' 次），不再自动续跑。请核对 Worker 会话结果，必要时点「重新执行」。')
        task.resilience = { ...(task.resilience || {}), maxAutoResumes, lastLimitAt: now, bootReconciledAt: bootAt || now }
        addTaskEvent(state, task.id, 'failed', { at: now, kind: 'resume-limit', why: '重启续跑次数超限', key: 'restart-auto-continue-limit:' + (bootAt || now) + ':' + (sessionId || task.id) })
        outcome.interrupted.push({ taskId: task.id, sessionId: sessionId || '', reason: 'resume-limit' })
        outcome.changed = true
        continue
      }
      interruptTask(task)
      task.resilience = { ...(task.resilience || {}), bootReconciledAt: bootAt || now }
      outcome.interrupted.push({ taskId: task.id, sessionId: sessionId || '', reason: fresh ? (entry ? (entry.status || 'not-resumed') : 'not-in-report') : 'no-recovery-report' })
      outcome.changed = true
      continue
    }
    task.resilience = { ...(task.resilience || {}), bootReconciledAt: bootAt || now }
    task.state = 'doing'; task.flag = 'run'; task.flagText = '运行中'
    task.workerState = 'running'
    if (task.sub === RECOVERING_SUB || task.sub === RESENDING_SUB || wasInterrupted) task.sub = '重启后 Worker 仍在运行'
    task.error = ''
    outcome.running.push({ taskId: task.id, sessionId })
    outcome.attach.push({ taskId: task.id, sessionId, via: 'already-running', resumeCount: resumeCountOf(task) })
    outcome.changed = true
    continue
  }
  return outcome
}
