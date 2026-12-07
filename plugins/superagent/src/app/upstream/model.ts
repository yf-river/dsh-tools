/**
 * 上游同步的数据契约：声明式注册表、每实例台账、待吸收条目与同步批次。
 *
 * 一个本地插件可以对应多个上游（`dsh-lens` 装配 dsh-context 与 dsh-cost-meter，
 * `superagent` 复用 Multica 的 UI 组件），所以注册表与台账都按「插件 + 上游」两级记账。
 *
 * 观察阶段只读，不写插件目录；所有字段都有默认值。旧台账里的平铺游标
 * （`plugins[id].cursorSha`）与旧注册表的单值 `upstreamUrl` 在读取时折算成
 * 一条 id 为 `default` 的上游，不需要升版本号，也不覆盖现有内容。
 */
import { z } from 'zod'

/** 条目的人工裁决状态；「采纳」只是标记，不改代码、不建任务。 */
export const ITEM_STATUSES = ['open', 'adopted', 'ignored'] as const
export type ItemStatus = typeof ITEM_STATUSES[number]
/** 批次状态。 */
export const RUN_STATUSES = ['running', 'completed', 'failed', 'interrupted'] as const
export type RunStatus = typeof RUN_STATUSES[number]
/** 单个上游的同步状态。 */
export const UPSTREAM_STATUSES = ['unconfigured', 'current', 'pending', 'scanning', 'error'] as const
export type UpstreamStatus = typeof UPSTREAM_STATUSES[number]
/** 插件整体状态：它所有上游状态的聚合。 */
export type PluginStatus = UpstreamStatus

const sha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})?$/).describe('Full lowercase commit SHA, or empty when unset.')
const identifier = z.string().regex(/^[a-z0-9][a-z0-9._-]*$/)

/** 一个上游来源：仓库、分支、可选的 monorepo 子目录与 fork 起点。 */
export const UpstreamSourceSchema = z.object({
  /** 插件内唯一的上游 id；旧数据折算来的那一条固定是 `default`。 */
  id: identifier.default('default'),
  /** 人读的名称，例如「成本计量」；为空时按仓库名显示。 */
  label: z.string().max(200).default(''),
  /** https、ssh 或本地绝对路径；空串表示这一条还没配。 */
  url: z.string().max(1000).default(''),
  branch: z.string().min(1).max(200).default('main'),
  /** 上游是 monorepo 时，插件所在的子目录。 */
  subdir: z.string().max(500).default(''),
  /** fork 起点；空串表示尚未设置。 */
  baselineSha: sha.default(''),
  /** 这一条上游特有的保护路径，和插件级的合并使用。 */
  protectedPaths: z.array(z.string().min(1).max(300)).max(100).default([]),
})
export type UpstreamSource = z.output<typeof UpstreamSourceSchema>

/** 一条注册表记录：一个本地插件，以及它的零到多个上游。 */
export const RegistryEntrySchema = z.object({
  id: identifier,
  name: z.string().min(1).max(200),
  /** 相对仓库根目录的本地插件目录。 */
  localPath: z.string().min(1).max(500),
  upstreams: z.array(UpstreamSourceSchema).max(10).default([]),
  /** 相对插件目录、所有上游共用、需要人工保护的定制文件（支持 * 与 ** 通配）。 */
  protectedPaths: z.array(z.string().min(1).max(300)).max(100).default([]),
  enabled: z.boolean().default(true),
  note: z.string().max(2000).default(''),
})
export type RegistryEntry = z.output<typeof RegistryEntrySchema>
export const RegistrySchema = z.object({
  version: z.number().int().default(2),
  plugins: z.array(RegistryEntrySchema).default([]),
})
export type Registry = z.output<typeof RegistrySchema>

/**
 * 把只有单值 `upstreamUrl` 的旧注册表记录折算成 `upstreams`。
 * @param raw - 一条未经 schema 校验的注册表记录。
 * @returns 新形状的记录；本来就有 `upstreams` 时原样返回。
 */
export function migrateEntry(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object') return raw
  const entry = raw as Record<string, unknown>
  if (Array.isArray(entry.upstreams)) return entry
  const url = typeof entry.upstreamUrl === 'string' ? entry.upstreamUrl : ''
  const branch = typeof entry.upstreamBranch === 'string' ? entry.upstreamBranch : 'main'
  const subdir = typeof entry.upstreamSubdir === 'string' ? entry.upstreamSubdir : ''
  const baselineSha = typeof entry.baselineSha === 'string' ? entry.baselineSha : ''
  const { upstreamUrl: _url, upstreamBranch: _branch, upstreamSubdir: _subdir, baselineSha: _sha, ...rest } = entry
  void _url; void _branch; void _subdir; void _sha
  return { ...rest, upstreams: [{ id: 'default', url, branch, subdir, baselineSha }] }
}

export const UpstreamItemSchema = z.object({
  id: z.string(),
  pluginId: z.string(),
  /** 这条条目来自插件的哪个上游。 */
  sourceId: z.string().default('default'),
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
  /** 吸收任务：创建它的任务 id、以及任务结束后回写的时间。 */
  taskId: z.string().default(''),
  resolvedAt: z.string().default(''),
})
export type UpstreamItem = z.output<typeof UpstreamItemSchema>

export const UpstreamRunSchema = z.object({
  id: z.string(),
  pluginId: z.string(),
  sourceId: z.string().default('default'),
  mode: z.enum(['bootstrap', 'incremental']).default('bootstrap'),
  trigger: z.enum(['manual', 'schedule']).default('manual'),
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

/** 单条上游的游标与最近一次状态。 */
export const SourceStateSchema = z.object({
  cursorSha: z.string().default(''),
  headSha: z.string().default(''),
  lastScanAt: z.string().default(''),
  status: z.enum(UPSTREAM_STATUSES).default('unconfigured'),
  error: z.string().default(''),
  activeRunId: z.string().default(''),
})
export type SourceState = z.output<typeof SourceStateSchema>

/** 一个插件的全部上游状态，按上游 id 索引。 */
export const PluginStateSchema = z.object({
  sources: z.record(z.string(), SourceStateSchema).default({}),
})
export type PluginState = z.output<typeof PluginStateSchema>

export const UpstreamStateSchema = z.object({
  version: z.number().int().default(2),
  plugins: z.record(z.string(), PluginStateSchema).default({}),
  runs: z.array(UpstreamRunSchema).default([]),
  items: z.array(UpstreamItemSchema).default([]),
})
export type UpstreamState = z.output<typeof UpstreamStateSchema>

/**
 * 把旧台账里平铺的 `plugins[id] = { cursorSha, status, ... }` 折算成
 * `plugins[id] = { sources: { default: {...} } }`。
 * @param raw - 一条未经 schema 校验的插件台账记录。
 * @returns 新形状的记录；本来就有 `sources` 时原样返回。
 */
export function migratePluginState(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object') return raw
  const record = raw as Record<string, unknown>
  if (record.sources !== null && typeof record.sources === 'object') return record
  return { sources: { default: record } }
}

/** 页面用的上游行：注册表里的来源 + 台账状态与统计。 */
export interface SourceView extends UpstreamSource {
  pluginId: string
  localDirectory: string
  cursorSha: string
  headSha: string
  lastScanAt: string
  status: UpstreamStatus
  error: string
  activeRunId: string
  pending: number
  adopted: number
  ignored: number
}
/** 页面顶部的插件行。 */
export interface PluginView {
  id: string
  name: string
  localPath: string
  localDirectory: string
  protectedPaths: string[]
  enabled: boolean
  note: string
  /** 聚合状态：任一上游 error 即 error，否则 scanning > pending > current > unconfigured。 */
  status: PluginStatus
  pending: number
  adopted: number
  ignored: number
  sources: SourceView[]
}
export interface UpstreamSnapshot {
  plugins: PluginView[]
  activeRunId: string
  lastRun: UpstreamRun | null
  repoRoot: string
  batchSize: number
  /** 定时扫描配置，界面上直接显示下一次触发时间。 */
  schedule: { enabled: boolean; intervalMinutes: number; nextAt: string }
}
export interface ItemsView {
  items: UpstreamItem[]
  total: number
  /** 服务端上限：超过它只能缩小筛选条件。 */
  limit: number
  /** 按目录首段聚合成组，供列表分组显示。 */
  groups: { key: string; count: number }[]
}
export interface RunsView { runs: UpstreamRun[]; total: number }

/** 面向用户的同步失败，带 HTTP 状态与稳定的错误代码。 */
export class UpstreamError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 = 400, readonly code = 'upstream_failed') { super(message) }
}

/** 插件聚合状态：优先级从高到低。 */
export function aggregateStatus(sources: readonly SourceView[]): PluginStatus {
  const order: UpstreamStatus[] = ['error', 'scanning', 'pending', 'current', 'unconfigured']
  for (const status of order) if (sources.some(source => source.status === status)) return status
  return 'unconfigured'
}
