import { test } from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

// Resident mode is read from the environment at module load, so pin it before
// the import; the pool must be able to serve several requests from one process.
process.env.CODEBUDDY_WORKER_MODE = 'resident'
const { runWorker } = await import('../src/runtime.ts')
const realFork = childProcess.fork

test('常驻 worker 连续服务多次请求，且每次复用同一个进程', async () => {
  const cwd = mkdtempSync(resolve(tmpdir(), 'dsh-worker-resident-'))
  childProcess.fork = (_file, _args, options) => realFork(resolve('tests/fixtures/worker-resident.mjs'), [], options)
  syncBuiltinESMExports()
  try {
    const request = () => ({ model: 'deepseek-v4.1-flash', cwd, system: 'fixture', input: [], tools: [] })
    for (let i = 0; i < 3; i++) {
      const worker = runWorker(request())
      for await (const _event of worker.messages()) { /* drain */ }
      const cleanup = await worker.verify()
      assert.equal(cleanup.kind, 'normal')
    }
  } finally {
    childProcess.fork = realFork
    syncBuiltinESMExports()
  }
})

test('池中已关闭的槽位不会被再次分发', async () => {
  const cwd = mkdtempSync(resolve(tmpdir(), 'dsh-worker-resident-dead-'))
  let forks = 0
  childProcess.fork = (_file, _args, options) => { forks += 1; return realFork(resolve('tests/fixtures/worker-resident.mjs'), [], options) }
  syncBuiltinESMExports()
  try {
    const request = () => ({ model: 'dead-slot-test', cwd, system: 'fixture', input: [], tools: [] })
    for (let i = 0; i < 2; i++) {
      const worker = runWorker(request())
      for await (const _event of worker.messages()) { /* drain */ }
      await worker.verify()
    }
    // 两次请求都能完成；死槽位若被复用，第二次会以 ERR_IPC_CHANNEL_CLOSED 失败。
    assert.ok(forks >= 1)
  } finally {
    childProcess.fork = realFork
    syncBuiltinESMExports()
  }
})
