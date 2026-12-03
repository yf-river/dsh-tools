/**
 * 上游同步的只读 git 观察：裸镜像、基线/游标推进、提交级待吸收条目。
 *
 * 所有 git 操作只读写 `stateDir/upstream/mirrors/` 下的裸镜像，绝不写插件目录。
 * fork 已被收进单仓子目录，所以这里用「上游提交 → 子目录路径 → 本地路径」的映射，
 * 而不是 git merge；命中定制文件的条目标为 protected，交给人工裁决。
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { UpstreamError, type RegistryEntry, type UpstreamItem } from './model.ts'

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
      const { stdout } = await exec('git', args, { cwd, timeout: timeoutMs, maxBuffer: 8 << 20,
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

/** 校验注册表记录；本地路径不允许越出仓库根目录。 */
export function validateEntry(entry: RegistryEntry, repoRoot: string, requireBaseline = true): string {
  if (entry.upstreamUrl === '') throw new UpstreamError('未配置上游仓库', 400, 'no_upstream')
  if (!urlPattern.test(entry.upstreamUrl)) throw new UpstreamError('上游地址必须是 https、ssh 或绝对路径', 400, 'invalid_url')
  if (entry.upstreamUrl.startsWith('-') || entry.upstreamBranch.startsWith('-') || !branchPattern.test(entry.upstreamBranch))
    throw new UpstreamError('上游分支不合法', 400, 'invalid_branch')
  if (entry.upstreamSubdir.startsWith('-') || entry.upstreamSubdir.includes('..'))
    throw new UpstreamError('上游子目录不合法', 400, 'invalid_subdir')
  if (requireBaseline && !shaPattern.test(entry.baselineSha))
    throw new UpstreamError('请先设置基线提交 SHA（可用「自动匹配基线」）', 400, 'no_baseline')
  if (isAbsolute(entry.localPath) || entry.localPath.split('/').includes('..'))
    throw new UpstreamError('本地插件目录必须是仓库内的相对路径', 400, 'invalid_local_path')
  const directory = localDirectory(entry, repoRoot)
  if (!existsSync(directory)) throw new UpstreamError(`本地插件目录不存在：${entry.localPath}`, 400, 'missing_local_path')
  return directory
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

async function prepareMirror(run: GitRunner, mirrorDir: string, entry: RegistryEntry): Promise<void> {
  await mkdir(mirrorDir, { recursive: true, mode: 0o700 })
  if (!existsSync(join(mirrorDir, 'HEAD'))) await run(['init', '--bare', mirrorDir])
  await run(['-C', mirrorDir, 'fetch', '--no-tags', entry.upstreamUrl, `+refs/heads/${entry.upstreamBranch}:refs/upstream/head`])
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

/** 扫描一批新提交；不推进台账，由 service 统一落盘。 */
export async function scan(entry: RegistryEntry, cursorSha: string, context: ScanContext): Promise<ScanResult> {
  const { run, mirrorDir, repoRoot, batchSize } = context
  const directory = validateEntry(entry, repoRoot)
  await prepareMirror(run, mirrorDir, entry)
  const headSha = await headOf(run, mirrorDir)
  if (!shaPattern.test(headSha)) throw new UpstreamError('上游未返回有效的 HEAD 提交', 400, 'invalid_head')
  if (!await ancestor(run, mirrorDir, entry.baselineSha, headSha))
    throw new UpstreamError('基线不属于当前上游历史，请重新设置基线', 400, 'invalid_baseline')
  const incremental = cursorSha !== '' && cursorSha !== entry.baselineSha
  if (incremental && !await ancestor(run, mirrorDir, cursorSha, headSha))
    throw new UpstreamError('上游历史发生改写，游标未推进；请核对后重置基线', 409, 'history_rewritten')
  const range = incremental ? `${cursorSha}..${headSha}` : `${entry.baselineSha}..${headSha}`
  const pathFilter = entry.upstreamSubdir === '' ? [] : ['--', entry.upstreamSubdir]
  const listing = await run(['-C', mirrorDir, 'rev-list', '--reverse', '--topo-order', range, ...pathFilter])
  const all = listing.split('\n').map(line => line.trim()).filter(line => shaPattern.test(line))
  const hasMore = all.length > batchSize
  const batch = hasMore ? all.slice(0, batchSize) : all
  const items: UpstreamItem[] = []
  for (const commitSha of batch) {
    const info = (await run(['-C', mirrorDir, 'show', '-s', '--format=%H%x09%cI%x09%s', commitSha])).trim()
    const [hash, at, ...subject] = info.split('\t')
    const diff = await run(['-C', mirrorDir, 'diff-tree', '--no-commit-id', '--name-status', '-r', commitSha, ...pathFilter])
    const paths = changedPaths(diff, entry.upstreamSubdir)
    const relative = paths.flatMap(item => item.relative ? [item.relative] : [])
    const unmapped = paths.some(item => item.relative === undefined)
    const protectedPaths = relative.some(path => protectedHit(path, entry.protectedPaths))
    const presence = localPresence(directory, relative)
    const confidence = unmapped || protectedPaths ? 'low' : presence === 'local' ? 'high' : presence === 'partial' ? 'medium' : 'low'
    items.push({
      id: `${entry.id}:${commitSha}`, pluginId: entry.id, title: subject.join('\t') || commitSha,
      summary: relative.slice(0, 8).join(', '), paths: relative, commitShas: [hash ?? commitSha],
      firstCommitAt: at ?? '', lastCommitAt: at ?? '', verdict: protectedPaths ? 'protected' : 'open',
      presence, confidence, status: 'open',
      reason: protectedPaths ? 'protected' : presence === 'absent' ? 'absent' : 'clean',
      createdAt: new Date().toISOString(), adoptedAt: '',
    })
  }
  return {
    mode: incremental ? 'incremental' : 'bootstrap', baseSha: entry.baselineSha, observedHeadSha: headSha,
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

/** 有界遍历上游历史，找与本地文件树最相似的提交作为 fork 基线。 */
export async function matchBaseline(entry: RegistryEntry, context: Omit<ScanContext, 'batchSize'>): Promise<{ baselineSha: string; score: number; scanned: number }> {
  const { run, mirrorDir, repoRoot } = context
  const directory = validateEntry(entry, repoRoot, false)
  await prepareMirror(run, mirrorDir, entry)
  const headSha = await headOf(run, mirrorDir)
  const candidates = (await run(['-C', mirrorDir, 'rev-list', '--max-count=200', headSha]))
    .split('\n').map(line => line.trim()).filter(line => shaPattern.test(line))
  const local = new Set(await localFiles(directory))
  let best = { baselineSha: '', score: 0, scanned: 0 }
  for (const commitSha of candidates) {
    best.scanned += 1
    const listing = await run(['-C', mirrorDir, 'ls-tree', '-r', '--name-only', commitSha,
      ...(entry.upstreamSubdir === '' ? [] : ['--', entry.upstreamSubdir])])
    const upstream = new Set(listing.split('\n').filter(Boolean).flatMap(path => {
      const relative = relativePath(path, entry.upstreamSubdir)
      return relative === undefined ? [] : [relative]
    }))
    if (upstream.size === 0 || local.size === 0) continue
    let shared = 0
    for (const path of upstream) if (local.has(path)) shared += 1
    const score = shared / Math.min(upstream.size, local.size)
    if (score > best.score) best = { baselineSha: commitSha, score, scanned: best.scanned }
    if (score === 1) break
  }
  if (best.score < 0.6 || best.baselineSha === '')
    throw new UpstreamError(`未找到与本地文件树足够相似的上游提交（最佳相似度 ${(best.score * 100).toFixed(0)}%），请手动填写基线 SHA`, 404, 'baseline_not_found')
  return best
}
