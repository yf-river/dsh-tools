import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, resolveConfig } from '../index.js'
import { createSecretaryReminderTracker, reminderMessageOf, reminderTextOf, reminderMinutesOf, isHiddenReminderSource } from '../lib/reminder.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

function manualClock() {
  let now = 0
  let seq = 0
  const timers = new Map()
  return {
    now: () => now,
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id },
    clearTimeout: (id) => { timers.delete(id) },
    pending: () => timers.size,
    async advance(ms) {
      const end = now + ms
      for (;;) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!next) break
        now = next[1].at
        timers.delete(next[0])
        next[1].fn()
        await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
      }
      now = end
    },
  }
}

function trackerWith({ minutes = 1, cooldown = 3, resolveAgent, logs = [] } = {}) {
  const clock = manualClock()
  const steered = []
  const logger = { warn: (m) => logs.push(m), info() {}, error() {} }
  let nextId = 0
  const tracker = createSecretaryReminderTracker({
    reminderMinutes: minutes,
    reminderCooldownMinutes: cooldown,
    isSecretarySession: (sid) => sid === 'secretary-1',
    resolveAgent: resolveAgent || (async (sid) => sid === 'secretary-1' ? { status: 'running', steer: (msg) => steered.push(msg) } : null),
    logger,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  })
  return { clock, steered, logs, tracker }
}

test('reminder minute display rounds elapsed time to whole minutes', () => {
  assert.equal(reminderMinutesOf(0), 1)
  assert.equal(reminderMinutesOf(3 * 60000), 3)
  assert.equal(reminderMinutesOf(3 * 60000 + 29000), 3)
  assert.equal(reminderMinutesOf(3 * 60000 + 31000), 4)
})

test('reminder text replaces {minutes} and carries the exact internal wording', () => {
  const text = reminderTextOf(5)
  assert.match(text, /^【内部提醒 · 不要原样复述给用户】/)
  assert.match(text, /本轮已经用了约 5 分钟，用户还在等你回话。/)
  assert.match(text, /按第 13\/14 条先把七栏任务卡发给用户、等卡确认；确认前不调用 task_create、不派 Worker/)
  assert.match(text, /只有结论已经查清，或再补一两步就能答完，才自己收口/)
  assert.match(text, /还要翻多个文件、跑多轮命令，或看多份文档、日志、多个配置，就视为需要交给 Worker，先出卡等确认/)
  assert.match(text, /我先给你一张卡，你回『可以』后我让 Worker 专门去查/)
  assert.match(text, /把已知线索写进卡上⑤怎么验证：看过哪些地方、已知什么、还差什么、要交回什么/)
  assert.match(text, /这是已开始调研的延续，只查不改，仍须等用户确认卡片/)
  assert.match(text, /拿不准时默认倾向出卡：只有在再补一步就能答完的情况下才不出卡；否则先回一句当前已知，再给卡等确认/)
  assert.match(text, /这条提醒不覆盖人设第 13\/14 条：不得绕过卡片确认直接派活/)
  assert.doesNotMatch(text, /不用等用户点头/)
  assert.match(text, /不要向用户提起这条提醒，也不要说什么时间到了、预算、超时。/)
  assert.doesNotMatch(text, /强制/)
  assert.doesNotMatch(text, /\{minutes\}/)
})

test('reminder message is frozen user-role steering with hidden personal-agent marker', () => {
  const msg = reminderMessageOf(3, 'fixed-id')
  assert.equal(msg.id, 'fixed-id')
  assert.equal(msg.role, 'user')
  assert.deepEqual(msg.content, [{ type: 'text', text: reminderTextOf(3) }])
  assert.deepEqual(msg.source, { kind: 'personal-agent', form: 'reminder', summary: '内部提醒', hidden: true, minutes: 3 })
  assert.equal(Object.isFrozen(msg), true)
  assert.equal(Object.isFrozen(msg.source), true)
  assert.equal(isHiddenReminderSource(msg.source), true)
  assert.equal(isHiddenReminderSource({ kind: 'personal-agent', form: 'notice', hidden: true }), false)
  assert.equal(isHiddenReminderSource({ kind: 'user' }), false)
})

test('secretary turn injects once at threshold and again after cooldown', async () => {
  const { clock, steered, tracker } = trackerWith()
  tracker.onEvent('secretary-1', { type: 'turn/start', data: { turn: 1 } })
  await clock.advance(59999)
  assert.equal(steered.length, 0)
  await clock.advance(1)
  assert.equal(steered.length, 1)
  assert.match(steered[0].content[0].text, /本轮已经用了约 1 分钟/)
  assert.equal(steered[0].source.form, 'reminder')
  assert.equal(steered[0].source.hidden, true)
  await clock.advance(179999)
  assert.equal(steered.length, 1)
  await clock.advance(1)
  assert.equal(steered.length, 2)
  assert.match(steered[1].content[0].text, /本轮已经用了约 4 分钟/)
  await clock.advance(179999)
  assert.equal(steered.length, 2)
  await clock.advance(1)
  assert.equal(steered.length, 3)
  assert.match(steered[2].content[0].text, /本轮已经用了约 7 分钟/)
  tracker.stop()
})

test('turn/end cancels the pending timer and prevents further injection', async () => {
  const { clock, steered, tracker } = trackerWith({ minutes: 1, cooldown: 1 })
  tracker.onEvent('secretary-1', { type: 'turn/start', data: { turn: 2 } })
  assert.equal(clock.pending(), 1)
  await clock.advance(30000)
  tracker.onEvent('secretary-1', { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
  assert.equal(clock.pending(), 0)
  assert.equal(tracker.active(), null)
  await clock.advance(600000)
  assert.equal(steered.length, 0)
  assert.equal(clock.pending(), 0)
})

test('non-secretary sessions never start a timer or receive a reminder', async () => {
  const { clock, steered, tracker } = trackerWith({ minutes: 1, cooldown: 1 })
  tracker.onEvent('worker-or-consult-1', { type: 'turn/start', data: { turn: 1 } })
  tracker.onEvent('ordinary-session', { type: 'turn/start', data: { turn: 1 } })
  assert.equal(tracker.active(), null)
  assert.equal(clock.pending(), 0)
  await clock.advance(600000)
  assert.equal(steered.length, 0)
})

test('missing or idle agent only logs and never throws', async () => {
  const logs = []
  const { clock, tracker } = trackerWith({ minutes: 1, cooldown: 1, resolveAgent: async () => null, logs })
  tracker.onEvent('secretary-1', { type: 'turn/start', data: { turn: 1 } })
  await clock.advance(60000)
  assert.equal(logs.length, 1)
  assert.match(logs[0], /running agent not found/)
  tracker.onEvent('secretary-1', { type: 'turn/end', data: { turn: 1 } })
  assert.equal(clock.pending(), 0)
})

test('an idle secretary agent is treated as missing and only logged', async () => {
  const logs = []
  const { clock, steered, tracker } = trackerWith({ minutes: 1, cooldown: 1, resolveAgent: async () => ({ status: 'idle', steer: (m) => steered.push(m) }), logs })
  tracker.onEvent('secretary-1', { type: 'turn/start', data: { turn: 1 } })
  await clock.advance(60000)
  assert.equal(steered.length, 0)
  assert.equal(logs.length, 1)
  tracker.stop()
})

test('new secretary turn restarts the clock and replaces the old turn timer', async () => {
  const { clock, steered, tracker } = trackerWith({ minutes: 2, cooldown: 2 })
  tracker.onEvent('secretary-1', { type: 'turn/start', data: { turn: 1 } })
  await clock.advance(60000)
  tracker.onEvent('secretary-1', { type: 'turn/start', data: { turn: 2 } })
  assert.equal(clock.pending(), 1)
  await clock.advance(60000)
  assert.equal(steered.length, 0)
  await clock.advance(60000)
  assert.equal(steered.length, 1)
  assert.equal(tracker.active().turn, 2)
  tracker.stop()
})

test('resolveConfig defaults reminder thresholds and keeps positive overrides', () => {
  const defaults = resolveConfig({})
  assert.equal(defaults.reminderMinutes, 1)
  assert.equal(defaults.reminderCooldownMinutes, 3)
  const custom = resolveConfig({ reminderMinutes: 2, reminderCooldownMinutes: 2.5 })
  assert.equal(custom.reminderMinutes, 2)
  assert.equal(custom.reminderCooldownMinutes, 2.5)
  const invalid = resolveConfig({ reminderMinutes: 0, reminderCooldownMinutes: -1, stateFile: '/tmp/test.json' })
  assert.equal(invalid.reminderMinutes, 1)
  assert.equal(invalid.reminderCooldownMinutes, 3)
})

test('cordis.patch.yml carries reminder defaults', () => {
  const yml = readFileSync(join(HERE, '..', 'cordis.patch.yml'), 'utf8')
  assert.match(yml, /^\s+reminderMinutes: 1\s*$/m)
  assert.match(yml, /^\s+reminderCooldownMinutes: 3\s*$/m)
})

test('plugin review model and regex gate are gone; secretary prompt carries the end-to-end evidence rule', () => {
  const src = readFileSync(join(HERE, '..', 'index.js'), 'utf8')
  assert.equal(src.includes('REVIEW_SYSTEM_PROMPT'), false)
  assert.equal(src.includes('reviewGatePasses'), false)
  assert.equal(src.includes('runReview'), false)
  assert.equal(src.includes('reviewReportHasOpenIssues'), false)
  const start = src.indexOf('const SECRETARY_PROMPT = [')
  const block = src.slice(start, src.indexOf('].join', start))
  assert.match(block, /工具类改动要真实任务闭环/)
  assert.match(block, /真实会话里模型确实调用了该工具/)
  assert.match(block, /任务记录或 state 文件对应字段有变化/)
  assert.match(block, /只有单测或模拟数据不算闭环/)
  assert.match(block, /8081 用低风险任务验证/)
  assert.match(block, /不按文字里的关键词或固定说法判风险、判完成度/)
})

test('SECRETARY_PROMPT keeps items 1-10 and adds item 11 for multi-step research handoff', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-reminder-prompt-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    const stateFile = join(dir, 'personal-agent', 'state.json')
    writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [] }))
    let assemble = null
    const ctx = {
      logger: () => ({ info() {}, warn() {}, error() {} }),
      get(name) {
        if (name === 'webServer') return { register() { return () => {} } }
        if (name === 'agents') return { get: () => undefined, list: () => [] }
        if (name === 'sessionController') return { create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, events: async () => ({ records: [] }) }
        if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
        return undefined
      },
      on(name, cb) { if (name === 'system-prompt/assemble') assemble = cb; return () => {} },
      inject(deps, cb) { /* no web server needed */ },
      effect(fn) { return fn() },
    }
    apply(ctx, { stateFile })
    assert.equal(typeof assemble, 'function')
    const result = await assemble({ sections: [] }, { session: { id: 'sec-1' } }, async () => ({ sections: [] }))
    const prompt = result.sections.find((s) => s.name === 'personal-agent:secretary-persona')?.text || ''
    for (const n of ['1. 理解先于回答', '2. 能自己判断的小事直接办', '3. 先分辨提问、派活还是下指令', '4. 只有用户明确答复才算同意', '5. 任务和状态用 task_list 查', '6. Worker 汇报要写清生效方式', '7. 回复清楚比简短更重要', '8. Worker 完成后由你复核', '9. 专业咨询', '10. 咨询是']) assert.ok(prompt.includes(n), 'missing original item: ' + n)
    assert.match(prompt, /^11\. 分清“随口能答”和“要动工”.*交给 Worker 去做.*并把已知线索、目标结果和怎么算做完写进 detail \/ goal.*工具名/m)
    assert.match(prompt, /^12\. 速记：.*note_add.*note_list/m)
    assert.match(prompt, /新增或改动的工具类代码，验收前要核对一条真实任务走通「模型调用工具 → 落库 → 通知」；纯单测和模拟数据不算闭环/)
    assert.match(prompt, /收到【内部通知 · Worker 完成待复核】.*由你本人对照任务单/)
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 })
  }
})
