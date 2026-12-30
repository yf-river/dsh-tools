/** Coarse task-step progress: user-facing phases, not individual tool calls. */

export const MAX_STEPS = 8

export function normalizeSteps(input) {
  if (!Array.isArray(input)) return []
  const out = []
  for (const raw of input) {
    const text = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim().slice(0, 120)
    if (text && !out.includes(text)) out.push(text)
    if (out.length >= MAX_STEPS) break
  }
  return out
}

/** Reset the live pointer, keeping the planned steps for a rerun/retry. */
export function resetStepProgress(task) {
  if (!task || typeof task !== 'object') return task
  task.currentStep = 0
  task.stepNote = ''
  task.stepUpdatedAt = 0
  return task
}

export function finishStepProgress(task) {
  if (!task || typeof task !== 'object') return task
  if (Array.isArray(task.steps) && task.steps.length) {
    task.currentStep = task.steps.length
    task.stepUpdatedAt = Date.now()
  }
  return task
}

/** Apply a Worker's task_step report. currentStep is 1-based; 0 means not started yet. */
export function applyStepUpdate(task, input = {}, at = Date.now()) {
  if (!task || typeof task !== 'object') return null
  const steps = normalizeSteps(input.steps)
  if (steps.length) task.steps = steps
  const list = Array.isArray(task.steps) ? task.steps : []
  let current = Number(input.currentStep)
  if (!Number.isFinite(current)) current = Number(task.currentStep) || 0
  current = Math.floor(current)
  if (current < 0) current = 0
  if (current > list.length) current = list.length
  task.currentStep = list.length ? current : 0
  if (typeof input.note === 'string') task.stepNote = input.note.replace(/\s+/g, ' ').trim().slice(0, 160)
  task.stepUpdatedAt = at
  return task
}

/** One-line user-facing current action for the compact card and rail. */
export function actionLineOf(task) {
  if (!task) return ''
  const note = String(task.stepNote || '').trim()
  if (note) return note
  const steps = Array.isArray(task.steps) ? task.steps : []
  const cur = Number(task.currentStep) || 0
  if (task.state === 'doing' && task.flag === 'run' && cur >= 1 && cur <= steps.length) {
    const step = String(steps[cur - 1] || '').trim()
    if (step) return /^正在/.test(step) ? step : ('正在' + step)
  }
  const activity = String(task.currentActivity || '').trim()
  if (activity) return activity
  return String(task.sub || '').trim()
}

/** Derive renderable stage progress from steps/currentStep, with a safe fallback to old progress logs. */
export function stepProgressOf(task) {
  const doneTask = !!task && (task.state === 'done' || task.flag === 'done' || task.flagText === '已完成' || task.flagText === '待验收')
  const rawSteps = Array.isArray(task && task.steps) ? normalizeSteps(task.steps) : []
  if (rawSteps.length) {
    let current = Math.floor(Number(task.currentStep) || 0)
    if (doneTask) current = rawSteps.length
    else if (current < 1 && task && task.state === 'doing' && task.flag === 'run') current = 1
    current = Math.max(0, Math.min(current, rawSteps.length))
    const steps = rawSteps.map((text, i) => ({ text, state: doneTask || i < current - 1 ? 'done' : i === current - 1 ? 'doing' : 'todo' }))
    return { kind: 'steps', steps, total: rawSteps.length, current, done: doneTask }
  }
  const progress = Array.isArray(task && task.progress) ? task.progress.filter(p => p && String(p.text || '').trim()) : []
  if (progress.length) {
    const items = progress.slice(-4).map(p => String(p.text).replace(/\s+/g, ' ').trim().slice(0, 100))
    const current = items.length
    const steps = items.map((text, i) => ({ text, state: doneTask || i < current - 1 ? 'done' : 'doing' }))
    return { kind: 'progress', steps, total: items.length, current, done: doneTask }
  }
  const brief = String(task && (task.currentActivity || task.sub) || '').trim()
  if (brief && task && task.state === 'doing') {
    return { kind: 'progress', steps: [{ text: brief.slice(0, 100), state: doneTask ? 'done' : 'doing' }], total: 1, current: 1, done: doneTask }
  }
  return { kind: 'none', steps: [], total: 0, current: 0, done: doneTask }
}
