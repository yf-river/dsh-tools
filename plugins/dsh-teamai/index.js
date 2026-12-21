/**
 * Host entry for @yf-river/dsh-teamai.
 *
 * The plugin has two jobs:
 *
 * 1. On `dsh-teamai setup`, run the official TeamAI ClawPro setup text (fetched
 *    with curl) for the `dsh` tool, then ensure DSH's TeamAI hook bridge is
 *    installed and mounted. The setup script itself remains the authority for
 *    CLI install, token preservation, Git-vs-HTTP source selection, and hook
 *    injection.
 * 2. On every new or resumed DSH session, enroll the session's workspace with
 *    `teamai bind-project --skip` before TeamAI's SessionStart hook runs. This
 *    gives new workspaces local-agent sync without guessing a ClawPro project.
 *
 * The token is accepted via config/apiToken, CLI --token, or TEAMAI_API_TOKEN
 * and is not written into DSH profile files. `autoEnroll` can be disabled while
 * keeping the installation/configuration commands available.
 *
 * @module @yf-river/dsh-teamai
 */
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { runOfficialSetup } from './lib/installer.js'
import { ensureWorkspaceEnrolled, resolveTeamaiHome } from './lib/workspace.js'

const execFileAsync = promisify(execFile)
const TEAMAI_HOOK_PLUGIN_ID = 'teamai-hooks-claude-code'
const TEAMAI_HOOK_PLUGIN_PACKAGE = '@deepseek-ai/dsh-hooks-claude-code'
const TEAMAI_HOOK_PROTOCOL = '@deepseek-ai/dsh-hook-protocol'

/**
 * Resolve plugin configuration without starting any side effect.
 * @param {object} [config] - Cordis plugin config.
 * @returns {object} normalized config.
 */
export function resolveConfig(config = {}) {
  const env = process.env
  return {
    endpoint: config.endpoint ?? env.TEAMAI_HTTP_ENDPOINT ?? '',
    apiToken: config.apiToken ?? env.TEAMAI_API_TOKEN ?? '',
    enabled: config.enabled !== false,
    autoInstall: config.autoInstall !== false,
    autoEnroll: config.autoEnroll !== false,
    setupUrl: config.setupUrl,
    teamaiHome: config.teamaiHome ?? env.TEAMAI_HOME ?? undefined,
    teamaiBin: config.teamaiBin ?? env.TEAMAI_BIN ?? undefined,
    dshHome: config.dshHome ?? env.DSH_HOME ?? join(homedir(), '.dsh'),
    dshBin: config.dshBin ?? env.DSH_BIN ?? undefined,
    home: config.home ?? env.HOME ?? homedir(),
    profile: config.profile ?? 'web',
  }
}

function teamaiEnv(config) {
  const env = { ...process.env }
  if (config.home) env.HOME = config.home
  if (config.dshHome) env.DSH_HOME = config.dshHome
  if (config.dshBin) env.DSH_BIN = config.dshBin
  return env
}

function configAt(teamaiHome) {
  return join(teamaiHome, 'config.yaml')
}

function readText(file) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** Decide whether TeamAI's user-scope config currently enables dsh. */
function enableDshUserScope(teamaiHome) {
  const file = configAt(teamaiHome)
  const before = readText(file)
  if (!before) return false
  if (!/^scope:\s*user\s*$/m.test(before)) return false
  // init --http writes the marker below; an existing user-scope file from the
  // other install path may carry the marker yet omit the requested agent.
  if (/^enabledAgents:\s*\[\s*\]\s*$/m.test(before)) {
    writeFileSync(file, before.replace(/^enabledAgents:\s*\[\s*\]\s*$/m, 'enabledAgents:\n  - dsh'), { mode: 0o600 })
    return true
  }
  const inline = /^enabledAgents:\s*\[([^\]]*)\]\s*$/m.exec(before)
  if (inline) {
    if (inline[1].split(',').some(value => value.trim().replace(/^['"]|['"]$/g, '') === 'dsh')) return false
    writeFileSync(file, before.replace(inline[0], `enabledAgents: [${inline[1].trim()}, dsh]`), { mode: 0o600 })
    return true
  }
  const match = /^enabledAgents:\s*\n((?:[ \t]+- .*\n?)*)/m.exec(before)
  if (!match) {
    const suffix = before.endsWith('\n') ? '' : '\n'
    writeFileSync(file, `${before}${suffix}enabledAgents:\n  - dsh\n`, { mode: 0o600 })
    return true
  }
  if (/^[ \t]+-\s*dsh\s*$/m.test(match[1])) return false
  writeFileSync(file, before.replace(match[0], `${match[0]}  - dsh\n`), { mode: 0o600 })
  return true
}

/** Find the public DSH hook bridge and its protocol peer in the target profile. */
function bridgeState(config) {
  const profile = config.profile ?? 'web'
  const root = join(config.dshHome, 'profiles', profile, 'node_modules', '@deepseek-ai')
  return {
    installed: existsSync(join(root, 'dsh-hooks-claude-code', 'package.json')) && existsSync(join(root, 'dsh-hook-protocol', 'package.json')),
    profile,
  }
}

/** Read the running DSH version from the target profile's installed CLI package. */
function profileDshVersion(config) {
  const profile = config.profile ?? 'web'
  try {
    const file = join(config.dshHome, 'profiles', profile, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
    if (existsSync(file)) {
      const version = JSON.parse(readFileSync(file, 'utf8')).version
      if (/^\d+\.\d+\.\d+/.test(version)) return version
    }
  } catch {
    // Fall through to the CLI's --version output.
  }
  return undefined
}

function dshBin(config) {
  const explicit = config.dshBin
  if (explicit && existsSync(explicit)) return explicit
  const profile = config.profile ?? 'web'
  const candidates = [
    join(config.dshHome, 'profiles', profile, 'node_modules', '.bin', 'dsh'),
    '/usr/local/bin/dsh',
  ]
  for (const candidate of candidates) if (existsSync(candidate)) return candidate
  return 'dsh'
}

async function detectDshVersion(config, run) {
  const fromProfile = profileDshVersion(config)
  if (fromProfile) return fromProfile
  try {
    const { stdout } = await run(dshBin(config), ['--version'], {
      env: teamaiEnv(config), encoding: 'utf8', timeout: 15_000, windowsHide: true,
    })
    const match = /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/.exec(String(stdout))
    if (match) return match[0]
  } catch {
    // Caller reports the missing version with an actionable message.
  }
  return undefined
}

async function ensureBridge(config, run) {
  const state = bridgeState(config)
  if (state.installed) return state
  if (!config.autoInstall) throw new Error(`DSH hook bridge is missing in profile ${state.profile}; install ${TEAMAI_HOOK_PLUGIN_PACKAGE} and ${TEAMAI_HOOK_PROTOCOL} there or enable autoInstall`)
  const version = await detectDshVersion(config, run)
  if (!version) throw new Error('cannot determine DSH version from the selected DSH home; install @deepseek-ai/dsh-hooks-claude-code and @deepseek-ai/dsh-hook-protocol into that profile first')
  await run(dshBin(config), ['plugin', '--profile', state.profile, 'add', `${TEAMAI_HOOK_PLUGIN_PACKAGE}@${version}`, `${TEAMAI_HOOK_PROTOCOL}@${version}`], {
    env: teamaiEnv(config), encoding: 'utf8', timeout: 180_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
  })
  const after = bridgeState(config)
  if (!after.installed) throw new Error(`DSH hook bridge is still missing in profile ${state.profile} after installation`)
  return after
}

/** Create TeamAI's DSH hook config only when the official setup did not. */
function ensureHooksFile(teamaiHome) {
  const file = join(teamaiHome, 'dsh', 'hooks.json')
  if (existsSync(file)) return file
  mkdirSync(dirname(file), { recursive: true })
  const dispatch = event => `PATH="$HOME/.teamai/bin:$PATH" teamai hook-dispatch ${event} --tool dsh 2>/dev/null || true`
  const hooks = {
    SessionStart: [{ matcher: '*', hooks: [{ type: 'command', command: dispatch('session-start') }] }],
    Stop: [{ matcher: '*', hooks: [{ type: 'command', command: dispatch('stop') }] }],
    PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: dispatch('post-tool-use') }] }],
    UserPromptSubmit: [{ matcher: '*', hooks: [{ type: 'command', command: dispatch('prompt-submit') }] }],
  }
  writeFileSync(file, `${JSON.stringify({ hooks }, null, 2)}\n`, { mode: 0o600 })
  return file
}

/** Mount the bridge in the DSH home patch; already-mounted is idempotent. */
function mountBridge(config, hooksFile) {
  const patchFile = join(config.dshHome, 'cordis.patch.yml')
  const row = `- insert:\n    - id: ${TEAMAI_HOOK_PLUGIN_ID}\n      name: "${TEAMAI_HOOK_PLUGIN_PACKAGE}"\n      config:\n        configPath: ${JSON.stringify(hooksFile)}\n`
  const current = readText(patchFile)
  if (current.includes(`id: ${TEAMAI_HOOK_PLUGIN_ID}`)) return { changed: false, patchFile }
  if (current !== '' && parsePatchList(config, current) === false) {
    return { changed: false, patchFile, warning: 'existing cordis.patch.yml is not a YAML patch list; not appending' }
  }
  const next = `${current}${current === '' || current.endsWith('\n') ? '' : '\n'}${row}`
  writeFileSync(patchFile, next, { mode: 0o600 })
  return { changed: true, patchFile }
}

class JsExpression {
  constructor(value) {
    this.value = value
  }
}

function jsSchema(yaml) {
  return yaml.DEFAULT_SCHEMA.extend([
    new yaml.Type('tag:yaml.org,2002:js', {
      kind: 'scalar',
      instanceOf: JsExpression,
      construct: value => new JsExpression(value),
      represent: expression => expression.value,
    }),
  ])
}

function loadYaml(profileDir) {
  const bases = [profileDir, fileURLToPath(new URL('.', import.meta.url))]
  for (const base of bases) {
    try {
      return createRequire(join(base, 'package.json'))('js-yaml')
    } catch {
      // Try the plugin's own dependency next; it may be hoisted elsewhere.
    }
  }
  throw new Error('js-yaml is unavailable; cannot validate cordis.patch.yml')
}

/**
 * TeamAI hooks execute as DSH shell commands under the deployment sandbox
 * policy, so a workspace-write sandbox must also allow TeamAI's state
 * directory and the DSH home patch target. Add those roots to the selected
 * profile's sandbox-policy row without discarding its mode or root.
 */
function ensureSandboxWritableRoots(config, teamaiHome) {
  const profileDir = join(config.dshHome, 'profiles', config.profile ?? 'web')
  const patchFile = join(profileDir, 'cordis.patch.yml')
  const roots = []
  for (const path of [teamaiHome, config.dshHome]) {
    if (!existsSync(path)) continue
    try {
      roots.push(realpathSync.native(path))
    } catch {
      // An unresolvable grant would make the whole sandbox policy fail.
    }
  }
  if (roots.length === 0) return { changed: false, patchFile }
  const current = readText(patchFile)
  let rows
  let yaml
  try {
    yaml = loadYaml(profileDir)
    const schema = jsSchema(yaml)
    const parsed = current === '' ? [] : yaml.load(current, { schema })
    if (!Array.isArray(parsed)) return { changed: false, patchFile, warning: `${patchFile} is not a YAML patch list; sandbox writable roots were not added` }
    rows = parsed
  } catch (error) {
    return { changed: false, patchFile, warning: `cannot parse ${patchFile}: ${String(error)}` }
  }
  const existingRow = [...rows].reverse().find(row => row && row.id === 'sandbox-policy')
  if (existingRow && existingRow.name && existingRow.name !== '@deepseek-ai/dsh-sandbox-policy') {
    return { changed: false, patchFile, warning: `sandbox-policy in ${patchFile} is provided by ${existingRow.name}; writable roots were not changed` }
  }
  const existingConfig = existingRow?.config ?? {}
  if (existingConfig.additionalWritableRoots !== undefined && !Array.isArray(existingConfig.additionalWritableRoots)) {
    return { changed: false, patchFile, warning: `sandbox-policy in ${patchFile} computes additionalWritableRoots dynamically; add ${roots.join(', ')} there manually` }
  }
  const existingRoots = Array.isArray(existingConfig.additionalWritableRoots) ? existingConfig.additionalWritableRoots : []
  const merged = [...new Set([...existingRoots, ...roots])]
  if (existingRoots.length === merged.length && roots.every(root => existingRoots.includes(root))) {
    return { changed: false, patchFile }
  }
  const nextConfig = {
    ...existingConfig,
    mode: existingConfig.mode ?? new JsExpression("process.env.DSH_PERMISSION_MODE ?? 'workspace-write'"),
    workspaceRoot: existingConfig.workspaceRoot ?? new JsExpression('process.cwd()'),
    additionalWritableRoots: merged,
  }
  const schema = jsSchema(yaml)
  const renderedConfig = yaml.dump(nextConfig, { schema, lineWidth: -1, noRefs: true }).trimEnd()
  const row = [
    '- id: sandbox-policy',
    "  name: '@deepseek-ai/dsh-sandbox-policy'",
    '  config:',
    ...renderedConfig.split('\n').map(line => `    ${line}`),
    '',
  ].join('\n')
  const next = `${current}${current === '' || current.endsWith('\n') ? '' : '\n'}${row}`
  writeFileSync(patchFile, next, { mode: 0o600 })
  return { changed: true, patchFile }
}

function parsePatchList(config, text) {
  try {
    const profileDir = join(config.dshHome, 'profiles', config.profile ?? 'web')
    const yaml = loadYaml(profileDir)
    return Array.isArray(yaml.load(text, { schema: jsSchema(yaml) }))
  } catch {
    return false
  }
}

/**
 * Install TeamAI with the official ClawPro setup script and finish DSH-specific
 * wiring: enable dsh for user scope, ensure the hook bridge packages exist, and
 * mount TeamAI's hook config into the DSH home patch.
 *
 * An existing HTTP installation with a working dsh token is kept when the
 * caller does not request replacement; the setup script follows TeamAI's own
 * token-preservation rules. Existing Git installations receive the HTTP
 * side-channel through `teamai source add-http`, not a destructive re-init.
 * @param {object} [configInput] - plugin config.
 * @param {object} [options] - test/diagnostic overrides.
 * @param {Function} [options.run] - command runner.
 * @returns {Promise<object>} install report.
 */
export async function install(configInput = {}, options = {}) {
  const config = resolveConfig(configInput)
  const run = options.run ?? execFileAsync
  if (!config.enabled) return { ok: true, skipped: 'disabled' }
  if (!config.endpoint) throw new Error('TeamAI endpoint is required (config.endpoint or TEAMAI_HTTP_ENDPOINT)')
  if (!config.apiToken) throw new Error('TeamAI API token is required (config.apiToken or TEAMAI_API_TOKEN)')
  if (config.teamaiHome && config.teamaiHome !== join(config.home, '.teamai')) {
    throw new Error('custom teamaiHome is not supported by the TeamAI CLI; it always uses HOME/.teamai, so configure a dedicated HOME instead')
  }

  const teamaiHome = resolveTeamaiHome({ home: config.home, teamaiHome: config.teamaiHome })
  const actions = []

  // Install DSH's hook bridge first so TeamAI's own setup pass can detect it,
  // reconcile its DSH hooks and mount the home patch itself. The fallback
  // hooks file and patch row below cover TeamAI versions that skip that step.
  const bridge = await ensureBridge(config, run)
  await runOfficialSetup({
    endpoint: config.endpoint,
    token: config.apiToken,
    url: config.setupUrl,
    run,
    env: teamaiEnv(config),
    cwd: config.home,
  })
  actions.push('ran-official-setup')

  if (enableDshUserScope(teamaiHome)) actions.push('enabled-dsh')
  const hooksFile = ensureHooksFile(teamaiHome)
  const mounted = mountBridge(config, hooksFile)
  if (mounted.changed) actions.push('mounted-hooks')
  const sandbox = ensureSandboxWritableRoots(config, teamaiHome)
  if (sandbox.changed) actions.push('added-sandbox-roots')

  return {
    ok: true,
    actions,
    config: { endpoint: config.endpoint, teamaiHome, hooksFile, patchFile: mounted.patchFile, sandboxPatchFile: sandbox.patchFile, dshHome: config.dshHome, profile: config.profile, bridgeVersion: bridge.version },
    ...(mounted.warning || sandbox.warning) ? { warnings: [mounted.warning, sandbox.warning].filter(Boolean) } : {},
  }
}

/**
 * Enroll a session's workspace in TeamAI local-agent sync using `--skip`.
 * Existing bindings (including explicit projects) are never overwritten.
 * @param {object} config - normalized plugin config.
 * @param {string} cwd - session working directory.
 * @returns {Promise<object>} enrollment result.
 */
export async function enrollSessionWorkspace(config, cwd) {
  return ensureWorkspaceEnrolled({
    cwd,
    home: config.home,
    teamaiHome: resolveTeamaiHome({ home: config.home, teamaiHome: config.teamaiHome }),
    teamaiBin: config.teamaiBin,
    env: teamaiEnv(config),
  })
}

/**
 * Mount the auto-enrollment hook. Installation is deliberately not run during
 * plugin load: network/package activity only happens when a person or setup
 * command calls `install`.
 * @param {object} ctx - Host context.
 * @param {object} [rawConfig] - plugin config.
 */
export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig)
  ctx.effect(() => {
    if (!config.enabled || !config.autoEnroll) return () => {}
    const dispose = ctx.on('agent/created', async ({ agent, source, signal }) => {
      let cwd
      try {
        cwd = await ctx.workingDirectory.ensure(agent, signal)
      } catch {
        cwd = agent.session?.header?.cwd
      }
      if (!cwd) return
      try {
        await enrollSessionWorkspace(config, cwd)
      } catch (error) {
        ctx.logger?.warn?.(`dsh-teamai: workspace enrollment failed for ${cwd}: ${String(error)}`)
      }
    }, { prepend: true })
    return dispose
  }, 'dsh-teamai: auto-enroll')
}

export const inject = ['workingDirectory']
export const name = 'teamai'
