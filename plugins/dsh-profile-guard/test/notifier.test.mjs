import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createNotifier,
  formatMessage,
  problemSignature,
  resolveNotifyConfig,
} from '../lib/notifier.js'

const quietLogger = { info() {}, warn() {} }

const report = (overrides = {}) => ({
  templateDir: '/templates',
  checked: 4,
  problems: [{
    preset: 'preset-ptc',
    missing: ['tool-registry-ptc (ptc)'],
    renamed: [],
    configDrift: [],
    extra: [],
  }],
  ...overrides,
})

const okReport = { templateDir: '/templates', checked: 4, problems: [] }

test('notify config validates channel, recipients and numeric bounds', () => {
  const off = resolveNotifyConfig(undefined)
  assert.equal(off.enabled, false)
  assert.equal(off.channel, 'wecom-mail')

  const mail = resolveNotifyConfig({ enabled: true, channel: 'wecom-mail', to: ['me@example.com'] })
  assert.deepEqual(mail.to, ['me@example.com'])

  assert.throws(() => resolveNotifyConfig({ channel: 'email' }), /channel/)
  assert.throws(() => resolveNotifyConfig({ enabled: true, channel: 'wecom-mail' }), /to is required/)
  assert.throws(() => resolveNotifyConfig({ enabled: true, channel: 'command' }), /command is required/)
  assert.throws(() => resolveNotifyConfig({ repeatMs: -1 }), /repeatMs/)
  assert.throws(() => resolveNotifyConfig({ enabled: true, channel: 'wecom-mail', to: ['bad'] }), /email addresses/)
})

test('formatMessage names the prefix, every preset and the remediation', () => {
  const alert = formatMessage('alert', report(), '/root/.dsh/profiles/web', 1797387324065)
  assert.match(alert.subject, /^\[DSH\] Profile preset 配置异常：1 个 preset/)
  assert.match(alert.body, /preset-ptc/)
  assert.match(alert.body, /缺失行/)
  assert.match(alert.body, /tool-registry-ptc/)
  assert.match(alert.body, /处理：/)

  const recovered = formatMessage('recovered', okReport, '/root/.dsh/profiles/web', 1797387324065)
  assert.match(recovered.subject, /已恢复/)
  assert.match(recovered.body, /4 个/)

  const testMail = formatMessage('test', okReport, '/root/.dsh/profiles/web', 1797387324065)
  assert.match(testMail.subject, /测试邮件/)
})

test('observe emails once per problem set and repeats only after repeatMs', async () => {
  let clock = 0
  const sent = []
  const state = {}
  const notifier = createNotifier({
    now: () => clock,
    config: { enabled: true, channel: 'wecom-mail', to: ['me@example.com'], repeatMs: 1000 },
    state,
    saveState: () => {},
    logger: quietLogger,
    exec: async (channel, target, subject, body) => {
      sent.push({ channel, target, subject, body })
      return { ok: true, detail: 'ok' }
    },
  })

  assert.equal((await notifier.observe(okReport, '/p')).skipped, 'ok')
  assert.equal(sent.length, 0)

  const first = await notifier.observe(report(), '/p')
  assert.equal(first.kind, 'alert')
  assert.equal(first.channel, 'wecom-mail')
  assert.deepEqual(sent[0].target, ['me@example.com'])
  assert.equal(sent.length, 1)

  clock = 500
  assert.equal((await notifier.observe(report(), '/p')).skipped, 'repeat-cooldown')
  assert.equal(sent.length, 1)

  assert.equal(problemSignature(report()), problemSignature(report()))

  clock = 1500
  const repeated = await notifier.observe(report(), '/p')
  assert.equal(repeated.kind, 'alert')
  assert.equal(sent.length, 2)

  const recovered = await notifier.observe(okReport, '/p')
  assert.equal(recovered.kind, 'recovered')
  assert.equal(sent.length, 3)

  assert.equal((await notifier.observe(okReport, '/p')).skipped, 'ok')
  assert.equal(sent.length, 3)
})

test('a changed problem set emails immediately regardless of repeatMs', async () => {
  let clock = 0
  let count = 0
  const state = {}
  const notifier = createNotifier({
    now: () => clock,
    config: { enabled: true, channel: 'wecom-mail', to: ['me@example.com'], repeatMs: 999999 },
    state,
    logger: quietLogger,
    exec: async () => { count += 1; return { ok: true, detail: '' } },
  })
  await notifier.observe(report(), '/p')
  clock = 10
  await notifier.observe(report({ problems: [{ preset: 'preset-standard', missing: ['tool-cordis (x)'], renamed: [], configDrift: [], extra: [] }] }), '/p')
  assert.equal(count, 2)
  assert.equal(state.signature !== undefined, true)
})

test('disabled notifications skip sending and a failing channel is logged', async () => {
  const disabled = createNotifier({ config: { enabled: false }, logger: quietLogger, exec: async () => { throw new Error('must not run') } })
  assert.deepEqual(await disabled.observe(report(), '/p'), { skipped: 'disabled' })
  assert.deepEqual(await disabled.sendTest(report(), '/p'), { skipped: 'disabled' })

  const warnings = []
  const failing = createNotifier({
    config: { enabled: true, channel: 'command', command: 'false' },
    logger: { info() {}, warn: message => warnings.push(message) },
    exec: async () => ({ ok: false, detail: 'boom' }),
  })
  const result = await failing.sendTest(okReport, '/p')
  assert.equal(result.ok, false)
  assert.equal(result.channel, 'command')
  assert.match(warnings[0], /notification failed/)
})

test('sendTest delivers a test message even with no problems', async () => {
  const sent = []
  const notifier = createNotifier({
    config: { enabled: true, channel: 'command', command: 'cat' },
    logger: quietLogger,
    exec: async (channel, target, subject, body) => { sent.push({ channel, target, subject, body }); return { ok: true, detail: '' } },
  })
  const result = await notifier.sendTest(okReport, '/p')
  assert.equal(result.kind, 'test')
  assert.equal(result.ok, true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].target, 'cat')
  assert.match(sent[0].subject, /测试邮件/)
})
