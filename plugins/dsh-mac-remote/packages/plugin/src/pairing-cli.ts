import { readFile, writeFile, chmod } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { parseDocument, isSeq, type YAMLMap } from 'yaml'
import { decodePairingCode, pairedHostId, type PairingPayload } from './pairing.js'
import { ensureCuaMcpProfile, dshHomeDirectory } from './cua/profile.js'

export interface JoinOptions {
  env?: NodeJS.ProcessEnv
  stdout: { write(value: string): unknown }
  stderr: { write(value: string): unknown }
}

const JS_TAG = { tag: 'tag:yaml.org,2002:js', resolve: (source: string) => source }
const PLUGIN_ROW_ID = 'dsh-mac-remote'

/** Locate the dsh executable on PATH; returns undefined when not found. */
function discoverDshCommand(): string | undefined {
  try {
    const output = execFileSync('which', ['dsh'], { encoding: 'utf8' }).trim().split('\n')[0]?.trim()
    return output !== undefined && output !== '' ? output : undefined
  } catch {
    return undefined
  }
}

/** Best-effort active profile name from DSH_PROFILE or the process CLI arguments. */
export function activeProfileName(env: NodeJS.ProcessEnv = process.env, argv: readonly string[] = process.argv): string | undefined {
  if (env.DSH_PROFILE) return env.DSH_PROFILE
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--profile') return argv[index + 1]
    if (argv[index]?.startsWith('--profile=')) return argv[index]!.slice('--profile='.length)
  }
  return undefined
}

/** Merge a pairing code into the profile's cordis.patch.yml and prepare cua-mcp. */
export async function joinProfile(code: string, profile: string, options: JoinOptions): Promise<number> {
  const env = options.env ?? process.env
  let payload: PairingPayload
  try { payload = decodePairingCode(code) } catch (error) {
    options.stderr.write(`${error instanceof Error ? error.message : 'Invalid pairing code.'}\n`)
    return 2
  }
  const profileDirectory = join(dshHomeDirectory(env), 'profiles', profile)
  const patchPath = join(profileDirectory, 'cordis.patch.yml')
  let source = ''
  try { source = await readFile(patchPath, 'utf8') } catch { /* new profile patch */ }
  const document = parseDocument(source, { customTags: [JS_TAG] })
  if (document.errors.length > 0) {
    options.stderr.write(`Cannot parse ${patchPath}; fix it or pass --patch with a new path.\n`)
    return 1
  }
  if (!isSeq(document.contents) && document.contents !== null && document.toString().trim() !== '') {
    options.stderr.write(`Unexpected patch structure in ${patchPath}: expected a YAML list.\n`)
    return 1
  }
  if (!isSeq(document.contents)) document.contents = document.createNode([]) as never
  const list = document.contents as { items: unknown[] }
  let row: YAMLMap | undefined
  for (const item of list.items) {
    if (typeof item === 'object' && item !== null && 'get' in item && (item as YAMLMap).get('id') === PLUGIN_ROW_ID) { row = item as YAMLMap; break }
  }
  if (row === undefined) {
    list.items.push(document.createNode({ id: PLUGIN_ROW_ID, config: {} }))
    row = list.items.at(-1) as YAMLMap
  }
  const existing = (row.get('config', true) as { toJSON?: () => unknown } | undefined)?.toJSON?.() as { lan?: { hosts?: unknown[] }; cua?: { client?: Record<string, unknown> } } | undefined
  const existingHosts = (existing?.lan?.hosts ?? []).filter((host): host is Record<string, unknown> => typeof host === 'object' && host !== null)
  const hostId = pairedHostId(payload)
  const hostEntry = { id: hostId, name: payload.name ?? payload.ssh, host: '127.0.0.1', port: payload.lanPort, accessToken: payload.token, identityFingerprint: payload.fp }
  const hosts = [...existingHosts.filter(host => host.id !== hostId), hostEntry]
  const dshCommand = discoverDshCommand() ?? (existing?.cua?.client?.dshCommand as string | undefined) ?? 'dsh --profile cua-mcp'
  const config = {
    ...existing,
    enabled: true,
    role: 'client',
    lan: { enabled: false, hosts },
    cua: {
      enabled: true,
      client: {
        ...(existing?.cua?.client ?? {}),
        sshTarget: payload.ssh,
        sshPort: payload.sshPort,
        port: payload.cuaPort,
        remotePort: payload.cuaPort,
        forwardPort: payload.lanPort,
        localForwardPort: payload.lanPort,
        dshCommand: dshCommand.includes('--profile') ? dshCommand : `${dshCommand} --profile cua-mcp`,
      },
    },
  }
  row.set('config', document.createNode(config) as never)
  await writeFile(patchPath, document.toString(), 'utf8')
  await chmod(patchPath, 0o600).catch(() => undefined)
  const profileFile = await ensureCuaMcpProfile(env)
  const cuaRow = config.cua.client
  options.stdout.write(`Paired with ${payload.ssh} (SSH port ${payload.sshPort}).\n`)
  options.stdout.write(`Updated ${patchPath}: client role, saved Host ${hostId}, LAN forward 127.0.0.1:${payload.lanPort} -> 127.0.0.1:${payload.lanPort}, CUA reverse 127.0.0.1:${payload.cuaPort}.\n`)
  options.stdout.write(`cua-mcp profile ${profileFile.created ? 'created' : 'already present'}: ${profileFile.path}\n`)
  options.stdout.write(`dsh command: ${cuaRow.dshCommand}\n`)
  options.stdout.write('Restart DSH Desktop, open Remote DSH, connect to the saved Host, and grant DSH Computer Use.app Accessibility and Screen Recording.\n')
  options.stdout.write('If needed, warm the SSH host key once: ssh -p ' + payload.sshPort + ' ' + payload.ssh + ' true\n')
  return 0
}

