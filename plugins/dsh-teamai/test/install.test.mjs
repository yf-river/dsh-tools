import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { install, resolveConfig } from '../index.js'

function fakeDshHome() {
  const home = mkdtempSync(join(tmpdir(), 'dsh-teamai-install-'))
  const profile = join(home, '.dsh', 'profiles', 'web', 'node_modules', '@deepseek-ai')
  for (const pkg of ['dsh-hooks-claude-code', 'dsh-hook-protocol', 'dsh']) {
    mkdirSync(join(profile, pkg), { recursive: true })
  }
  writeFileSync(join(profile, 'dsh-hooks-claude-code', 'package.json'), '{}')
  writeFileSync(join(profile, 'dsh-hook-protocol', 'package.json'), '{}')
  writeFileSync(join(profile, 'dsh', 'package.json'), JSON.stringify({ version: '1.2.3' }))
  return home
}

test('install runs the official setup once, enables dsh in user scope, and mounts hooks idempotently', async () => {
  const home = fakeDshHome()
  const teamaiHome = join(home, '.teamai')
  mkdirSync(teamaiHome, { recursive: true })
  writeFileSync(join(teamaiHome, 'config.yaml'), 'scope: user\nenabledAgents:\n  - codebuddy\n')
  const calls = []
  const run = async (cmd, args) => {
    calls.push([cmd, args])
    if (cmd === 'curl') {
      const out = args[args.indexOf('-o') + 1]
      writeFileSync(out, "```bash\nPKG_SPEC=\"teamai-cli\"\nteamai init --http fake\nAPI_TOKEN=\"<x>\"\nENDPOINT=\"<x>\"\nTOOL=\"<x>\"\nTEAMAI_NONINTERACTIVE=1 teamai bind-project || true\n```\n")
      return { stdout: '' }
    }
    if (cmd === 'bash') return { stdout: 'mock setup' }
    throw new Error(`unexpected command ${cmd}`)
  }
  try {
    const report = await install({
      endpoint: 'https://clawpro.example', apiToken: 'test-token', home, dshHome: join(home, '.dsh'), profile: 'web',
    }, { run })
    assert.equal(report.ok, true)
    assert.deepEqual(report.actions, ['ran-official-setup', 'enabled-dsh', 'mounted-hooks', 'added-sandbox-roots'])
    assert.match(readFileSync(join(teamaiHome, 'config.yaml'), 'utf8'), /- codebuddy\n  - dsh\n/)
    const patch = join(home, '.dsh', 'cordis.patch.yml')
    assert.equal(existsSync(patch), true)
    assert.match(readFileSync(patch, 'utf8'), /teamai-hooks-claude-code/)
    assert.equal(calls.length, 2)
    assert.equal(calls[0][0], 'curl')
    assert.equal(calls[1][0], 'bash')

    const second = await install({
      endpoint: 'https://clawpro.example', apiToken: 'test-token', home, dshHome: join(home, '.dsh'), profile: 'web',
    }, { run })
    assert.deepEqual(second.actions, ['ran-official-setup'])
    assert.equal((readFileSync(patch, 'utf8').match(/id: teamai-hooks-claude-code/g) ?? []).length, 1)
    const sandboxPatch = readFileSync(join(home, '.dsh', 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
    assert.match(sandboxPatch, /id: sandbox-policy/)
    assert.match(sandboxPatch, /additionalWritableRoots:/)
    assert.match(sandboxPatch, new RegExp(teamaiHome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('install refuses to run without endpoint or token', async () => {
  const config = resolveConfig({ home: '/tmp/none', dshHome: '/tmp/none' })
  assert.equal(config.autoEnroll, true)
  await assert.rejects(() => install({ home: '/tmp/n', dshHome: '/tmp/n', endpoint: 'https://e' }), /token is required/i)
  await assert.rejects(() => install({ home: '/tmp/n', dshHome: '/tmp/n', apiToken: 't' }), /endpoint is required/i)
})
