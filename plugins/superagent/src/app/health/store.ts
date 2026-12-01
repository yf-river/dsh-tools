/**
 * 身体数据的持久化与命令处理。
 *
 * 与饮食同一个模式：一份 JSON 文档 + revision 乐观锁，存在 `health` 表里。
 * 每次写入都留一份修订快照，因此历史版本可以回看与还原。
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Store } from '../store.ts'
import {
  EMPTY_HEALTH, HealthStateSchema, categoryOf, type HealthObservation, type HealthProfile, type HealthState,
} from './model.ts'
import type { ParsedReport } from './report.ts'

/** 身体数据命令的可报告失败。 */
export class HealthError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

/** 单用户场景只有一份身体数据；保留 scope 列以便将来按工作区隔离。 */
const SCOPE = 'default'

/** 一条写入命令。 */
export type HealthCommand =
  | { action: 'profile_save'; profile: HealthProfile; revision?: number }
  | { action: 'observation_save'; observation: Partial<HealthObservation>; revision?: number }
  | { action: 'observation_remove'; id: string; revision?: number }
  | { action: 'restore'; /** 要还原到的版本号。 */ target: number; revision?: number }

/** 身体数据的读写入口：一份文档、revision 乐观锁、所有命令在一个事务里。 */
export class Health {
  constructor(private readonly store: Store) {}

  /** 读取整份状态；没有记录时返回空状态而不是 null。 */
  read(): { revision: number; state: HealthState } {
    const row = this.store.db.prepare('SELECT revision, value FROM health WHERE scope=?').get(SCOPE) as
      { revision: number; value: string } | undefined
    if (!row) return { revision: 0, state: HealthStateSchema.parse(EMPTY_HEALTH) }
    return { revision: row.revision, state: HealthStateSchema.parse(JSON.parse(row.value)) }
  }

  /**
   * 应用一条命令。
   *
   * 所有写入都在一个事务里：先校验 revision，再改文档，再写回新 revision 并追加一份修订快照。
   */
  apply(command: HealthCommand): { revision: number; state: HealthState } {
    return this.store.atomic(() => {
      const current = this.read()
      if (command.revision !== undefined && command.revision !== current.revision) {
        throw new HealthError('身体数据已更新，请刷新后重试', 409)
      }
      const state: HealthState = structuredClone(current.state)
      const reason = this.change(state, command)
      const revision = current.revision + 1
      state.revision = revision
      this.snapshot(state, revision, reason)
      this.store.db.prepare('INSERT INTO health(scope,revision,value) VALUES (?,?,?) ON CONFLICT(scope) DO UPDATE SET revision=excluded.revision, value=excluded.value')
        .run(SCOPE, revision, JSON.stringify(state))
      return { revision, state }
    })
  }

  /**
   * 导入一份解析过的体检报告。
   *
   * 一次写入完成三件事：报告记账（原件指纹、页数、全文、结论）、指标入库、
   * 当前集合切到这份报告。返回与 `apply()` 同形，前端不必区分来源。
   *
   * @param filename 原始文件名。
   * @param data PDF 字节，用来算指纹，便于识别重复上传。
   * @param parsed 解析结果。
   */
  importReport(filename: string, data: Uint8Array, parsed: ParsedReport):
    { revision: number; state: HealthState; /** 同一份文件之前已经导入过。 */ duplicate?: true; reportId?: string } {
    return this.store.atomic(() => {
      const current = this.read()
      const state: HealthState = structuredClone(current.state)
      const sha256 = createHash('sha256').update(data).digest('hex')
      // 同一份文件重复上传时直接返回现状：指纹一样说明内容没变，再导一次只会多出一份重复记录。
      // 带上已有报告的 id，前端据此提示「这份报告已经在下面了」。
      // 空指纹不参与比较：老数据没有指纹，不该被当成「和所有文件都一样」。
      const existing = sha256 ? current.state.reports.find(report => report.sha256 === sha256) : undefined
      if (existing) return { ...current, duplicate: true, reportId: existing.id }
      const reportId = randomUUID()
      const observedAt = parsed.examDate || new Date().toISOString().slice(0, 10)

      // 指标：这次报告的每一项都作为独立记录，多次体检各自留一条，趋势按名称聚合。
      const ids: string[] = []
      for (const item of parsed.observations) {
        const id = randomUUID()
        ids.push(id)
        state.observations.push({
          id, code: '', name: item.name, originalName: item.name,
          category: categoryOf(item.name), value: item.value, unit: item.unit,
          originalValue: item.value, originalUnit: item.unit,
          referenceRange: item.reference.slice(0, 40), abnormal: item.abnormal,
          observedAt, method: '', specimen: '', site: '',
          source: 'report', reportId, page: 0, evidence: '',
          status: 'current', uncertainty: '', supersedes: '', measurementGroupId: '',
        })
      }
      state.current = ids
      state.reports = [...state.reports, {
        id: reportId, filename, sha256, sizeBytes: data.length,
        pageCount: parsed.pages, createdAt: new Date().toISOString(),
        text: parsed.text, findings: parsed.findings,
      }]

      const revision = current.revision + 1
      state.revision = revision
      this.snapshot(state, revision, `导入体检报告 ${filename}`)
      this.store.db.prepare('INSERT INTO health(scope,revision,value) VALUES (?,?,?) ON CONFLICT(scope) DO UPDATE SET revision=excluded.revision, value=excluded.value')
        .run(SCOPE, revision, JSON.stringify(state))
      return { revision, state }
    })
  }

  /** 改一份文档；返回这次修改的原因，写进修订记录。 */
  private change(state: HealthState, command: HealthCommand): string {
    switch (command.action) {
      case 'profile_save':
        state.profile = command.profile
        return '更新档案'
      case 'observation_save': {
        const input = command.observation
        const id = input.id || randomUUID()
        const at = state.observations.findIndex(item => item.id === id)
        const next: HealthObservation = {
          id, code: input.code ?? '', name: input.name ?? '', originalName: input.originalName ?? '',
          category: input.category ?? '其他', value: input.value ?? '', unit: input.unit ?? '',
          originalValue: input.originalValue ?? '', originalUnit: input.originalUnit ?? '',
          referenceRange: input.referenceRange ?? '', abnormal: input.abnormal ?? '',
          observedAt: input.observedAt ?? '', method: input.method ?? '', specimen: input.specimen ?? '',
          site: input.site ?? '', source: input.source ?? 'manual', reportId: input.reportId ?? '',
          page: input.page ?? 0, evidence: input.evidence ?? '', status: input.status ?? 'current',
          uncertainty: input.uncertainty ?? '', supersedes: input.supersedes ?? '',
          measurementGroupId: input.measurementGroupId ?? '',
        }
        if (at >= 0) state.observations[at] = next
        else state.observations.push(next)
        // 新录入的指标默认就是「当前在用」的那条。
        if (!state.current.includes(id)) state.current.push(id)
        return at >= 0 ? `修改指标 ${next.name}` : `录入指标 ${next.name}`
      }
      case 'observation_remove': {
        const at = state.observations.findIndex(item => item.id === command.id)
        if (at < 0) throw new HealthError('指标不存在', 404)
        const [removed] = state.observations.splice(at, 1)
        state.current = state.current.filter(id => id !== command.id)
        return `删除指标 ${removed?.name ?? command.id}`
      }
      case 'restore': {
        const target = state.revisions.find(item => item.revision === command.target)
        if (!target) throw new HealthError('修订不存在', 404)
        // 还原是追加一条新修订，而不是回退版本号：历史只增不改。
        state.profile = target.state.profile
        state.observations = target.observations
        state.current = target.state.currentObservationIds.length > 0
          ? target.state.currentObservationIds
          : target.state.observationIds
        return `还原到第 ${target.revision} 版`
      }
      default: {
        const never: never = command
        throw new HealthError(`未知的身体数据操作：${JSON.stringify(never)}`)
      }
    }
  }

  /** 追加一份修订快照；只保留最近 50 版，避免文档无限增长。 */
  private snapshot(state: HealthState, revision: number, reason: string): void {
    state.revisions = [...state.revisions, {
      revision, reason, createdAt: new Date().toISOString(),
      observations: state.observations,
      state: { profile: state.profile, observationIds: state.observations.map(item => item.id), currentObservationIds: state.current },
    }].slice(-50)
  }
}
