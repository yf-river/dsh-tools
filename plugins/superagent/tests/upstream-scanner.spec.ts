/**
 * 上游同步扫描：用临时本地 git 仓库当假上游，验证子目录过滤、定制文件判定、
 * 批量上限、历史改写守卫与基线自动匹配。全程不访问网络。
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { changedPaths, localFiles, matchBaseline, matchesGlob, scan, type GitRunner } from '../src/app/upstream/scanner.ts'
import type { RegistryEntry, UpstreamSource } from '../src/app/upstream/model.ts'

const exec = promisify(execFile)
const directories: string[] = []
afterEach(async () => { for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true }) })
const temp = async (): Promise<string> => { const dir = await mkdtemp(join(tmpdir(), 'dsh-scan-')); directories.push(dir); return dir }
const git = async (args: string[]): Promise<string> => (await exec('git', args,
  { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, maxBuffer: 4 << 20 })).stdout
const runner: GitRunner = async args => git(args)

async function write(path: string, content: string): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, content)
}
async function commit(repo: string, message: string): Promise<string> {
  await git(['-C', repo, 'add', '-A'])
  await git(['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', message])
  return (await git(['-C', repo, 'rev-parse', 'HEAD'])).trim()
}

/** 建一个上游仓库：提交1 建子目录、提交2 改子目录并加 protected 文件、提交3 只改仓库根。 */
async function upstream(dir: string) {
  const repo = join(dir, 'upstream')
  await mkdir(repo, { recursive: true })
  await git(['init', '-b', 'main', repo])
  await write(join(repo, 'packages', 'demo', 'a.ts'), 'export const a = 1\n')
  await write(join(repo, 'README.md'), 'root\n')
  const base = await commit(repo, 'init')
  await write(join(repo, 'packages', 'demo', 'a.ts'), 'export const a = 2\n')
  await write(join(repo, 'packages', 'demo', 'package.json'), '{}\n')
  const second = await commit(repo, 'update demo')
  await write(join(repo, 'README.md'), 'root changed\n')
  const third = await commit(repo, 'docs only')
  return { repo, base, second, third }
}
function entry(dir: string, repo: string, baselineSha: string, overrides: Partial<RegistryEntry> = {}): RegistryEntry {
  return { id: 'demo', name: 'Demo', localPath: 'plugins/demo', protectedPaths: ['package.json'], enabled: true,
    note: '', upstreams: [source(repo, baselineSha)], ...overrides }
}
function source(url: string, baselineSha: string, overrides: Partial<UpstreamSource> = {}): UpstreamSource {
  return { id: 'default', label: '', url, branch: 'main', subdir: 'packages/demo', baselineSha,
    protectedPaths: [], ...overrides }
}

it('通配匹配：* 不跨目录，** 跨目录，? 单字符', () => {
  expect(matchesGlob('package.json', 'package.json')).toBe(true)
  expect(matchesGlob('README.zh.md', 'README*.md')).toBe(true)
  expect(matchesGlob('src/index.ts', 'src/*.ts')).toBe(true)
  expect(matchesGlob('src/deep/index.ts', 'src/*.ts')).toBe(false)
  expect(matchesGlob('src/deep/index.ts', 'src/**/*.ts')).toBe(true)
  expect(matchesGlob('a.ts', '?.ts')).toBe(true)
})

it('changedPaths 解析改名取新路径，过滤子目录外路径', () => {
  const output = 'M\tpackages/demo/a.ts\nA\tpackages/demo/package.json\nR100\tpackages/demo/old.ts\tpackages/demo/new.ts\nM\tREADME.md\n'
  const parsed = changedPaths(output, 'packages/demo')
  expect(parsed.map(item => item.relative)).toEqual(['a.ts', 'package.json', 'new.ts', undefined])
  expect(parsed[2]?.status).toBe('R100')
})

it('scan 只收集触达子目录的提交，命中定制文件标 protected，游标推进到 head', async () => {
  const dir = await temp(), built = await upstream(dir)
  const repoRoot = join(dir, 'repo'), local = join(repoRoot, 'plugins', 'demo')
  await write(join(local, 'a.ts'), 'export const a = 1\n')
  await write(join(local, 'package.json'), '{}\n')
  const result = await scan(entry(dir, built.repo, built.base), source(built.repo, built.base), '', {
    run: runner, mirrorDir: join(dir, 'mirror'), repoRoot, batchSize: 50,
  })
  expect(result.mode).toBe('bootstrap')
  expect(result.scannedCommits).toBe(1)
  expect(result.hasMore).toBe(false)
  expect(result.cursorSha).toBe(built.third)
  expect(result.observedHeadSha).toBe(built.third)
  expect(result.items).toHaveLength(1)
  const item = result.items[0]!
  expect(item.commitShas).toEqual([built.second])
  expect(item.paths.sort()).toEqual(['a.ts', 'package.json'])
  expect(item.verdict).toBe('protected')
  expect(item.presence).toBe('local')
  expect(item.reason).toBe('protected')
})

it('batchSize 截断后 hasMore 为真，游标停在本批最后一个提交', async () => {
  const dir = await temp(), built = await upstream(dir)
  // 再加一个触达子目录的提交，让待扫提交变成 2 条。
  await write(join(built.repo, 'packages', 'demo', 'a.ts'), 'export const a = 3\n')
  await commit(built.repo, 'another demo change')
  const repoRoot = join(dir, 'repo'), local = join(repoRoot, 'plugins', 'demo')
  await write(join(local, 'a.ts'), 'export const a = 1\n')
  const result = await scan(entry(dir, built.repo, built.base), source(built.repo, built.base), '', {
    run: runner, mirrorDir: join(dir, 'mirror'), repoRoot, batchSize: 1,
  })
  expect(result.scannedCommits).toBe(1)
  expect(result.hasMore).toBe(true)
  expect(result.cursorSha).toBe(built.second)
  expect(result.items[0]?.commitShas).toEqual([built.second])
})

it('上游 force-push 改写历史时拒绝推进游标', async () => {
  const dir = await temp(), built = await upstream(dir)
  const repoRoot = join(dir, 'repo'), local = join(repoRoot, 'plugins', 'demo')
  await write(join(local, 'a.ts'), 'export const a = 1\n')
  const context = { run: runner, mirrorDir: join(dir, 'mirror'), repoRoot, batchSize: 50 }
  await scan(entry(dir, built.repo, built.base), source(built.repo, built.base), '', context)
  // 上游回退到基线再新建一个提交：旧 head 不再是其祖先。
  await git(['-C', built.repo, 'reset', '--hard', built.base])
  await write(join(built.repo, 'packages', 'demo', 'a.ts'), 'export const a = 9\n')
  await commit(built.repo, 'rewritten')
  await expect(scan(entry(dir, built.repo, built.base), source(built.repo, built.base), built.third, context))
    .rejects.toMatchObject({ status: 409, code: 'history_rewritten' })
})

it('基线自动匹配：找到与本地文件树最相似的上游提交', async () => {
  const dir = await temp(), built = await upstream(dir)
  const repoRoot = join(dir, 'repo'), local = join(repoRoot, 'plugins', 'demo')
  await write(join(local, 'a.ts'), 'export const a = 1\n')
  await write(join(local, 'package.json'), '{}\n')
  const result = await matchBaseline(entry(dir, built.repo, ''), source(built.repo, ''), {
    run: runner, mirrorDir: join(dir, 'mirror'), repoRoot,
  })
  // 从新到旧找第一个覆盖率达到阈值的提交：第三个提交只改仓库根，子目录树与第二个相同，
  // 因此基线落在最新那个（third），而不是更旧的 second——这正是修复前会选错的方向。
  expect(result.baselineSha).toBe(built.third)
  expect(result.score).toBe(1)
  expect(result.atHead).toBe(false)
  expect(result.scanned).toBeGreaterThan(0)
  expect((await localFiles(local)).sort()).toEqual(['a.ts', 'package.json'])
})

it('覆盖率都达不到阈值时取「接近最优的最新提交」，而不是全局最高分的旧提交', async () => {
  const dir = await temp()
  const repo = join(dir, 'upstream')
  await mkdir(repo, { recursive: true })
  await git(['init', '-b', 'main', repo])
  // 本地有 88 个文件。旧提交 100 个文件（覆盖率 0.880），新提交 103 个（0.854）：
  // 两者都达不到 0.9 阈值，差 0.026 在容差内，因此应选最新的那个。
  for (let index = 0; index < 100; index += 1) await write(join(repo, 'f' + index + '.ts'), 'x\n')
  const base = await commit(repo, 'old')
  for (let index = 100; index < 103; index += 1) await write(join(repo, 'f' + index + '.ts'), 'x\n')
  const newest = await commit(repo, 'new adds files')
  const repoRoot = join(dir, 'repo'), local = join(repoRoot, 'plugins', 'demo')
  for (let index = 0; index < 88; index += 1) await write(join(local, 'f' + index + '.ts'), 'x\n')
  const result = await matchBaseline(entry(dir, repo, '', { upstreams: [source(repo, '', { subdir: '' })] }),
    source(repo, '', { subdir: '' }), { run: runner, mirrorDir: join(dir, 'mirror'), repoRoot })
  expect(result.baselineSha).toBe(newest)
  expect(result.baselineSha).not.toBe(base)
  expect(result.score).toBeCloseTo(88 / 103, 5)
  expect(result.atHead).toBe(false)
})

it('一次 log 取回提交与路径：多提交批次不再是每条两次 git 调用', async () => {
  const dir = await temp(), built = await upstream(dir)
  await write(join(built.repo, 'packages', 'demo', 'a.ts'), 'export const a = 3\n')
  await commit(built.repo, 'another demo change')
  const repoRoot = join(dir, 'repo'), local = join(repoRoot, 'plugins', 'demo')
  await write(join(local, 'a.ts'), 'export const a = 1\n')
  const calls: string[][] = []
  const counting: GitRunner = async (args, cwd) => { calls.push(args); return runner(args, cwd) }
  const result = await scan(entry(dir, built.repo, built.base), source(built.repo, built.base), '', {
    run: counting, mirrorDir: join(dir, 'mirror'), repoRoot, batchSize: 50,
  })
  expect(result.scannedCommits).toBe(2)
  expect(result.items).toHaveLength(2)
  // 两条提交的批次：init-mirror（首次）+ fetch + rev-list + log + merge-base ×2，与提交数无关。
  expect(calls.filter(args => args.includes('log'))).toHaveLength(1)
  expect(calls.filter(args => args.includes('diff-tree'))).toHaveLength(0)
  expect(calls.length).toBeLessThanOrEqual(7)
})

it('多上游各自独立：一个仓库的提交不会进另一个上游的条目', async () => {
  const dir = await temp(), built = await upstream(dir)
  const second = join(dir, 'second')
  await mkdir(second, { recursive: true })
  await git(['init', '-b', 'main', second])
  await write(join(second, 'packages', 'demo', 'b.ts'), 'export const b = 1\n')
  const secondBase = await commit(second, 'init second')
  await write(join(second, 'packages', 'demo', 'b.ts'), 'export const b = 2\n')
  await commit(second, 'update b')
  const repoRoot = join(dir, 'repo'), local = join(repoRoot, 'plugins', 'demo')
  await write(join(local, 'a.ts'), 'export const a = 1\n')
  const registry = entry(dir, built.repo, built.base, { upstreams: [
    source(built.repo, built.base), source(second, secondBase, { id: 'second' })] })
  const first = await scan(registry, registry.upstreams[0]!, '', {
    run: runner, mirrorDir: join(dir, 'mirror-a'), repoRoot, batchSize: 50 })
  const other = await scan(registry, registry.upstreams[1]!, '', {
    run: runner, mirrorDir: join(dir, 'mirror-b'), repoRoot, batchSize: 50 })
  expect(first.items.every(item => item.sourceId === 'default')).toBe(true)
  expect(other.items.every(item => item.sourceId === 'second')).toBe(true)
  // 条目 id 带上上游 id，两个上游的同名提交不会互相覆盖。
  expect(first.items[0]?.id).toContain(':default:')
  expect(other.items[0]?.id).toContain(':second:')
  expect(other.items[0]?.paths).toEqual(['b.ts'])
})

it('本地是融合产物时基线退到当前 HEAD，只跟踪之后的提交', async () => {
  const dir = await temp(), built = await upstream(dir)
  const repoRoot = join(dir, 'repo'), local = join(repoRoot, 'plugins', 'demo')
  // 本地文件与上游几乎完全不同，没有任何提交的树能对上。
  for (const name of ['x1.ts', 'x2.ts', 'x3.ts']) await write(join(local, name), 'x\n')
  const result = await matchBaseline(entry(dir, built.repo, ''), source(built.repo, '', { subdir: '' }),
    { run: runner, mirrorDir: join(dir, 'mirror'), repoRoot })
  expect(result.atHead).toBe(true)
  expect(result.baselineSha).toBe(built.third)
  expect(result.score).toBeLessThan(0.6)
})
