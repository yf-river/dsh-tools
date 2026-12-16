import test from 'node:test'
import assert from 'node:assert/strict'

import {
  cgroupPathOf,
  createMemoryMonitor,
  heapLimit,
  parseMemoryStat,
  resolveMonitorConfig,
  statusFor,
} from '../sampler.js'

const MiB = 1024 * 1024

const quietLogger = { info() {}, warn() {} }

function fakeHeap(usedMiB, limitMiB = 8192, rssMiB = usedMiB + 512) {
  return {
    heapUsedBytes: usedMiB * MiB,
    heapTotalBytes: limitMiB * MiB,
    heapLimitBytes: limitMiB * MiB,
    rssBytes: rssMiB * MiB,
    externalBytes: 20 * MiB,
  }
}

test('config defaults and validation', () => {
  const defaults = resolveMonitorConfig({})
  assert.equal(defaults.enabled, true)
  assert.equal(defaults.intervalMs, 60000)
  assert.equal(defaults.historySize, 120)
  assert.equal(defaults.heapWarnRatio, 0.75)
  assert.equal(defaults.heapCriticalRatio, 0.9)

  assert.throws(() => resolveMonitorConfig({ enabled: 'yes' }), /enabled/)
  assert.throws(() => resolveMonitorConfig({ intervalMs: 10 }), /intervalMs/)
  assert.throws(() => resolveMonitorConfig({ historySize: 0 }), /historySize/)
  assert.throws(() => resolveMonitorConfig({ heapWarnRatio: 0.95, heapCriticalRatio: 0.5 }), /heapCriticalRatio/)
})

test('status thresholds are inclusive and ordered', () => {
  const config = { heapWarnRatio: 0.75, heapCriticalRatio: 0.9 }
  assert.equal(statusFor({ heapUsedBytes: 7 * MiB, heapLimitBytes: 10 * MiB }, config), 'ok')
  assert.equal(statusFor({ heapUsedBytes: 7.5 * MiB, heapLimitBytes: 10 * MiB }, config), 'warn')
  assert.equal(statusFor({ heapUsedBytes: 9 * MiB, heapLimitBytes: 10 * MiB }, config), 'critical')
  assert.equal(statusFor({ heapUsedBytes: 5 * MiB, heapLimitBytes: 0 }, config), 'ok')
})

test('cgroup path and memory.stat parsing', () => {
  assert.equal(cgroupPathOf('0::/system.slice/dsh-web.service\n'), '/sys/fs/cgroup/system.slice/dsh-web.service')
  assert.equal(cgroupPathOf('1:memory:/\n0::/\n'), '/sys/fs/cgroup')
  assert.equal(cgroupPathOf('1:memory:/\n'), undefined)

  const fields = parseMemoryStat('anon 100\nfile 200\ninactive_file 50\n\nbad line here\nbroken 7x\n')
  assert.deepEqual(fields, { anon: 100, file: 200, inactive_file: 50 })
})

test('sampling records heap, cgroup, children, and deltas', async () => {
  let clock = 1000
  let heapUsed = 100
  const monitor = createMemoryMonitor({
    now: () => { clock += 60000; return clock },
    readHeap: () => fakeHeap(heapUsed),
    readCgroup: async () => ({ path: '/sys/fs/cgroup/x', currentBytes: 5000 * MiB, peakBytes: 6000 * MiB, anonBytes: 4000 * MiB, fileBytes: 1000 * MiB }),
    readChildren: async () => ({ count: 3, rssBytes: 700 * MiB }),
    logger: quietLogger,
  })

  const first = await monitor.sample()
  assert.equal(first.heapUsedBytes, 100 * MiB)
  assert.equal(first.heapLimitBytes, 8192 * MiB)
  assert.equal(first.cgroupCurrentBytes, 5000 * MiB)
  assert.equal(first.childrenCount, 3)
  assert.equal(first.childrenRssBytes, 700 * MiB)
  assert.equal(first.status, 'ok')
  assert.equal(first.deltaHeapUsedBytes, 0)

  heapUsed = 130
  const second = await monitor.sample()
  assert.equal(second.deltaHeapUsedBytes, 30 * MiB)
  assert.equal(monitor.history().length, 2)
  assert.equal(monitor.latest().heapUsedBytes, 130 * MiB)
  monitor.dispose()
})

test('history is bounded and warn/critical transitions log once', async () => {
  const warnings = []
  let heapUsed = 10
  const monitor = createMemoryMonitor({
    readHeap: () => fakeHeap(heapUsed, 100),
    readCgroup: async () => ({}),
    readChildren: async () => ({ count: 0, rssBytes: 0 }),
    logger: { info: (message) => warnings.push(`info:${message}`), warn: (message) => warnings.push(`warn:${message}`) },
    config: { historySize: 2 },
  })

  await monitor.sample()
  heapUsed = 80
  await monitor.sample()
  await monitor.sample()
  assert.equal(monitor.history().length, 2)
  assert.equal(warnings.filter(line => line.startsWith('warn:')).length, 1)

  heapUsed = 95
  await monitor.sample()
  await monitor.sample()
  assert.equal(warnings.filter(line => line.startsWith('warn:')).length, 2)

  heapUsed = 10
  await monitor.sample()
  assert.equal(warnings.filter(line => line.startsWith('info:')).length, 1)
  monitor.dispose()
})

test('the heap limit is readable from V8 and matches the configured process limit', () => {
  const limit = heapLimit()
  assert.ok(limit > 100 * MiB, `expected a real heap limit, got ${String(limit)}`)
  assert.equal(limit, resolveHeapLimitForTest())
})

function resolveHeapLimitForTest() {
  return process.getBuiltinModule('v8').getHeapStatistics().heap_size_limit
}

test('snapshot reports config, latest, and history', async () => {
  const monitor = createMemoryMonitor({
    readHeap: () => fakeHeap(50),
    readCgroup: async () => ({}),
    readChildren: async () => ({ count: 1, rssBytes: 10 }),
    logger: quietLogger,
    config: { intervalMs: 5000 },
  })
  assert.deepEqual(monitor.snapshot().latest, null)
  await monitor.sample()
  const snapshot = monitor.snapshot()
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.config.intervalMs, 5000)
  assert.equal(snapshot.latest.heapUsedBytes, 50 * MiB)
  assert.equal(snapshot.history.length, 1)
  monitor.dispose()
})

test('start waits for readiness and dispose stops sampling', async () => {
  let ready
  let samples = 0
  const monitor = createMemoryMonitor({
    readHeap: () => { samples += 1; return fakeHeap(10) },
    readCgroup: async () => ({}),
    readChildren: async () => ({ count: 0, rssBytes: 0 }),
    logger: quietLogger,
    appReady: { onReady: (listener) => { ready = listener; return () => {} } },
    config: { intervalMs: 60000 },
  })
  monitor.start()
  assert.equal(typeof ready, 'function')
  assert.equal(samples, 0)
  ready()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(samples, 1)
  monitor.dispose()
})
