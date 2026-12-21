/**
 * TeamAI setup downloader and runner.
 *
 * The official setup file is the authority for installing the CLI, keeping an
 * existing per-agent token, handling the Git-main/HTTP-side-channel distinction,
 * and registering hooks. This module extracts only its macOS/Linux main bash
 * block and injects the endpoint, token, and `dsh` tool name from the
 * environment, so secrets never appear in the generated script or argv.
 *
 * @module @yf-river/dsh-teamai/installer
 */
import { execFile } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const DEFAULT_SETUP_URL = 'https://clawpro-1258344699.cos.ap-beijing.myqcloud.com/teamai/setup.txt'

/**
 * Extract the first bash block (the macOS/Linux installer) from setup.txt.
 * @param {string} text - setup prompt contents.
 * @returns {string} bash script.
 */
export function extractMainScript(text) {
  const match = /```bash[ \t]*\r?\n([\s\S]*?)\r?\n```/.exec(text)
  if (!match) throw new Error('TeamAI setup file has no macOS/Linux bash block')
  const script = match[1].replace(/\r\n/g, '\n')
  if (!script.includes('PKG_SPEC=') || !script.includes('teamai init --http')) {
    throw new Error('TeamAI setup file bash block does not look like the main installer')
  }
  return script
}

/**
 * Replace the three placeholder values in the setup script. Endpoint and token
 * remain environment references, not literals. The official text runs
 * `bind-project` against its own cwd (HOME for this plugin), so that step is
 * replaced with a no-op; workspace enrollment belongs to the session hook.
 * @param {string} script - extracted bash script.
 * @returns {string} prepared script.
 */
export function prepareScript(script) {
  const replacements = [
    [/^API_TOKEN=.*$/m, 'API_TOKEN="$TEAMAI_API_TOKEN"'],
    [/^ENDPOINT=.*$/m, 'ENDPOINT="$TEAMAI_HTTP_ENDPOINT"'],
    [/^TOOL=.*$/m, 'TOOL="dsh"'],
  ]
  let out = script
  for (const [pattern, line] of replacements) {
    if (!pattern.test(out)) throw new Error(`TeamAI setup script is missing a placeholder (${pattern})`)
    out = out.replace(pattern, line)
  }
  out = out.replace(/^TEAMAI_NONINTERACTIVE=1 teamai bind-project \|\| true$/m, ': # workspace enrollment is handled by dsh-teamai')
  return out
}

/**
 * Download setup.txt with curl. The project deliberately uses curl rather than
 * fetch so proxies, certificates, and redirect handling follow the host CLI.
 * @param {object} options
 * @param {string} [options.url] - setup URL.
 * @param {Function} [options.run] - async command runner.
 * @param {NodeJS.ProcessEnv} [options.env] - command environment.
 * @returns {Promise<string>} setup contents.
 */
export async function downloadSetup(options = {}) {
  const url = options.url ?? DEFAULT_SETUP_URL
  const run = options.run ?? execFileAsync
  const dir = mkdtempSync(join(tmpdir(), 'dsh-teamai-setup-'))
  const file = join(dir, 'setup.txt')
  try {
    await run('curl', ['-fsSL', '--max-time', '30', url, '-o', file], {
      env: options.env ?? process.env,
      encoding: 'utf8',
      timeout: 40_000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    })
    return readFileSync(file, 'utf8')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Download and run the official TeamAI setup for DSH. Endpoint and token are
 * passed only through the child environment.
 * @param {object} options
 * @param {string} options.endpoint - ClawPro endpoint.
 * @param {string} options.token - DSH API token.
 * @param {string} [options.url] - setup URL override.
 * @param {Function} [options.run] - command runner override.
 * @param {NodeJS.ProcessEnv} [options.env] - base environment.
 * @returns {Promise<{script: string, stdout: string}>} run result.
 */
export async function runOfficialSetup(options) {
  if (!options.endpoint) throw new Error('endpoint is required')
  if (!options.token) throw new Error('API token is required')
  const env = options.env ?? process.env
  const run = options.run ?? execFileAsync
  const source = await downloadSetup({ url: options.url, run, env })
  const script = prepareScript(extractMainScript(source))
  const dir = mkdtempSync(join(tmpdir(), 'dsh-teamai-run-'))
  const file = join(dir, 'setup.sh')
  try {
    writeFileSync(file, script, { mode: 0o600 })
    chmodSync(file, 0o600)
    const result = await run('bash', [file], {
      cwd: options.cwd ?? process.env.HOME,
      env: { ...env, TEAMAI_API_TOKEN: options.token, TEAMAI_HTTP_ENDPOINT: options.endpoint },
      encoding: 'utf8',
      timeout: 600_000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    })
    return { script: 'main-bash-block', stdout: String(result.stdout ?? '') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
