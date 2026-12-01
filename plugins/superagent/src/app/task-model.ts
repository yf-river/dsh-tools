/** 看板任务及其持久附件；执行状态由 `stage.ts` 从事实推导，不存储。 */
import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { TASK_BUCKETS, TASK_LABELS, type TaskBucket, type TaskLabel } from './stage.ts'
export { TASK_BUCKETS, TASK_LABELS }
export type { TaskBucket, TaskLabel }

export type TaskStrategy = 'auto' | 'shared' | 'worktree'
export type TaskAsset = { id: string; kind: 'image'; ref: ImageAttachmentRef } | { id: string; kind: 'file'; ref: FileAttachmentRef }
export interface TaskEvent { id: string; kind: string; text: string; assets: string[]; at: string }
/**
 * 任务的全部持久字段，不含任何阶段名。
 *
 * 曾经有一个 `phase: 'draft' | 'submitted' | 'done' | 'cancelled'` 字段，它与从工单推导出的
 * `stage` 并存，导致两套状态互相打架。现在“是否开始过”由 `run` 与 `events` 表达，
 * “用户是否终结”由 `confirmed` / `cancelled` / `reopened` 事件表达，看板位置完全由
 * `deriveTask()` 计算。
 */
export interface TaskRecord {
  id: string; revision: number; title: string; description: string; directory: string; strategy: TaskStrategy
  assets: string[]; sourceSession?: string
  sessionId?: string; preparation?: TaskPreparation
  tickets: string[]; activeTicket?: string | null; run: number; routingError?: string; events: TaskEvent[]; createdAt: string; updatedAt: string
}
export interface TaskView extends Omit<TaskRecord, 'events'> {
  waitingForWorker: boolean
  /** 看板三段之一。 */
  bucket: TaskBucket
  /** 桶内短语，说明此刻在干什么。 */
  label: TaskLabel
  retryable: boolean; summary: string; question?: string; sessionId?: string
  /** worker 是否还有后台任务或子 agent 在跑；执行器未就绪时为 undefined。 */
  background?: boolean
  execution?: { directory: string; strategy: string; reason: string; branch?: string; baseCommit?: string }
}
/** 从已持久化工单和决定读取的路由记录，包括任务的历史执行轮次。 */
export interface TaskRoute {
  ticketId: string; decisionId: string; triggerId: string; at: string
  requestedStrategy: TaskStrategy; selectedStrategy: 'shared' | 'worktree'; reason: string; directory: string
}
export interface TaskDetail extends TaskView { events: TaskEvent[]; nextOffset?: number; attachments: TaskAsset[]; routes: TaskRoute[]; routerSessionId?: string }
export interface TaskList { items: TaskView[]; counts: Record<TaskBucket, number>; nextOffset?: number }
export interface TaskCreate {
  requestId: string; title: string; description: string; directory: string; strategy?: TaskStrategy; assets?: string[]
}
export interface TaskCommand { requestId: string; revision: number; text?: string; assets?: string[] }

/** Router 确定的执行目录，在创建会话前持久化；开始执行复用它。 */
export interface TaskPreparation {
  state: 'routing' | 'preparing' | 'ready' | 'error'
  generation: number
  startRequested: boolean
  execution?: import('../core/model.ts').Execution
  error?: string
}
