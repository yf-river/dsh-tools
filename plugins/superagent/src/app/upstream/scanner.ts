/**
 * 上游同步的只读 git 观察：裸镜像、基线/游标推进、提交级待吸收条目。
 *
 * 所有 git 操作只读写 `stateDir/upstream/mirrors/` 下的裸镜像，绝不写插件目录。
 * fork 已被收进单仓子目录，所以这里用「上游提交 → 子目录路径 → 本地路径」的映射，
 * 而不是 git merge；命中定制文件的条目标为 protected，交给人工裁决。
 *
 * 一个插件可以有多个上游，每个上游一个镜像、一套游标，互不影响。
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { UpstreamError, type RegistryEntry, type UpstreamItem, type UpstreamSource } from './model.ts'

const exec = promisify(execFile)

/** 一条 git 命令的失败；`exitCode === 1` 表示 merge-base 判定为「不是祖先」。 */
export class GitError extends Error {
  constructor(readonly command: string, readonly detail: string, readonly exitCode?: number) { super(detail) }
}
export type GitRunner = (args: string[], cwd?: string) => Promise<string>

/** 构造带超时、脱敏错误与禁用交互提示的 git 执行器。 */
export function createGitRunner(timeoutMs: number): GitRunner {
  return async (args, cwd) => {
    try {
      const { stdout } = await exec('git', args, { cwd, timeout: timeoutMs, maxBuffer: 32 << 20,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
      return stdout
    } catch (error) {
      const failure = error as { code?: number | string; stderr?: string; killed?: boolean; signal?: string | null; message?: string }
      const raw = (failure.stderr ?? failure.message ?? '').trim().replace(/https?:\/\/[^\s@/]+@/g, 'https://***@')
      const detail = failure.killed && failure.signal === 'SIGTERM' ? `超时（${timeoutMs / 1000}s）`
        : raw.split('\n').slice(0, 3).join(' ').slice(0, 500) || `退出码 ${String(failure.code ?? '?')}`
      throw new GitError(args[0] ?? 'git', detail, typeof failure.code === 'number' ? failure.code : undefined)
    }
  }
}

const shaPattern = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/
const urlPattern = /^(?:https?:\/\/|ssh:\/\/|git:\/\/|git@|\/)/
const branchPattern = /^[A-Za-z0-9._/-]+$/
/**
 * 基线匹配的「近似最优」容差：覆盖率低于全局最高分这么多以内都算并列，
 * 在并列里取最新的提交。定制深的 fork 覆盖率曲线很平，差几个百分点往往就是几周的提交。
 */
const NEAR_BEST = 0.03

/** 校验插件级字段；本地路径不允许越出仓库根目录。 */
export function validateEntry(entry: RegistryEntry, repoRoot: string): string {
  if (isAbsolute(entry.localPath) || entry.localPath.split('/').includes('..'))
    throw new UpstreamError('本地插件目录必须是仓库内的相对路径', 400, 'invalid_local_path')
  const directory = localDirectory(entry, repoRoot)
  if (!existsSync(directory)) throw new UpstreamError(`本地插件目录不存在：${entry.localPath}`, 400, 'missing_local_path')
  return directory
}
/** 校验一条上游来源；`requireBaseline` 为真时必须有可用的基线。 */
export function validateSource(source: UpstreamSource, pluginId: string, requireBaseline = true): void {
  if (source.id === '' || !/^[a-z0-9][a-z0-9._-]*$/.test(source.id))
    throw new UpstreamError(`上游 id 不合法：${source.id || '(空)'}`, 400, 'invalid_source_id')
  if (source.url === '') throw new UpstreamError(`「${pluginId}/${source.id}」未配置上游仓库`, 400, 'no_upstream')
  if (!urlPattern.test(source.url)) throw new UpstreamError('上游地址必须是 https、ssh 或绝对路径', 400, 'invalid_url')
  if (source.url.startsWith('-') || source.branch.startsWith('-') || !branchPattern.test(source.branch))
    throw new UpstreamError('上游分支不合法', 400, 'invalid_branch')
  if (source.subdir.startsWith('-') || source.subdir.includes('..'))
    throw new UpstreamError('上游子目录不合法', 400, 'invalid_subdir')
  if (requireBaseline && !shaPattern.test(source.baselineSha))
    throw new UpstreamError('请先设置基线提交 SHA（可用「自动匹配基线」）', 400, 'no_baseline')
}
export function localDirectory(entry: RegistryEntry, repoRoot: string): string {
  return resolve(repoRoot, entry.localPath)
}

/** 简单通配：* 不跨目录，** 跨目录，? 匹配单字符。 */
export function matchesGlob(path: string, pattern: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*').replace(/\?/g, '[^/]')
  return new RegExp(`^${escaped}$`).test(path)
}
const protectedHit = (path: string, patterns: readonly string[]): boolean => patterns.some(pattern => matchesGlob(path, pattern))

/** 上游路径去掉子目录前缀，得到相对插件目录的路径。 */
function relativePath(path: string, subdir: string): string | undefined {
  if (subdir === '') return path
  if (path === subdir) return undefined
  if (!path.startsWith(`${subdir}/`)) return undefined
  return path.slice(subdir.length + 1)
}

export interface ScanContext { run: GitRunner; mirrorDir: string; repoRoot: string; batchSize: number }
export interface ScanResult {
  mode: 'bootstrap' | 'incremental'
  baseSha: string
  observedHeadSha: string
  cursorSha: string
  hasMore: boolean
  scannedCommits: number
  items: UpstreamItem[]
}

async function prepareMirror(run: GitRunner, mirrorDir: string, source: UpstreamSource): Promise<void> {
  await mkdir(mirrorDir, { recursive: true, mode: 0o700 })
  if (!existsSync(join(mirrorDir, 'HEAD'))) await run(['init', '--bare', mirrorDir])
  await run(['-C', mirrorDir, 'fetch', '--no-tags', source.url, `+refs/heads/${source.branch}:refs/upstream/head`])
}
async function headOf(run: GitRunner, mirrorDir: string): Promise<string> {
  return (await run(['-C', mirrorDir, 'rev-parse', 'refs/upstream/head'])).trim()
}
async function ancestor(run: GitRunner, mirrorDir: string, older: string, newer: string): Promise<boolean> {
  try { await run(['-C', mirrorDir, 'merge-base', '--is-ancestor', older, newer]); return true }
  catch (error) {
    // createGitRunner 包成 GitError；测试里的裸 execFile 直接带 code=1。两者都表示「不是祖先」。
    const exit = error instanceof GitError ? error.exitCode
      : error !== null && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 1 ? 1 : undefined
    if (exit === 1) return false
    throw error
  }
}

/**
 * 解析 `git log --name-status` 的输出：每个提交一行 `\u0000` 分隔的头部，随后是路径行。
 * 用 `\u0001` 分段、`\u0000` 分字段，避免提交标题里的制表符/换行破坏解析。
 */
export function parseLog(output: string, subdir: string): { sha: string; at: string; subject: string; paths: string[] }[] {
  return output.split('\u0001').flatMap(block => {
    const trimmed = block.replace(/^\n+/, '')
    if (trimmed === '') return []
    const [head, ...rest] = trimmed.split('\n')
    const [sha, at, ...subject] = (head ?? '').split('\u0000')
    if (!sha || !shaPattern.test(sha)) return []
    const paths = rest.flatMap(line => {
      const parts = line.split('\t')
      if (parts.length < 2) return []
      // 改名取新路径；只保留落在子目录内的。
      const path = parts.length >= 3 ? parts[2]! : parts[1]!
      const relative = relativePath(path, subdir)
      return relative === undefined ? [] : [relative]
    })
    return [{ sha, at: at ?? '', subject: subject.join('\u0000'), paths }]
  })
}

/** 从 `diff-tree --name-status` 取本次提交涉及的路径（改名取新路径）。 */
export function changedPaths(output: string, subdir: string): { path: string; relative: string | undefined; status: string }[] {
  return output.split('\n').filter(Boolean).flatMap(line => {
    const parts = line.split('\t')
    const status = parts[0] ?? ''
    const path = parts.length >= 3 ? parts[2]! : parts[1]
    if (!path) return []
    return [{ path, status, relative: relativePath(path, subdir) }]
  })
}

function localPresence(directory: string, paths: readonly string[]): UpstreamItem['presence'] {
  if (paths.length === 0) return 'absent'
  let found = 0
  for (const path of paths) {
    const target = resolve(directory, path)
    if (target !== directory && !target.startsWith(`${directory}${sep}`)) continue
    if (existsSync(target)) found += 1
  }
  return found === 0 ? 'absent' : found === paths.length ? 'local' : 'partial'
}

/**
 * 扫描一批新提交；不推进台账，由 service 统一落盘。
 *
 * 提交头与路径用**一次** `git log --name-status` 取回，而不是每条提交两次调用：
 * 50 条批次的子进程数从 101 降到 3（fetch、rev-list、log）。
 */
export async function scan(entry: RegistryEntry, source: UpstreamSource, cursorSha: string, context: ScanContext): Promise<ScanResult> {
  const { run, mirrorDir, repoRoot, batchSize } = context
  const directory = validateEntry(entry, repoRoot)
  validateSource(source, entry.id)
  await prepareMirror(run, mirrorDir, source)
  const headSha = await headOf(run, mirrorDir)
  if (!shaPattern.test(headSha)) throw new UpstreamError('上游未返回有效的 HEAD 提交', 400, 'invalid_head')
  if (!await ancestor(run, mirrorDir, source.baselineSha, headSha))
    throw new UpstreamError('基线不属于当前上游历史，请重新设置基线', 400, 'invalid_baseline')
  const incremental = cursorSha !== '' && cursorSha !== source.baselineSha
  if (incremental && !await ancestor(run, mirrorDir, cursorSha, headSha))
    throw new UpstreamError('上游历史发生改写，游标未推进；请核对后重置基线', 409, 'history_rewritten')
  const from = incremental ? cursorSha : source.baselineSha
  const pathFilter = source.subdir === '' ? [] : ['--', source.subdir]
  const listing = await run(['-C', mirrorDir, 'rev-list', '--reverse', '--topo-order', `${from}..${headSha}`, ...pathFilter])
  const all = listing.split('\n').map(line => line.trim()).filter(line => shaPattern.test(line))
  const hasMore = all.length > batchSize
  const batch = hasMore ? all.slice(0, batchSize) : all
  if (batch.length === 0) {
    return { mode: incremental ? 'incremental' : 'bootstrap', baseSha: source.baselineSha, observedHeadSha: headSha,
      cursorSha: headSha, hasMore: false, scannedCommits: 0, items: [] }
  }
  const log = await run(['-C', mirrorDir, 'log', '--no-walk=unsorted', '--name-status',
    '--format=%x01%H%x00%cI%x00%s', ...batch, ...pathFilter])
  const parsed = parseLog(log, source.subdir)
  const patterns = [...entry.protectedPaths, ...source.protectedPaths]
  const items: UpstreamItem[] = parsed.map(commit => {
    const relative = commit.paths
    const protectedPaths = relative.some(path => protectedHit(path, patterns))
    const presence = localPresence(directory, relative)
    const confidence = protectedPaths ? 'low' : presence === 'local' ? 'high' : presence === 'partial' ? 'medium' : 'low'
    return {
      id: `${entry.id}:${source.id}:${commit.sha}`, pluginId: entry.id, sourceId: source.id, title: commit.subject || commit.sha,
      summary: relative.slice(0, 8).join(', '), paths: relative, commitShas: [commit.sha],
      firstCommitAt: commit.at, lastCommitAt: commit.at, verdict: protectedPaths ? 'protected' : 'open',
      presence, confidence, status: 'open',
      reason: protectedPaths ? 'protected' : presence === 'absent' ? 'absent' : 'clean',
      createdAt: new Date().toISOString(), adoptedAt: '', taskId: '', resolvedAt: '',
    }
  })
  return {
    mode: incremental ? 'incremental' : 'bootstrap', baseSha: source.baselineSha, observedHeadSha: headSha,
    cursorSha: hasMore ? batch.at(-1) ?? headSha : headSha, hasMore, scannedCommits: batch.length, items,
  }
}

const EXCLUDED = new Set(['node_modules', '.git', 'lib', 'dist', 'coverage', 'artifacts', '.artifacts', 'build', '.next'])
/** 本地插件目录的文件清单（相对路径），用于和上游文件树做相似度比较。 */
export async function localFiles(directory: string, prefix = '', limit = 5000): Promise<string[]> {
  const found: string[] = []
  if (limit <= 0) return found
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (EXCLUDED.has(entry.name) || entry.name.endsWith('.log')) continue
    const path = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) found.push(...await localFiles(join(directory, entry.name), path, limit - found.length))
    else if (entry.isFile()) found.push(path)
    if (found.length >= limit) break
  }
  return found
}

/**
 * 有界遍历上游历史，找 fork 起点作为基线。
 *
 * 相似度用「上游文件树有多少比例在本地存在」（coverage），而不是
 * `shared / min(上游, 本地)`：后者会奖励文件更少的提交——上游某个提交删掉一半文件后，
 * 分母跟着变小，反而比真正的 fork 起点分更高。实测 suggest-prompt 就是这种情况：
 * 陈旧提交 0.950 > 真正起点 0.933，于是基线被定到三个月前，扫描一下多出 61 个本不属于本次同步的提交。
 *
 * 由于 fork 起点的定义是「它整棵树本地都有」，这里按从新到旧遍历，
 * 第一个 coverage 达到阈值（默认 0.9）的提交就是基线；都不达标时取「接近最优的最新提交」，
 * 而不是全局最高分那个——定制深的 fork（如 dsh-mobile 本地新增大量文件）覆盖率峰值可能只有 0.76，
 * 全局最高分会落在几周前，扫描一下就把整段历史都当成新提交。
 */
export async function matchBaseline(entry: RegistryEntry, source: UpstreamSource, context: Omit<ScanContext, 'batchSize'>,
  threshold = 0.9): Promise<{ baselineSha: string; score: number; scanned: number; atHead: boolean }> {
  const { run, mirrorDir, repoRoot } = context
  const directory = validateEntry(entry, repoRoot)
  await prepareMirror(run, mirrorDir, { ...source, url: source.url })
  const headSha = await headOf(run, mirrorDir)
  const candidates = (await run(['-C', mirrorDir, 'rev-list', '--max-count=200', headSha]))
    .split('\n').map(line => line.trim()).filter(line => shaPattern.test(line))
  const local = new Set(await localFiles(directory))
  const scored: { sha: string; score: number }[] = []
  let best = { baselineSha: '', score: 0, scanned: 0 }
  for (const commitSha of candidates) {
    best.scanned += 1
    const listing = await run(['-C', mirrorDir, 'ls-tree', '-r', '--name-only', commitSha,
      ...(source.subdir === '' ? [] : ['--', source.subdir])])
    const upstream = new Set(listing.split('\n').filter(Boolean).flatMap(path => {
      const relative = relativePath(path, source.subdir)
      return relative === undefined ? [] : [relative]
    }))
    if (upstream.size === 0 || local.size === 0) continue
    let shared = 0
    for (const path of upstream) if (local.has(path)) shared += 1
    const score = shared / upstream.size
    // 从新到旧：第一个达到阈值的提交就是基线，直接停下，不继续往更旧的方向找。
    if (score >= threshold) return { baselineSha: commitSha, score, scanned: best.scanned, atHead: false }
    scored.push({ sha: commitSha, score })
    if (score > best.score) best = { baselineSha: commitSha, score, scanned: best.scanned }
  }
  // 本地是融合产物（例如 dsh-lens 装配两个上游）时，任何上游提交的树都对不上。
  // 这种情况退到「从现在开始跟踪」：以当前 HEAD 为基线，只跟踪之后的提交，
  // 否则这类插件永远无法纳管，只能靠人手填 SHA。
  if (best.score < 0.6 || best.baselineSha === '')
    return { baselineSha: headSha, score: best.score, scanned: best.scanned, atHead: true }
  // 同分带内取最新：scored 已按从新到旧排列，第一个达标的就是最近的近似最优提交。
  const recent = scored.find(item => item.score >= best.score - NEAR_BEST)
  return recent ? { baselineSha: recent.sha, score: recent.score, scanned: best.scanned, atHead: false }
    : { ...best, atHead: false }
}
