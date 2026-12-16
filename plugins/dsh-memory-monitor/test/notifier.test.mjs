import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createNotifier,
  formatAlert,
  resolveNotifyConfig,
} from '../notifier.js'

const MiB = 1024 * 1024
const GiB = 1024 * MiB

const quietLogger = { info() {}, warn() {} }

function sample(status, usedGiB = 1) {
  return {
    timestamp: 1797387324065,
    pid: 123,
    uptimeSeconds: 3600,
    heapUsedBytes: usedGiB * GiB,
    heapTotalBytes: 2 * GiB,
    heapLimitBytes: 8 * GiB,
    rssBytes: 2 * GiB,
    externalBytes: 20 * MiB,
    cgroupCurrentBytes: 10 * GiB,
    cgroupPeakBytes: 12 * GiB,
    childrenCount: 3,
    childrenRssBytes: 1 * GiB,
    status,
  }
}

test('notify config defaults and validation', () => {
  const off = resolveNotifyConfig(undefined)
  assert.equal(off.enabled, false)
  assert.equal(off.channel, 'wecom')
  assert.equal(off.cooldownMs, 30 * 60 * 1000)

  const wecom = resolveNotifyConfig({ enabled: true, channel: 'wecom', chatId: 'user-1' })
  assert.equal(wecom.enabled, true)
  assert.equal(wecom.chatId, 'user-1')

  assert.throws(() => resolveNotifyConfig({ channel: 'email' }), /channel/)
  assert.throws(() => resolveNotifyConfig({ enabled: true, channel: 'wecom' }), /chatId/)
  assert.throws(() => resolveNotifyConfig({ enabled: true, channel: 'command' }), /command/)
  assert.throws(() => resolveNotifyConfig({ cooldownMs: -1 }), /cooldownMs/)
})

test('alert text names the condition, the numbers, and the action', () => {
  const warn = formatAlert(sample('warn', 2), 'warn')
  assert.match(warn, /偏高/)
  assert.match(warn, /2\.00 GiB \/ 8\.00 GiB/)
  assert.match(warn, /25\.0%/)
  assert.match(warn, /服务总内存/)
  assert.match(warn, /子进程/)
  assert.match(warn, /处理：/)

  const critical = formatAlert(sample('critical', 7.5), 'critical')
  assert.match(critical, /临界/)
  assert.match(critical, /93\.8%/)

  const recovered = formatAlert(sample('ok'), 'recovered')
  assert.match(recovered, /已恢复/)
  assert.doesNotMatch(recovered, /处理：/)
})

test('observe notifies on transitions and throttles repeats', async () => {
  let clock = 0
  const sent = []
  const notifier = createNotifier({
    now: () => clock,
    config: { enabled: true, channel: 'wecom', chatId: 'user-1', cooldownMs: 1000 },
    logger: quietLogger,
    exec: async (channel, target, markdown, timeoutMs) => {
      sent.push({ channel, target, markdown, timeoutMs })
      return { ok: true, detail: 'ok' }
    },
  })

  assert.equal((await notifier.observe(sample('ok'))).skipped, 'ok')
  assert.equal(sent.length, 0)

  const warned = await notifier.observe(sample('warn', 6.5))
  assert.equal(warned.kind, 'warn')
  assert.equal(warned.ok, true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].channel, 'wecom')
  assert.equal(sent[0].target, 'user-1')

  clock = 500
  assert.equal((await notifier.observe(sample('warn', 6.6))).skipped, 'cooldown')
  assert.equal(sent.length, 1)

  clock = 1500
  const repeated = await notifier.observe(sample('warn', 6.7))
  assert.equal(repeated.kind, 'warn')
  assert.equal(sent.length, 2)

  const critical = await notifier.observe(sample('critical', 7.5))
  assert.equal(critical.kind, 'critical')
  assert.equal(sent.length, 3)

  const recovered = await notifier.observe(sample('ok'))
  assert.equal(recovered.kind, 'recovered')
  assert.equal(sent.length, 4)
})

test('disabled notifications skip sending and a failing channel is reported', async () => {
  const disabled = createNotifier({ config: { enabled: false }, logger: quietLogger, exec: async () => { throw new Error('must not run') } })
  assert.deepEqual(await disabled.observe(sample('critical', 7.5)), { skipped: 'disabled' })
  assert.deepEqual(await disabled.sendTest(), { skipped: 'disabled' })

  const warnings = []
  const failing = createNotifier({
    config: { enabled: true, channel: 'command', command: 'false' },
    logger: { info() {}, warn: (message) => warnings.push(message) },
    exec: async () => ({ ok: false, detail: 'boom' }),
  })
  const result = await failing.sendTest(sample('ok'))
  assert.equal(result.ok, false)
  assert.equal(result.channel, 'command')
  assert.match(warnings[0], /notification failed/)
})

test('sendTest delivers regardless of status and cooldown', async () => {
  const sent = []
  const notifier = createNotifier({
    config: { enabled: true, channel: 'wecom', chatId: 'user-1' },
    logger: quietLogger,
    exec: async (channel, target, markdown) => {
      sent.push({ channel, target, markdown })
      return { ok: true, detail: '' }
    },
  })
  const result = await notifier.sendTest(sample('ok'))
  assert.equal(result.kind, 'test')
  assert.equal(result.ok, true)
  assert.equal(sent.length, 1)
  assert.match(sent[0].markdown, /测试通知/)
})
