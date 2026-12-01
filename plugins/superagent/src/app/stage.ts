/**
 * 任务的看板位置由持久事实推导，不存储。
 *
 * 设计参照 Agent Orchestrator 的 `DeriveKanbanPresentation`：先定桶（active/todo/archived），
 * 再在桶内定 label。优先级严格按序匹配，第一条命中即返回，所以“已完成”的标签不会出现在还在跑的
 * 任务上。`TaskRecord` 不保存阶段名；旧版本存的 `phase` 已由迁移删除，全部信息来自 `run`、
 * `events`、`preparation`、`tickets` 与工单事实。
 */

/** 看板的三段：正在推进、存着没动、已归档。 */
export const TASK_BUCKETS = ['active', 'todo', 'archived'] as const
export type TaskBucket = typeof TASK_BUCKETS[number]

/** 桶内的细粒度短语，说明“此刻在干什么”。 */
export const TASK_LABELS = ['queued', 'running', 'background', 'needs-you', 'done', 'preparing', 'prepare-failed', 'idle', 'cancelled'] as const
export type TaskLabel = typeof TASK_LABELS[number]

/** 推导所需的全部输入：任务自身的事实，加上它当前绑定工单的事实。 */
export interface TaskDeriveInput {
  /** 已提交执行的次数；0 表示从未开始。 */
  run: number
  /** 任务事件，按写入顺序；只读 `kind`。 */
  events: readonly { kind: string }[]
  /** 目录与会话准备的进度，缺失表示还没开始准备。 */
  preparation?: { state: 'routing' | 'preparing' | 'ready' | 'error'; error?: string }
  /** Router 失败信息，用于区分“在判断”与“判断失败”。 */
  routingError?: string
  /** 当前绑定的工单；undefined 表示还没分派。只读推导需要的字段。 */
  ticket?: {
    ended?: { outcome: string }
    attention?: { question: string }
    delivery?: { error: string }
    assignments: readonly { state: string; report?: { state: string; summary: string } }[]
    undelivered: readonly string[]
  }
  /** worker 是否还有后台任务或子 agent 在跑，由执行器的槽位快照提供。 */
  background?: boolean
}

export interface TaskDerivation {
  bucket: TaskBucket
  label: TaskLabel
  /** 需要人处理时给出的原因摘要，其余情况为空串。 */
  detail: string
}

/** 用户确认过、且之后没有重新打开。 */
function confirmed(input: TaskDeriveInput): boolean {
  const events = input.events
  const at = events.findLastIndex(event => event.kind === 'confirmed')
  if (at < 0) return false
  return !events.slice(at + 1).some(event => event.kind === 'reopened')
}

/** 用户取消过、且之后没有重新打开。 */
function cancelled(input: TaskDeriveInput): boolean {
  const events = input.events
  const at = events.findLastIndex(event => event.kind === 'cancelled')
  if (at < 0) return false
  return !events.slice(at + 1).some(event => event.kind === 'reopened')
}

/**
 * 重新打开后是否还没开始执行。`run` 只增不减，所以一个重新打开的任务仍然记得历史执行次数；
 * 判断它是否“空着”要看最后一次 `reopened` 之后有没有新的 `started`。
 */
function reopenedAndIdle(input: TaskDeriveInput): boolean {
  const events = input.events
  const at = events.findLastIndex(event => event.kind === 'reopened')
  if (at < 0) return false
  return !events.slice(at + 1).some(event => event.kind === 'started')
}

/** 最新一次派工；工单按时间追加，取最后一个。 */
function lastAssignment(ticket: { assignments: readonly { state: string; report?: { state: string; summary: string } }[] }) {
  return ticket.assignments.at(-1)
}

/**
 * 当前这次派工的报告。
 *
 * 取最新一次派工的，而不是「最近一份报告」：重试会新起一次派工，此时上一次的 failed 报告
 * 已经不能代表现状，否则一个正在重跑的任务会一直显示「需要你」。
 */
function currentReport(ticket: { assignments: readonly { state: string; report?: { state: string; summary: string } }[] }) {
  return ticket.assignments.at(-1)?.report
}

/**
 * 推导一个任务的看板位置与短语。
 *
 * 优先级：用户终结（确认/取消）→ 未开始 → 准备中 → 工单要人 → 已完成待人收 → 运行/排队。
 * worker 要人这件事压过一切运行态，因为没有任何自动流程能替人回答。
 */
export function deriveTask(input: TaskDeriveInput): TaskDerivation {
  if (confirmed(input)) return { bucket: 'archived', label: 'done', detail: '' }
  if (cancelled(input)) return { bucket: 'archived', label: 'cancelled', detail: '' }

  // 未提交执行：要么从没开始，要么被重新打开过。
  if (input.run === 0 || reopenedAndIdle(input)) {
    const preparation = input.preparation
    if (preparation?.state === 'error') return { bucket: 'todo', label: 'prepare-failed', detail: preparation.error ?? '' }
    if (preparation?.state === 'routing' || preparation?.state === 'preparing') return { bucket: 'todo', label: 'preparing', detail: '' }
    return { bucket: 'todo', label: 'idle', detail: '' }
  }

  const ticket = input.ticket
  // 已提交但没有工单：Router 仍在判断，或判断失败。
  if (!ticket) {
    if (input.routingError) return { bucket: 'active', label: 'prepare-failed', detail: input.routingError }
    return { bucket: 'active', label: 'preparing', detail: '' }
  }

  // 工单侧要人的三种情况，优先于任何运行态。
  if (ticket.attention) return { bucket: 'active', label: 'needs-you', detail: ticket.attention.question }
  if (ticket.delivery) return { bucket: 'active', label: 'needs-you', detail: ticket.delivery.error }

  const report = currentReport(ticket)
  if (report?.state === 'blocked' || report?.state === 'failed') return { bucket: 'active', label: 'needs-you', detail: report.summary }
  // 跑完了但用户还没收下：留在 active，让它在“进行中”里显眼地等一句确认。
  if (report?.state === 'ready') return { bucket: 'active', label: 'done', detail: report.summary }
  if (report?.state === 'dropped' || ticket.ended) return { bucket: 'active', label: 'done', detail: '' }

  const assignment = lastAssignment(ticket)
  if (assignment?.state === 'running') return { bucket: 'active', label: input.background ? 'background' : 'running', detail: '' }
  return { bucket: 'active', label: 'queued', detail: '' }
}
