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
import type { RegistryEntry } from '../src/app/upstream/model.ts'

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
  return { id: 'demo', name: 'Demo', localPath: 'plugins/demo', upstreamUrl: repo, upstreamBranch: 'main',
    upstreamSubdir: 'packages/demo', baselineSha, protectedPaths: ['package.json'], enabled: true, note: '', ...overrides }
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
  const result = await scan(entry(dir, built.repo, built.base), '', {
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
  const result = await scan(entry(dir, built.repo, built.base), '', {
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
  await scan(entry(dir, built.repo, built.base), '', context)
  // 上游回退到基线再新建一个提交：旧 head 不再是其祖先。
  await git(['-C', built.repo, 'reset', '--hard', built.base])
  await write(join(built.repo, 'packages', 'demo', 'a.ts'), 'export const a = 9\n')
  await commit(built.repo, 'rewritten')
  await expect(scan(entry(dir, built.repo, built.base), built.third, context)).rejects.toMatchObject({ status: 409, code: 'history_rewritten' })
})

it('基线自动匹配：找到与本地文件树最相似的上游提交', async () => {
  const dir = await temp(), built = await upstream(dir)
  const repoRoot = join(dir, 'repo'), local = join(repoRoot, 'plugins', 'demo')
  await write(join(local, 'a.ts'), 'export const a = 1\n')
  await write(join(local, 'package.json'), '{}\n')
  const result = await matchBaseline(entry(dir, built.repo, ''), {
    run: runner, mirrorDir: join(dir, 'mirror'), repoRoot,
  })
  // 第三个提交只改仓库根，子目录树与第二个提交相同；两者都与本地吻合，
  // 取「最新的、树吻合的提交」作为基线即可，扫描本身会过滤不触达子目录的提交。
  expect([built.second, built.third]).toContain(result.baselineSha)
  expect(result.score).toBe(1)
  expect(result.scanned).toBeGreaterThan(0)
  expect((await localFiles(local)).sort()).toEqual(['a.ts', 'package.json'])
})
