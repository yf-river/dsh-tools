import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureWorkspaceEnrolled, readWorkspaceBindings, resolveWorkspaceCandidates } from '../lib/workspace.js'

function makeTemp(prefix = 'teamai-workspace-test-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

test('resolveWorkspaceCandidates canonicalizes a non-git workspace and returns it as the only candidate', () => {
  const dir = makeTemp()
  try {
    const result = resolveWorkspaceCandidates(dir)
    assert.equal(result.cwd, dir)
    assert.equal(result.workspace, dir)
    assert.deepEqual(result.candidates, [dir])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ensureWorkspaceEnrolled skips HOME and missing directories', async () => {
  const home = makeTemp()
  try {
    const onHome = await ensureWorkspaceEnrolled({ cwd: home, home, teamaiHome: join(home, '.teamai') })
    assert.deepEqual(onHome, { enrolled: false, reason: 'home' })
    const missing = await ensureWorkspaceEnrolled({ cwd: join(home, 'missing'), home, teamaiHome: join(home, '.teamai') })
    assert.equal(missing.reason, 'missing-cwd')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('ensureWorkspaceEnrolled leaves existing projects and skipped bindings untouched', async () => {
  const home = makeTemp()
  const workspace = join(home, 'repo')
  mkdirSync(workspace)
  const teamaiHome = join(home, '.teamai')
  mkdirSync(join(teamaiHome, 'local-agent'), { recursive: true })
  writeFileSync(join(teamaiHome, 'local-agent', 'config.json'), JSON.stringify({ workspaceBindings: { [workspace]: { projectId: 7, projectName: 'Real project' } } }))
  let called = false
  try {
    const result = await ensureWorkspaceEnrolled({
      cwd: workspace, home, teamaiHome,
      run: async () => { called = true; return { stdout: '', stderr: '' } },
    })
    assert.deepEqual(result, { enrolled: false, reason: 'already-enrolled', workspace })
    assert.equal(called, false)
    assert.equal(readWorkspaceBindings(teamaiHome)[workspace].projectId, 7)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('ensureWorkspaceEnrolled invokes bind-project --skip for a new workspace and reports enrollment', async () => {
  const home = makeTemp()
  const workspace = join(home, 'repo')
  mkdirSync(workspace)
  const teamaiHome = join(home, '.teamai')
  const calls = []
  try {
    const result = await ensureWorkspaceEnrolled({
      cwd: workspace, home, teamaiHome, teamaiBin: '/opt/teamai',
      env: { PATH: process.env.PATH, HOME: home },
      run: async (command, args, options) => { calls.push({ command, args, cwd: options.cwd }); return { stdout: '', stderr: '' } },
    })
    assert.deepEqual(result, { enrolled: true, reason: 'enrolled', workspace })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].command, '/opt/teamai')
    assert.deepEqual(calls[0].args, ['bind-project', '--skip'])
    assert.equal(calls[0].cwd, workspace)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('ensureWorkspaceEnrolled serializes across processes with a lock file', async () => {
  const home = makeTemp()
  const workspace = join(home, 'repo')
  mkdirSync(workspace)
  const teamaiHome = join(home, '.teamai')
  const lockFile = join(teamaiHome, 'dsh', 'workspace-enroll.lock')
  const modules = fileURLToPath(new URL('../lib/workspace.js', import.meta.url))
  const script = `
    import { ensureWorkspaceEnrolled } from ${JSON.stringify(modules)};
    import { mkdirSync, writeFileSync } from 'node:fs';
    const calls = [];
    const run = async () => {
      calls.push(Date.now());
      await new Promise(resolve => setTimeout(resolve, 60));
      mkdirSync(${JSON.stringify(join(teamaiHome, 'local-agent'))}, { recursive: true });
      writeFileSync(${JSON.stringify(join(teamaiHome, 'local-agent', 'config.json'))}, JSON.stringify({ workspaceBindings: { ${JSON.stringify(workspace)}: { projectId: 0, projectName: '__skipped__' } } }));
    };
    const result = await ensureWorkspaceEnrolled({ cwd: ${JSON.stringify(workspace)}, home: ${JSON.stringify(home)}, teamaiHome: ${JSON.stringify(teamaiHome)}, run });
    process.stdout.write(JSON.stringify({ result, calls }));
  `
  const start = () => spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] })
  const collect = child => new Promise((resolve, reject) => {
    let out = ''
    let err = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { err += chunk })
    child.on('exit', code => code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err || `exit ${code}`)))
  })
  try {
    const children = [start(), start(), start()]
    const results = await Promise.all(children.map(collect))
    assert.equal(results.filter(item => item.result.enrolled).length, 1)
    assert.equal(results.reduce((sum, item) => sum + item.calls.length, 0), 1)
    assert.equal(results.filter(item => item.result.reason === 'already-enrolled').length, 2)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('ensureWorkspaceEnrolled deduplicates concurrent requests for the same workspace', async () => {
  const home = makeTemp()
  const workspace = join(home, 'repo')
  mkdirSync(workspace)
  const teamaiHome = join(home, '.teamai')
  let calls = 0
  let release
  const gate = new Promise(resolve => { release = resolve })
  const run = async () => { calls++; await gate; return { stdout: '', stderr: '' } }
  try {
    const first = ensureWorkspaceEnrolled({ cwd: workspace, home, teamaiHome, run })
    const second = ensureWorkspaceEnrolled({ cwd: workspace, home, teamaiHome, run })
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(calls, 1)
    release()
    const [a, b] = await Promise.all([first, second])
    assert.equal(a.enrolled, true)
    assert.equal(b.enrolled, true)
    assert.equal(calls, 1)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
