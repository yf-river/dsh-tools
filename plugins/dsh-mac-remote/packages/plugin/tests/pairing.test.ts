import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { encodePairingCode, decodePairingCode, pairingClientPatch, pairedHostId, PAIRING_CODE_PREFIX } from '../src/pairing.js'
import { joinProfile, activeProfileName } from '../src/pairing-cli.js'
import { ensureCuaMcpProfile, parseCommandLine } from '../src/cua/profile.js'

const cleanup: string[] = []
afterEach(async () => { for (const dir of cleanup.splice(0)) await rm(dir, { recursive: true, force: true }) })

const hostInput = {
  sshTarget: 'root@9.134.129.162',
  sshPort: 36000,
  lanPort: 59290,
  accessToken: 'test-token-1234567890abcdef',
  identityFingerprint: 'a'.repeat(64),
  cuaEndpoint: 'http://127.0.0.1:18080/mcp',
  cuaServerName: 'mac_cua',
  hostId: 'host-1',
}

describe('pairing code', () => {
  it('round-trips the Host connection facts and defaults', () => {
    const code = encodePairingCode(hostInput)
    expect(code.startsWith(PAIRING_CODE_PREFIX)).toBe(true)
    expect(decodePairingCode(code)).toEqual({
      v: 1, ssh: 'root@9.134.129.162', sshPort: 36000, lanPort: 59290,
      token: 'test-token-1234567890abcdef', fp: 'a'.repeat(64), cuaPort: 18080, cuaName: 'mac_cua', hostId: 'host-1',
    })
  })
  it('rejects unknown prefixes, malformed payloads and invalid fields', () => {
    expect(() => decodePairingCode('nope')).toThrow('Invalid pairing code.')
    expect(() => decodePairingCode(PAIRING_CODE_PREFIX + 'not-json')).toThrow('Invalid pairing code.')
    const bad = JSON.parse(Buffer.from(encodePairingCode(hostInput).slice(PAIRING_CODE_PREFIX.length), 'base64url').toString())
    bad.ssh = 'user@host -oProxyCommand=x'
    expect(() => decodePairingCode(PAIRING_CODE_PREFIX + Buffer.from(JSON.stringify(bad)).toString('base64url'))).toThrow('Invalid pairing code.')
    expect(() => encodePairingCode({ ...hostInput, accessToken: 'short' })).toThrow()
  })
  it('produces a client patch that keeps loopback forwarding and the paired host', () => {
    const payload = decodePairingCode(encodePairingCode({ ...hostInput, name: 'Server 8080' }))
    const existing = [{ id: 'old', name: 'Old', host: '127.0.0.1', port: 1, accessToken: 'old-token-1234567890abcdef' }]
    expect(pairingClientPatch(payload, existing)).toEqual({
      role: 'client',
      lan: { enabled: false, hosts: [
        existing[0],
        { id: pairedHostId(payload), name: 'Server 8080', host: '127.0.0.1', port: 59290, accessToken: hostInput.accessToken, identityFingerprint: hostInput.identityFingerprint },
      ] },
      cua: { enabled: true, client: { sshTarget: 'root@9.134.129.162', sshPort: 36000, port: 18080, remotePort: 18080, forwardPort: 59290, localForwardPort: 59290 } },
    })
    // Re-pairing replaces the same entry instead of duplicating it.
    const again = pairingClientPatch(payload, [pairingClientPatch(payload, existing).lan.hosts[1]!])
    expect(again.lan.hosts).toHaveLength(1)
  })
})

describe('cua-mcp profile and command line', () => {
  it('creates the cua-mcp profile manifest once and leaves an existing file alone', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsmr-home-'))
    cleanup.push(home)
    const first = await ensureCuaMcpProfile({ DSH_HOME: home })
    expect(first.created).toBe(true)
    const manifest = JSON.parse(await readFile(first.path, 'utf8'))
    expect(manifest.dsh.profile.bundles).toEqual(['@deepseek-ai/dsh-cua-mcp'])
    const second = await ensureCuaMcpProfile({ DSH_HOME: home })
    expect(second.created).toBe(false)
  })
  it('splits quoted command lines and rejects unbalanced quotes', () => {
    expect(parseCommandLine('/opt/homebrew/bin/dsh --profile cua-mcp')).toEqual(['/opt/homebrew/bin/dsh', '--profile', 'cua-mcp'])
    expect(parseCommandLine('node "/Applications/DSH Desktop.app/bin/dsh" --profile cua-mcp')).toEqual(['node', '/Applications/DSH Desktop.app/bin/dsh', '--profile', 'cua-mcp'])
    expect(() => parseCommandLine('dsh "unterminated')).toThrow()
  })
})

describe('join profile command', () => {
  async function fixture() {
    const home = await mkdtemp(join(tmpdir(), 'dsmr-join-'))
    cleanup.push(home)
    await mkdir(join(home, 'profiles', 'desktop'), { recursive: true })
    await writeFile(join(home, 'profiles', 'desktop', 'cordis.patch.yml'), [
      '- id: other-plugin',
      '  config:',
      '    keep: true',
      '- id: dsh-mac-remote',
      '  config:',
      '    enabled: true',
      '    role: host',
      '    lan:',
      '      enabled: true',
      '      port: 59290',
      '      accessToken: old-token-1234567890abcdef',
      '',
    ].join('\n'))
    const output: string[] = []
    const errors: string[] = []
    const options = { env: { DSH_HOME: home, PATH: process.env.PATH ?? '' }, stdout: { write: (v: string) => output.push(v) }, stderr: { write: (v: string) => errors.push(v) } }
    return { home, patch: join(home, 'profiles', 'desktop', 'cordis.patch.yml'), output, errors, options }
  }
  it('merges a pairing code into the profile patch and prepares cua-mcp', async () => {
    const test = await fixture()
    const code = encodePairingCode(hostInput)
    expect(await joinProfile(code, 'desktop', test.options)).toBe(0)
    const text = await readFile(test.patch, 'utf8')
    expect(text).toContain('id: other-plugin')
    expect(text).toContain('keep: true')
    expect(text).toContain('role: client')
    expect(text).toContain('forwardPort: 59290')
    expect(text).toContain('sshTarget: root@9.134.129.162')
    expect(text).toContain('identityFingerprint: ' + 'a'.repeat(64))
    expect(text).not.toContain('host: host-1')
    expect(await readFile(join(test.home, 'profiles', 'cua-mcp', 'package.json'), 'utf8')).toContain('dsh-cua-mcp')
    expect(test.output.join('')).toContain('Paired with root@9.134.129.162')
    // Running join again updates the same row instead of appending another.
    expect(await joinProfile(code, 'desktop', test.options)).toBe(0)
    const again = await readFile(test.patch, 'utf8')
    expect(again.match(/id: dsh-mac-remote/g)).toHaveLength(1)
    expect(again.match(/id: other-plugin/g)).toHaveLength(1)
  })
  it('reports a malformed code without touching the patch', async () => {
    const test = await fixture()
    const before = await readFile(test.patch, 'utf8')
    expect(await joinProfile('bogus', 'desktop', test.options)).toBe(2)
    expect(test.errors.join('')).toContain('Invalid pairing code.')
    expect(await readFile(test.patch, 'utf8')).toBe(before)
  })
  it('finds the active profile from env or argv', () => {
    expect(activeProfileName({ DSH_PROFILE: 'desktop' }, [])).toBe('desktop')
    expect(activeProfileName({}, ['node', 'dsh', '--profile', 'web'])).toBe('web')
    expect(activeProfileName({}, ['node', 'dsh', '--profile=work'])).toBe('work')
    expect(activeProfileName({}, ['node', 'dsh'])).toBeUndefined()
  })
})
