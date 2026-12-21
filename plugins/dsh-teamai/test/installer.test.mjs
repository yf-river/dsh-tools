import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extractMainScript, prepareScript, runOfficialSetup } from '../lib/installer.js'

const SAMPLE = '# Title\n\n```bash\nPKG_SPEC="teamai-cli"\nAPI_TOKEN="<fill>"\nENDPOINT="<fill>"\nTOOL="<fill>"\necho teamai init --http fake\nTEAMAI_NONINTERACTIVE=1 teamai bind-project || true\n```\n\n```powershell\nWrite-Host no\n```\n'

test('extractMainScript takes only the macOS/Linux bash block', () => {
  const script = extractMainScript(SAMPLE)
  assert.match(script, /teamai-cli/)
  assert.doesNotMatch(script, /Write-Host/)
  assert.throws(() => extractMainScript('# no code'), /bash block/)
  assert.throws(() => extractMainScript('```bash\necho hi\n```'), /main installer/)
})

test('extractMainScript normalizes CRLF line endings from the hosted setup file', () => {
  const script = extractMainScript(SAMPLE.replace(/\n/g, '\r\n'))
  assert.doesNotMatch(script, /\r/)
  assert.match(script, /^TOOL="<fill>"$/m)
})

test('prepareScript replaces the three placeholders with environment references', () => {
  const script = prepareScript(extractMainScript(SAMPLE))
  assert.match(script, /^API_TOKEN="\$TEAMAI_API_TOKEN"$/m)
  assert.match(script, /^ENDPOINT="\$TEAMAI_HTTP_ENDPOINT"$/m)
  assert.match(script, /^TOOL="dsh"$/m)
  assert.match(script, /^: # workspace enrollment is handled by dsh-teamai$/m)
  assert.doesNotMatch(script, /^TEAMAI_NONINTERACTIVE=1 teamai bind-project/m)
  assert.doesNotMatch(script, /<fill>|<api key>|<团队后端/)
})

test('runOfficialSetup downloads with curl and passes secrets only in the child environment', async () => {
  const calls = []
  const run = async (command, args, options) => {
    calls.push({ command, args, env: options.env, cwd: options.cwd })
    if (command === 'curl') {
      const out = args[args.indexOf('-o') + 1]
      writeFileSync(out, SAMPLE)
      return { stdout: '', stderr: '' }
    }
    if (command === 'bash') {
      const file = args[0]
      const content = readFileSync(file, 'utf8')
      calls.file = { content, mode: readFileSync(file).length }
      return { stdout: 'setup OK', stderr: '' }
    }
    throw new Error(`unexpected command ${command}`)
  }
  const home = mkdtempSync(join(tmpdir(), 'teamai-installer-test-'))
  try {
    const result = await runOfficialSetup({
      endpoint: 'https://clawpro.example', token: 'sk-secret-value', run, cwd: home,
      env: { PATH: '/usr/bin', HOME: home },
    })
    assert.equal(result.script, 'main-bash-block')
    assert.equal(calls.length, 2)
    assert.equal(calls[0].command, 'curl')
    assert.equal(calls[0].args.some(arg => /^https:\/\/clawpro-/.test(arg)), true)
    assert.equal(calls[1].command, 'bash')
    assert.equal(calls[1].env.TEAMAI_API_TOKEN, 'sk-secret-value')
    assert.equal(calls[1].env.TEAMAI_HTTP_ENDPOINT, 'https://clawpro.example')
    assert.equal(calls[1].cwd, home)
    assert.doesNotMatch(calls.file.content, /sk-secret-value|https:\/\/clawpro\.example/)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
