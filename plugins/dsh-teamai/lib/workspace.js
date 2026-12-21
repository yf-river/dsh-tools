/**
 * Workspace auto-enrollment for TeamAI local-agent sync.
 *
 * TeamAI 0.32 only reports workspaces that were enrolled once with
 * `teamai bind-project`; a session in a new directory otherwise runs user-scope
 * sync only. This module makes DSH sessions enroll themselves without binding
 * an unrelated ClawPro project: `--skip` records projectId 0 / __skipped__ and
 * leaves existing project choices untouched.
 *
 * @module @yf-river/dsh-teamai/workspace
 */
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir, open, stat, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

function canonical(path) {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}

/**
 * Resolve the TeamAI home directory. TeamAI resolves it from the OS home, not
 * DSH_HOME; keeping the override separate lets tests and non-default launchers
 * point at an isolated install.
 * @param {object} [options]
 * @param {string} [options.home] - user home.
 * @param {string} [options.teamaiHome] - explicit TeamAI home.
 * @returns {string} absolute TeamAI home.
 */
export function resolveTeamaiHome(options = {}) {
  const home = options.home ?? homedir()
  return options.teamaiHome ?? join(home, '.teamai')
}

/**
 * Resolve the TeamAI CLI executable for hook-less enrollment.
 * @param {object} [options]
 * @param {string} [options.home] - user home.
 * @param {string} [options.teamaiBin] - explicit executable override.
 * @param {string} [options.teamaiHome] - TeamAI home.
 * @param {NodeJS.ProcessEnv} [options.env] - process environment.
 * @returns {string} executable path or bare command name.
 */
export function resolveTeamaiBin(options = {}) {
  if (options.teamaiBin) return options.teamaiBin
  const home = options.home ?? homedir()
  if (process.platform === 'win32') return 'teamai'
  const env = options.env ?? process.env
  if (env.TEAMAI_BIN) return env.TEAMAI_BIN
  const wrapper = join(home, '.teamai', 'bin', 'teamai')
  if (existsSync(wrapper)) return wrapper
  const globalBin = '/usr/local/bin/teamai'
  if (existsSync(globalBin)) return globalBin
  return 'teamai'
}

/**
 * Resolve the workspace keys TeamAI may use for a cwd: the directory itself,
 * its git toplevel, and the main checkout of its worktree family. A binding on
 * any of them means the workspace is already enrolled.
 * @param {string} cwd - session working directory.
 * @returns {{ cwd: string, workspace: string, candidates: string[] } | undefined} resolved paths.
 */
export function resolveWorkspaceCandidates(cwd) {
  if (typeof cwd !== 'string' || cwd.trim() === '') return undefined
  const resolved = canonical(cwd)
  if (!resolved) return undefined
  const candidates = new Set([resolved])
  let top
  try {
    top = execFileSyncText('git', ['-C', resolved, 'rev-parse', '--show-toplevel'])
  } catch {
    top = undefined
  }
  const workspace = canonical(top ?? resolved) ?? resolved
  candidates.add(workspace)
  if (top) {
    try {
      const porcelain = execFileSyncText('git', ['-C', resolved, 'worktree', 'list', '--porcelain'])
      const first = porcelain.split('\n').find(line => line.startsWith('worktree '))
      if (first) {
        const main = canonical(first.slice('worktree '.length).trim())
        if (main) candidates.add(main)
      }
    } catch {
      // Not a worktree list; the toplevel and cwd candidates remain.
    }
  }
  return { cwd: resolved, workspace, candidates: [...candidates] }
}

function execFileSyncText(file, args) {
  // Small synchronous git probes keep enrollment ordering deterministic before
  // TeamAI's own session-start hook runs.
  return execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
}

/**
 * Read TeamAI's workspaceBindings from local-agent config.
 * @param {string} teamaiHome - TeamAI home.
 * @returns {Record<string, unknown>} binding map, or {} when unavailable.
 */
export function readWorkspaceBindings(teamaiHome) {
  const file = join(teamaiHome, 'local-agent', 'config.json')
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    const bindings = parsed?.workspaceBindings
    return bindings !== null && typeof bindings === 'object' && !Array.isArray(bindings) ? bindings : {}
  } catch {
    return {}
  }
}

const inFlight = new Map()
const LOCK_RETRY_MS = 50
const LOCK_STALE_MS = 120_000

async function acquireWorkspaceLock(lockFile, timeoutMs) {
  await mkdir(dirname(lockFile), { recursive: true, mode: 0o700 })
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const handle = await open(lockFile, 'wx', 0o600)
      await handle.writeFile(`${process.pid}\n${Date.now()}\n`)
      return async () => {
        try {
          await handle.close()
        } finally {
          await unlink(lockFile).catch(error => {
            if (error.code !== 'ENOENT') throw error
          })
        }
      }
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      try {
        const info = await stat(lockFile)
        if (Date.now() - info.mtimeMs > LOCK_STALE_MS) {
          await unlink(lockFile).catch(removeError => {
            if (removeError.code !== 'ENOENT') throw removeError
          })
          continue
        }
      } catch (statError) {
        if (statError.code === 'ENOENT') continue
        throw statError
      }
      if (Date.now() >= deadline) {
        throw new Error(`timed out waiting for TeamAI workspace enrollment lock: ${lockFile}`)
      }
      await new Promise(resolve => setTimeout(resolve, LOCK_RETRY_MS))
    }
  }
}

/**
 * Ensure one workspace is enrolled for TeamAI local-agent sync.
 *
 * Bound workspaces are left alone, including explicit project bindings and
 * `__pending__` entries: the plugin only resolves the "never enrolled" case.
 * The return value distinguishes an existing enrollment from one created now,
 * which the status route and tests use to avoid duplicate subprocesses.
 * @param {object} options
 * @param {string} options.cwd - session working directory.
 * @param {string} [options.home] - user home.
 * @param {string} [options.teamaiHome] - TeamAI home override.
 * @param {string} [options.teamaiBin] - TeamAI CLI override.
 * @param {NodeJS.ProcessEnv} [options.env] - environment for the CLI.
 * @param {Function} [options.run] - async runner override for tests.
 * @param {string} [options.lockFile] - cross-process lock file override.
 * @param {number} [options.lockTimeoutMs] - how long to wait for another process.
 * @returns {Promise<{ enrolled: boolean, reason: string, workspace?: string }>} result.
 */
export async function ensureWorkspaceEnrolled(options) {
  const env = options?.env ?? process.env
  const home = canonical(options?.home ?? env.HOME ?? homedir()) ?? (options?.home ?? env.HOME ?? homedir())
  const resolved = resolveWorkspaceCandidates(options?.cwd)
  if (!resolved) return { enrolled: false, reason: 'missing-cwd' }
  if (resolved.candidates.some(candidate => canonical(candidate) === home) || resolved.workspace === home) {
    return { enrolled: false, reason: 'home' }
  }

  const teamaiHome = resolveTeamaiHome({ home, teamaiHome: options?.teamaiHome })
  const key = `${teamaiHome}\0${resolved.workspace}`
  if (inFlight.has(key)) return inFlight.get(key)

  const task = (async () => {
    const lockFile = options?.lockFile ?? join(teamaiHome, 'dsh', 'workspace-enroll.lock')
    const release = await acquireWorkspaceLock(lockFile, options?.lockTimeoutMs ?? 15_000)
    try {
      // Re-read after acquiring the lock: another DSH process may have bound
      // this workspace while we waited.
      const bindings = readWorkspaceBindings(teamaiHome)
      if (resolved.candidates.some(candidate => Object.prototype.hasOwnProperty.call(bindings, candidate))) {
        return { enrolled: false, reason: 'already-enrolled', workspace: resolved.workspace }
      }
      const teamaiBin = resolveTeamaiBin({ home, teamaiHome, teamaiBin: options?.teamaiBin, env })
      const run = options?.run ?? execFileAsync
      const defaultTeamaiHome = join(env.HOME ?? home, '.teamai')
      const childEnv = teamaiHome === defaultTeamaiHome ? env : { ...env, HOME: home }
      if (teamaiHome !== defaultTeamaiHome) delete childEnv.USERPROFILE
      await run(teamaiBin, ['bind-project', '--skip'], {
        cwd: resolved.workspace,
        env: childEnv,
        encoding: 'utf8',
        timeout: 15_000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      })
      return { enrolled: true, reason: 'enrolled', workspace: resolved.workspace }
    } finally {
      await release()
    }
  })().finally(() => { inFlight.delete(key) })

  inFlight.set(key, task)
  return task
}
