/**
 * 研究的执行：调 dsh-gpt-research 的 `runResearch`，把进度写进元数据文件。
 *
 * 复用插件而不是在 superagent 里再写一遍流水线：那套移植代码已经逐行对齐过
 * 上游，并且做过真实环境验证；重写只会制造第二份需要维护的实现。
 *
 * 并发策略：同时只跑一个研究。理由不是技术限制，而是资源——一轮研究要打十几次
 * 模型调用，并发跑几个会让 CodeBuddy 通道的限流直接把每一轮都拖垮。
 */
import { randomUUID } from 'node:crypto'
import type { ResearchMeta, ResearchStore } from './model.ts'

/** `runResearch` 的返回信封。 */
interface ResearchResult {
  ok: boolean
  report: string
  code?: string
}

/** 研究依赖的宿主能力，由 superagent 的运行时注入。 */
export interface ResearchHost {
  /** 执行一次研究；签名与 dsh-gpt-research 的 `runResearch` 一致。 */
  run(input: { topic: string; breadth: number; depth: number }, seams: {
    signal: AbortSignal
    onProgress: (event: ResearchProgressEvent) => void
  }): Promise<ResearchResult>
  /** 生成本次任务的取消句柄。 */
}

/** 进度事件，形状对齐 dsh-gpt-research 的 `emit` 调用。 */
export interface ResearchProgressEvent {
  kind: 'phase' | 'queries' | 'sources'
  label?: string
  count?: number
  url?: string
}

/** 一个正在跑的任务，用于取消与查询。 */
interface ActiveRun {
  controller: AbortController
  meta: ResearchMeta
}

/** 研究任务管理器。 */
export class ResearchRunner {
  readonly #store: ResearchStore
  readonly #host: ResearchHost
  readonly #active = new Map<string, ActiveRun>()

  constructor(store: ResearchStore, host: ResearchHost) {
    this.#store = store
    this.#host = host
  }

  /** 当前是否有任务在跑。 */
  get busy(): boolean { return this.#active.size > 0 }

  /** @returns 底层存储，供路由直接读取列表与报告。 */
  store(): ResearchStore { return this.#store }

  /**
   * 创建一个任务并开始执行。
   *
   * 立即返回元数据（状态 running），执行在后台继续；调用方不需要等。
   * @param topic - 研究主题。
   * @returns 新建任务的元数据。
   * @throws 已有任务在跑时抛出，避免并发把通道打满。
   */
  async start(topic: string): Promise<ResearchMeta> {
    if (this.#active.size > 0) throw new Error('已有研究正在进行，请等它结束再发起。')
    const id = `research-${randomUUID().slice(0, 8)}`
    const meta: ResearchMeta = {
      id,
      topic,
      status: 'running',
      phase: 'planning',
      detail: '正在规划子问题…',
      createdAt: new Date().toISOString(),
      finishedAt: '',
      searches: 0,
      sources: 0,
      reportChars: 0,
      error: '',
    }
    await this.#store.writeMeta(meta)

    const controller = new AbortController()
    const run: ActiveRun = { controller, meta }
    this.#active.set(id, run)
    // 故意不 await：调用方要的是「已启动」，不是「已跑完」。
    void this.#execute(run)
    return meta
  }

  /**
   * 取消一个进行中的任务。
   * @param id - 任务 id。
   * @returns 是否确实取消了（不存在的任务返回 false）。
   */
  cancel(id: string): boolean {
    const run = this.#active.get(id)
    if (run === undefined) return false
    run.controller.abort('cancelled')
    return true
  }

  /** 实际执行，进度边跑边落盘。 */
  async #execute(run: ActiveRun): Promise<void> {
    const { controller, meta } = run
    let lastWrite = 0
    /** 进度写盘节流：每 800ms 最多一次。检索阶段事件很密，逐条写会把磁盘打满。 */
    const flush = async (patch: Partial<ResearchMeta>, force = false): Promise<void> => {
      const now = Date.now()
      if (!force && now - lastWrite < 800) {
        Object.assign(meta, patch)
        return
      }
      lastWrite = now
      Object.assign(meta, patch)
      await this.#store.writeMeta(meta).catch(() => {})
    }

    try {
      const result = await this.#host.run(
        { topic: meta.topic, breadth: 2, depth: 1 },
        {
          signal: controller.signal,
          onProgress: (event) => {
            // The classic engine emits `phase` / `queries` / `sources`; the deep
            // engine additionally emits `supervisor` and `researcher`, one per
            // loop turn. Both are folded into the same four phases so the list
            // shows meaningful state regardless of engine.
            if (event.kind === 'phase') {
              void flush({ phase: phaseOf(event.label), detail: event.label ?? '' })
            } else if (event.kind === 'queries') {
              void flush({ searches: meta.searches + 1, phase: 'searching', detail: `检索：${event.count ?? 0} 条来源` })
            } else if (event.kind === 'sources') {
              void flush({ sources: meta.sources + 1, phase: 'fetching', detail: `已读 ${event.url ?? ''}` })
            } else if (event.kind === 'supervisor') {
              void flush({ phase: 'planning', detail: event.label ?? '' })
            } else if (event.kind === 'researcher') {
              // One researcher turn is one search round: the deep engine's
              // researcher calls the search tool, so counting turns tracks work
              // the same way the classic engine's `queries` event does.
              void flush({ searches: meta.searches + 1, phase: 'searching', detail: event.label ?? '' })
            }
          },
        },
      )

      if (result.ok) {
        await this.#store.writeReport(meta.id, result.report)
        await flush({
          status: 'completed',
          phase: 'done',
          detail: '已完成',
          reportChars: result.report.length,
          finishedAt: new Date().toISOString(),
        }, true)
      } else {
        await flush({
          status: 'failed',
          phase: 'done',
          detail: '未完成',
          error: result.report.slice(0, 500),
          finishedAt: new Date().toISOString(),
        }, true)
      }
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error)
      // 路由缺失是最常见的失败；给出可执行的下一步，而不是把适配器的报错原文
      // 直接甩给用户（那通常是一串 provider 名字）。
      const message = /no model route|LLM call failed/.test(raw)
        ? `模型通道不可用（${raw}）。请在「设置 → 深度研究」确认 provider 与 model。`
        : raw
      const aborted = controller.signal.aborted
      await flush({
        status: 'failed',
        phase: 'done',
        detail: aborted ? '已取消' : '出错',
        error: message.slice(0, 500),
        finishedAt: new Date().toISOString(),
      }, true).catch(() => {})
    } finally {
      this.#active.delete(meta.id)
    }
  }
}

/** 把阶段的自然语言说明映射回枚举。没有匹配就留在 writing（最接近的状态）。 */
function phaseOf(label: string | undefined): ResearchMeta['phase'] {
  const text = String(label ?? '')
  if (text.includes('规划')) return 'planning'
  if (text.includes('检索')) return 'searching'
  if (text.includes('取证') || text.includes('读')) return 'fetching'
  if (text.includes('报告') || text.includes('成稿')) return 'writing'
  return 'writing'
}
