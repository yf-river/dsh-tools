/** 上游同步台账的文件存储：原子写、旧数据兜底、随包发布的默认注册表。 */
import { readFile, mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { packagePath } from '../../infra/paths.ts'
import { PluginStateSchema, RegistrySchema, UpstreamStateSchema,
  type PluginState, type Registry, type UpstreamState } from './model.ts'

const mode = { mode: 0o600 } as const

/** 台账文件读写；写入串行化，读取对缺失字段兜底。 */
export class UpstreamStore {
  /** 串行化所有写操作，避免扫描与标记同时改写台账。 */
  private chain: Promise<void> = Promise.resolve()
  constructor(readonly directory: string) {}

  private path(name: string): string { return join(this.directory, name) }
  mirrorDir(id: string): string { return join(this.directory, 'mirrors', `${id}.git`) }

  /** 同一时刻只跑一个写事务；失败不会打断后续事务。 */
  async exclusive<T>(work: () => Promise<T>): Promise<T> {
    const previous = this.chain
    let release!: () => void
    this.chain = new Promise<void>(resolve => { release = resolve })
    await previous
    try { return await work() } finally { release() }
  }

  private async atomic(name: string, value: unknown): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const target = this.path(name), temporary = `${target}.${process.pid}.tmp`
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, mode)
    await rename(temporary, target)
  }

  private async load<T>(name: string, parse: (raw: unknown) => T, fallback: () => T): Promise<T> {
    try { return parse(JSON.parse(await readFile(this.path(name), 'utf8')) as unknown) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback()
      throw error
    }
  }

  /** 读取台账；JSON 损坏时抛错而不是静默清空，避免把游标丢掉。 */
  async state(): Promise<UpstreamState> {
    const parsed = await this.load('state.json', raw => UpstreamStateSchema.parse(raw), () => UpstreamStateSchema.parse({}))
    return { ...parsed, plugins: parsed.plugins ?? {}, runs: parsed.runs ?? [], items: parsed.items ?? [] }
  }
  async saveState(state: UpstreamState): Promise<void> { await this.atomic('state.json', state) }

  /** 首次打开时用随包发布的注册表初始化；之后用户编辑写回同一文件。 */
  async registry(): Promise<Registry> {
    const seed = (): Registry => RegistrySchema.parse(JSON.parse(readFileSync(packagePath('assets', 'upstream-seed.json'), 'utf8')) as unknown)
    return this.load('registry.json', raw => RegistrySchema.parse(raw), seed)
  }
  async saveRegistry(registry: Registry): Promise<void> { await this.atomic('registry.json', registry) }

  /** 缺省的插件状态；旧台账没有该插件时按未配置处理。 */
  static pluginState(state: UpstreamState, id: string): PluginState {
    return state.plugins[id] ?? PluginStateSchema.parse({})
  }
}
