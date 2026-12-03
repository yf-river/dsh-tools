/**
 * 上游同步的数据契约：声明式注册表、每实例台账、待吸收条目与同步批次。
 *
 * 观察阶段只读，不写插件目录；所有字段都有默认值，旧台账缺少字段时按空值兜底，
 * 不升版本号、不覆盖现有内容。
 */
import { z } from 'zod'

/** 条目的人工裁决状态；「采纳」只是标记，不改代码、不建任务。 */
export const ITEM_STATUSES = ['open', 'adopted', 'ignored'] as const
export type ItemStatus = typeof ITEM_STATUSES[number]
/** 批次状态。 */
export const RUN_STATUSES = ['running', 'completed', 'failed', 'interrupted'] as const
export type RunStatus = typeof RUN_STATUSES[number]
/** 单个插件的同步状态。 */
export const PLUGIN_STATUSES = ['unconfigured', 'current', 'pending', 'scanning', 'error'] as const
export type PluginStatus = typeof PLUGIN_STATUSES[number]

const sha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})?$/).describe('Full lowercase commit SHA, or empty when unset.')

/** 一条注册表记录：一个本地插件对应一个上游仓库。 */
export const RegistryEntrySchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/),
  name: z.string().min(1).max(200),
  /** 相对仓库根目录的本地插件目录。 */
  localPath: z.string().min(1).max(500),
  /** https、ssh 或本地绝对路径；空串表示没有上游。 */
  upstreamUrl: z.string().max(1000).default(''),
  upstreamBranch: z.string().min(1).max(200).default('main'),
  /** 上游是 monorepo 时，插件所在的子目录。 */
  upstreamSubdir: z.string().max(500).default(''),
  /** fork 起点；空串表示尚未设置。 */
  baselineSha: sha.default(''),
  /** 相对插件目录、需要人工保护的定制文件（支持 * 与 ** 通配）。 */
  protectedPaths: z.array(z.string().min(1).max(300)).max(100).default([]),
  enabled: z.boolean().default(true),
  note: z.string().max(2000).default(''),
})
export type RegistryEntry = z.output<typeof RegistryEntrySchema>
export const RegistrySchema = z.object({
  version: z.number().int().default(1),
  plugins: z.array(RegistryEntrySchema).default([]),
})
export type Registry = z.output<typeof RegistrySchema>

export const UpstreamItemSchema = z.object({
  id: z.string(),
  pluginId: z.string(),
  title: z.string().default(''),
  summary: z.string().default(''),
  paths: z.array(z.string()).default([]),
  commitShas: z.array(z.string()).default([]),
  firstCommitAt: z.string().default(''),
  lastCommitAt: z.string().default(''),
  verdict: z.enum(['open', 'protected']).default('open'),
  presence: z.enum(['local', 'partial', 'absent']).default('absent'),
  confidence: z.enum(['high', 'medium', 'low']).default('low'),
  status: z.enum(ITEM_STATUSES).default('open'),
  /** 判定依据的代码，界面按语言显示。 */
  reason: z.enum(['clean', 'protected', 'absent']).default('clean'),
  createdAt: z.string().default(''),
  adoptedAt: z.string().default(''),
})
export type UpstreamItem = z.output<typeof UpstreamItemSchema>

export const UpstreamRunSchema = z.object({
  id: z.string(),
  pluginId: z.string(),
  mode: z.enum(['bootstrap', 'incremental']).default('bootstrap'),
  trigger: z.enum(['manual']).default('manual'),
  status: z.enum(RUN_STATUSES).default('completed'),
  baseSha: z.string().default(''),
  observedHeadSha: z.string().default(''),
  cursorSha: z.string().default(''),
  scannedCommits: z.number().int().nonnegative().default(0),
  itemCount: z.number().int().nonnegative().default(0),
  hasMore: z.boolean().default(false),
  error: z.string().default(''),
  startedAt: z.string().default(''),
  completedAt: z.string().default(''),
})
export type UpstreamRun = z.output<typeof UpstreamRunSchema>

/** 每个插件的游标与最近一次状态。 */
export const PluginStateSchema = z.object({
  cursorSha: z.string().default(''),
  headSha: z.string().default(''),
  lastScanAt: z.string().default(''),
  status: z.enum(PLUGIN_STATUSES).default('unconfigured'),
  error: z.string().default(''),
  activeRunId: z.string().default(''),
})
export type PluginState = z.output<typeof PluginStateSchema>

export const UpstreamStateSchema = z.object({
  version: z.number().int().default(1),
  plugins: z.record(z.string(), PluginStateSchema).default({}),
  runs: z.array(UpstreamRunSchema).default([]),
  items: z.array(UpstreamItemSchema).default([]),
})
export type UpstreamState = z.output<typeof UpstreamStateSchema>

/** 页面顶部的插件行：注册表字段 + 台账统计。 */
export interface PluginView extends RegistryEntry {
  localDirectory: string
  cursorSha: string
  headSha: string
  lastScanAt: string
  status: PluginStatus
  error: string
  activeRunId: string
  pending: number
  adopted: number
  ignored: number
}
export interface UpstreamSnapshot {
  plugins: PluginView[]
  activeRunId: string
  lastRun: UpstreamRun | null
  repoRoot: string
  batchSize: number
}
export interface ItemsView { items: UpstreamItem[]; total: number }
export interface RunsView { runs: UpstreamRun[]; total: number }

/** 面向用户的同步失败，带 HTTP 状态与稳定的错误代码。 */
export class UpstreamError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 = 400, readonly code = 'upstream_failed') { super(message) }
}
