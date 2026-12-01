/**
 * 深度研究任务的契约与文件存储。
 *
 * 每个任务落两个文件：`<id>.md`（报告正文）与 `<id>.json`（元数据与进度）。
 * 分开存的原因很实际：报告动辄两三万字符，塞进 JSON 后既不好直接 `cat`，
 * 也不好在编辑器里看 diff；而元数据又必须能单独快速读取来驱动列表。
 *
 * 网络字段用 snake_case（与 superagent 其余模块一致），包内对象用 camelCase，
 * `researchWire()` 负责转换。
 */
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

/** 任务状态：进行中、已完成、失败。 */
export const RESEARCH_STATUSES = ['running', 'completed', 'failed'] as const
export type ResearchStatus = typeof RESEARCH_STATUSES[number]

/** 研究阶段，直接对应 `runResearch` 抛出的进度事件。 */
export const RESEARCH_PHASES = ['planning', 'searching', 'fetching', 'writing', 'done'] as const
export type ResearchPhase = typeof RESEARCH_PHASES[number]

/** 落盘的元数据。进度字段每次事件都会重写这个文件。 */
export const ResearchMetaSchema = z.object({
  id: z.string(),
  topic: z.string(),
  status: z.enum(RESEARCH_STATUSES),
  phase: z.enum(RESEARCH_PHASES).default('planning'),
  /** 阶段的人话说明，直接显示在列表里。 */
  detail: z.string().default(''),
  created_at: z.string(),
  finished_at: z.string().default(''),
  /** 已发出的检索次数。 */
  searches: z.number().int().default(0),
  /** 已读到正文的来源数。 */
  sources: z.number().int().default(0),
  /** 报告字符数；完成前为 0。 */
  report_chars: z.number().int().default(0),
  /** 失败原因，仅 status=failed 时有值。 */
  error: z.string().default(''),
}).transform((m) => ({
  id: m.id,
  topic: m.topic,
  status: m.status,
  phase: m.phase,
  detail: m.detail,
  createdAt: m.created_at,
  finishedAt: m.finished_at,
  searches: m.searches,
  sources: m.sources,
  reportChars: m.report_chars,
  error: m.error,
}))
export type ResearchMeta = z.output<typeof ResearchMetaSchema>

/** 列表里的一行：元数据加上耗时。 */
export interface ResearchRow extends ResearchMeta {
  /** 毫秒；进行中的任务按当前时刻计算，为 0 表示刚创建。 */
  elapsedMs: number
}

/** 详情：元数据加报告正文。 */
export interface ResearchDetail extends ResearchRow {
  report: string
}

/**
 * 目录管理。
 *
 * 目录按需创建：用户可能从不打开这个 tab，启动时就建目录没有意义。
 */
export class ResearchStore {
  readonly #root: string
  constructor(root: string) { this.#root = root }

  /** @returns 数据目录。 */
  get root(): string { return this.#root }

  /** 确保目录存在。 */
  async ensure(): Promise<void> { await mkdir(this.#root, { recursive: true }) }

  /** 两个文件的路径。 */
  paths(id: string): { meta: string; report: string } {
    return { meta: join(this.#root, `${id}.json`), report: join(this.#root, `${id}.md`) }
  }

  /** 读一个任务的元数据；文件不存在或损坏时返回 undefined。 */
  async readMeta(id: string): Promise<ResearchMeta | undefined> {
    try {
      const raw = JSON.parse(await readFile(this.paths(id).meta, 'utf8')) as unknown
      const parsed = ResearchMetaSchema.safeParse(raw)
      return parsed.success ? parsed.data : undefined
    } catch {
      return undefined
    }
  }

  /** 读报告正文；没有报告时返回空串。 */
  async readReport(id: string): Promise<string> {
    try {
      return await readFile(this.paths(id).report, 'utf8')
    } catch {
      return ''
    }
  }

  /** 写元数据。整体重写，不做增量合并——字段少，重写比合并简单可靠。 */
  async writeMeta(meta: ResearchMeta): Promise<void> {
    await this.ensure()
    await writeFile(this.paths(meta.id).meta, JSON.stringify(wireMeta(meta), null, 2), 'utf8')
  }

  /** 写报告正文。 */
  async writeReport(id: string, report: string): Promise<void> {
    await this.ensure()
    await writeFile(this.paths(id).report, report, 'utf8')
  }

  /** 删一个任务的两个文件。 */
  async remove(id: string): Promise<void> {
    await rm(this.paths(id).meta, { force: true })
    await rm(this.paths(id).report, { force: true })
  }

  /**
   * 列出所有任务，最新在前。
   *
   * 单个损坏的 meta 文件会被跳过而不是让整个列表失败：用户不该因为一个
   * 写了一半的文件就看不到其余所有报告。
   */
  async list(): Promise<ResearchRow[]> {
    let names: string[]
    try {
      names = await readdir(this.#root)
    } catch {
      return []
    }
    const rows: ResearchRow[] = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const meta = await this.readMeta(name.slice(0, -5))
      if (meta !== undefined) rows.push({ ...meta, elapsedMs: elapsedOf(meta) })
    }
    return rows.sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }
}

/** 已运行时长（毫秒）。已结算的用 finishedAt，进行中的用当前时刻。 */
export function elapsedOf(meta: ResearchMeta, now = Date.now()): number {
  const start = Date.parse(meta.createdAt)
  if (Number.isNaN(start)) return 0
  const end = meta.finishedAt === '' ? now : Date.parse(meta.finishedAt)
  return Number.isNaN(end) ? 0 : Math.max(0, end - start)
}

/** 包内对象 → 落盘字段。 */
export function wireMeta(meta: ResearchMeta): Record<string, unknown> {
  return {
    id: meta.id,
    topic: meta.topic,
    status: meta.status,
    phase: meta.phase,
    detail: meta.detail,
    created_at: meta.createdAt,
    finished_at: meta.finishedAt,
    searches: meta.searches,
    sources: meta.sources,
    report_chars: meta.reportChars,
    error: meta.error,
  }
}
