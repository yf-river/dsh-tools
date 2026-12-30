/** Same-delivery FIFO queue helpers (pure, shared by host and tests). */

export const QUEUED_FLAG_TEXT = '排队中'
export const HELD_FLAG_TEXT = '等待前序处理'
export const QUEUED_SUB = '同一交付的前一个任务完成后自动开始'

/** A task waiting in the delivery queue: either still queued or held behind an abnormal predecessor. */
export function isQueueWaiting(task) {
  return !!(task && task.owner !== 'human' && task.state === 'doing' && task.flag === 'wait' && task.workerState === 'queued')
}

export function isQueuedDeliveryTask(task) {
  return isQueueWaiting(task) && (task.flagText === QUEUED_FLAG_TEXT || !task.flagText)
}

export function isHeldDeliveryTask(task) {
  return isQueueWaiting(task) && task.flagText === HELD_FLAG_TEXT
}

/** Whether this task currently owns a running Worker turn (review waiting is not running). */
export function isWorkerRunning(task) {
  if (!task || task.owner === 'human' || task.state !== 'doing') return false
  if (isQueueWaiting(task)) return false
  if (task.workerState === 'running' || task.workerState === 'recovering' || task.workerState === 'starting') return true
  if (task.workerState === 'idle' || task.workerState === 'queued') return false
  if (task.flag !== 'run') return false
  const reviewState = String(task.review?.state || '')
  if (['pending', 'notified', 'running', 'waiting', 'checking', 'accepted', 'advise', 'rework', 'skipped', 'delivered', 'batched', 'merge-failed', 'failed'].includes(reviewState)) return false
  if (reviewState === 'fixing') return true
  if (task.flagText === '秘书复核中' || task.flagText === '合并检查中') return false
  return true
}

/** A task whose Worker has delivered a result for this delivery (review may still be pending). */
export function isTaskFinishedForDelivery(task) {
  if (!task || task.owner === 'human') return true
  if (task.state === 'done') return true
  if (isQueueWaiting(task) || isWorkerRunning(task)) return false
  if (task.state === 'shelved') return false
  const reviewState = String(task.review?.state || '')
  if (['pending', 'notified', 'running', 'waiting', 'checking', 'accepted', 'advise', 'rework', 'skipped', 'merge-failed', 'failed', 'delivered', 'batched'].includes(reviewState)) return true
  if (task.flag === 'done') return true
  if (task.state === 'doing' && task.flag === 'run' && task.workerState === 'idle' && (task.report || task.finishedAt)) return true
  return false
}

/** Blocks the queue behind it until the user reruns/fixes it (shelving explicitly releases the queue). */
export function blocksDeliveryQueue(task) {
  if (!task || task.owner === 'human') return false
  if (isQueueWaiting(task)) return false
  if (task.state === 'shelved' || task.state === 'done') return false
  if (isTaskFinishedForDelivery(task)) return false
  return true
}

export function markDeliveryQueued(task, at = Date.now()) {
  if (!task) return task
  task.state = 'doing'
  task.flag = 'wait'
  task.flagText = QUEUED_FLAG_TEXT
  task.workerState = 'queued'
  task.sub = QUEUED_SUB
  task.currentActivity = ''
  task.queueHeld = false
  task.queueBlockedBy = ''
  task.queuedAt = Number(task.queuedAt) || at
  return task
}

export function markDeliveryHeld(task, blocker, at = Date.now()) {
  if (!task) return task
  const why = blocker ? String(blocker.flagText || '未正常完成') : '未正常完成'
  task.state = 'doing'
  task.flag = 'wait'
  task.flagText = HELD_FLAG_TEXT
  task.workerState = 'queued'
  task.sub = '同一交付的前一个任务还没正常完成（' + why + '），处理或搁置后会自动继续'
  task.currentActivity = ''
  task.queueHeld = true
  task.queueBlockedBy = blocker ? String(blocker.id || '') : ''
  task.queuedAt = Number(task.queuedAt) || at
  return task
}

/** Whether every non-human task in the delivery has delivered a result (shelved tasks are left out of the check). */
export function deliveryKeyOfLocal(task) {
  const raw = String(task && (task.deliveryId || task.deliveryKey || task.deliveryGroup || task.acceptGroup || task.groupId || task.batchId) || '').trim()
  return raw || ('task:' + String(task && task.id || ''))
}

export function deliveryAllDelivered(state, task) {
  if (!task) return true
  const key = deliveryKeyOfLocal(task)
  if (String(key).startsWith('task:')) return true
  const group = (state.tasks || []).filter(t => t && t.owner !== 'human' && deliveryKeyOfLocal(t) === key)
  return group.every(t => t.id === task.id || isTaskFinishedForDelivery(t) || t.state === 'shelved')
}

/** Delivery keys whose queue should be pumped after boot: queued tasks with no running/checking task ahead. */
export function pendingDeliveryQueues(state) {
  const keys = new Set()
  for (const t of (state.tasks || [])) {
    if (!isQueueWaiting(t)) continue
    const key = deliveryKeyOfLocal(t)
    if (String(key).startsWith('task:')) continue
    keys.add(key)
  }
  const out = []
  for (const key of keys) {
    const group = (state.tasks || []).filter(t => t && t.owner !== 'human' && deliveryKeyOfLocal(t) === key)
    if (group.some(t => isWorkerRunning(t))) continue
    if (group.some(t => String(t.review?.state || '') === 'checking')) continue
    out.push(key)
  }
  return out
}
