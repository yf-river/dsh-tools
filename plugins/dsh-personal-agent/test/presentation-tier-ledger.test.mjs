import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, classifyPresentationEvent, findPresentationDecisionCard, presentationTierOf, PRESENTATION_TIERS, localSecretaryReply, stateDigest } from '../index.js'
import { addActionLedger, doneTaskRow } from '../lib/core.mjs'

const INDEX = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
const CLIENT = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
const REPORT = ['结论：三级落账已安静做完。','新决定：无','新问题：无','改动文件：无','生效方式：不用处理','原要求核对（强制）：','- 补三级落账 → 已完成（index.js）','本次要求内改动：index.js','顺手发现并修的问题：无'].join('\n')
const MERGE_OK = { ok: true, stage: 'done', syntax: { changed: [] }, tests: { total: 321, pass: 321, fail: 0, files: 44, ok: true }, durationMs: 5, note: '合并检查通过（321 项全过）', output: '' }
const verdictOf = d => JSON.stringify({ decision: d, summary: '材料齐，按最终有效口径判定：' + d, why: '依据改动文件与合并检查通过', evidence: ['改动文件：无', '合并检查通过（321 项全过）'], confidence: 'high', risk: 'low', effectiveMethod: 'no-change', reworkItems: [], question: '', recommend: '', options: [], newProblems: [] })

function fakeCtx(options = {}) {
  let handler = null
  const tools = new Map()
  const prompts = []
  const followups = []
  const events = {}
  const agents = new Map([['worker-1', { status: 'running', session: { snapshotEvents: () => [{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: options.report || REPORT }] } } }] } }]])
  const llm = { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null, stream: async function* (request) { if (String(request.system || '').includes('后台复核判官')) yield { type: 'text-delta', text: String(options.judgeText || verdictOf('accept')) }; else yield { type: 'text-delta', text: '' } } }
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'llm') return llm
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: id => agents.get(id), list: () => [] }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {}, prompt: async req => { prompts.push(req); return { accepted: true } }, resolveAgent: async () => ({ agent: { followup: msg => followups.push({ sessionId: 'sec-1', content: [{ type: 'text', text: String(msg) }] }) } }), events: async () => ({ records: [] }) }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return { ctx, tools, prompts, followups, events,
    emitTurnEnd: async () => { for (const cb of events['session/event'] || []) await cb({ id: 'worker-1' }, { type: 'turn/end', seq: 9, data: { turn: 1, reason: { kind: 'completed' } } }) },
    attach: async () => { for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id: 'sec-1' }, ctx: { tools: ctx.get('tools') } } }) } }
}

function task(extra = {}) {
  return { id: 't1', title: '呈现三级落账', owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', sessionId: 'worker-1', goal: '安静推进', detail: '只落账不弹窗', plan: '固化分级', steps: ['核对现状', '修改实现'], events: [], createdAt: 1, report: REPORT, ...extra }
}

async function flow(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pa-tier-ledger-'))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    const stateFile = join(dir, 'personal-agent', 'state.json')
    writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: [task(options.task), ...(options.extraTasks || [])], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [], nowDelivered: 0, deliveredToday: 0 }))
    const fake = fakeCtx(options)
    apply(fake.ctx, { stateFile, mergeCheckRunner: async () => options.check || MERGE_OK, mergeCheckMaxFixes: options.mergeCheckMaxFixes ?? 0 })
    await new Promise(r => setTimeout(r, 20)); await fake.attach(); await fake.emitTurnEnd()
    await new Promise(r => setTimeout(r, options.wait || 200))
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    return { fake, saved, t: saved.tasks.find(x => x.id === 't1') }
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
}

const fail = { ok: false, stage: 'tests', syntax: { changed: [] }, tests: { total: 3, pass: 2, fail: 1 }, note: '单测失败', output: 'not ok 1 - sample', durationMs: 5 }

test('三级落账：state / actionLedger / 通知记录 / 最近完成都有可查的 tier 标记', () => {
  const state = { version: 2, gate: [], gateRecordSeq: 0, nowDelivered: 0, deliveredToday: 0, tasks: [], gateSettings: { quietStart: 22, quietEnd: 8, cooldownMin: 5, dailyLimit: 12 }, streams: [], chat: [], approvals: [], decisions: [] }
  addActionLedger(state, { key: 'silent:k1', title: '静默事件', source: 'Worker 汇报', tier: 'inapp', reason: '常规完成' })
  addActionLedger(state, { key: 'query:k2', title: '可查事件', source: '按需可查', tier: 'inapp', presentationTier: PRESENTATION_TIERS.queryable, reason: '读最近完成' })
  addActionLedger(state, { key: 'exception:k3', title: '例外事件', source: '交付合并检查', tier: 'inapp', presentationTier: PRESENTATION_TIERS.exception, reason: '已升级给用户' })
  assert.equal(addActionLedger(state, { key: 'exception:k3', title: '重复例外' }), null, '按既有 key 去重')
  assert.deepEqual(state.gate.map(g => g.presentationTier), ['exception', 'queryable', 'silent'])
  assert.equal(state.gate.every(g => g.tier === 'inapp'), true, '三级都走应用内，不占主动提醒额度')
  assert.equal(state.nowDelivered, 0); assert.equal(state.deliveredToday, 0)
  assert.equal(presentationTierOf({}), PRESENTATION_TIERS.silent, '旧账本无字段时归静默')
  assert.equal(presentationTierOf(state.gate[0]), PRESENTATION_TIERS.exception)
  assert.match(stateDigest(state), /呈现三级落账（静默\/可查\/例外）：silent=1；queryable=1；exception=1/)
  const done = { id: 't9', title: '已完成', owner: 'ai', state: 'done', flag: 'done', acceptedAt: 1, effectiveMethod: 'no-change', review: { conclusion: '结论一句话' }, events: [] }
  assert.equal(doneTaskRow(done, 1).presentationTier, PRESENTATION_TIERS.queryable, '最近完成行带可查标记')
})

test('可查级：问「那件事怎么样」读状态快照并留一条可查落账，不另做推送', () => {
  const done = { id: 't2', title: '原始任务名', owner: 'ai', state: 'done', flag: 'done', acceptedAt: Date.now(), effectiveMethod: 'no-change', effectiveEvidence: '纯只读调研无代码改动', review: { conclusion: '分级口径已经固化。' }, events: [] }
  const state = { version: 2, tasks: [done], gate: [], gateRecordSeq: 0, streams: [], gateSettings: {}, approvals: [], decisions: [], chat: [] }
  const quick = localSecretaryReply(state, '那件事怎么样了')
  assert.equal(quick.reply, doneTaskRow(done, done.acceptedAt).conclusion)
  assert.equal(quick.presentationTier, PRESENTATION_TIERS.queryable)
  const row = state.gate.find(g => String(g.key).startsWith('presentation-query:'))
  assert.equal(row.presentationTier, PRESENTATION_TIERS.queryable)
  assert.equal(row.tier, 'inapp'); assert.equal(state.gate.length, 1, '可查不弹出第二条通知')
  assert.equal(localSecretaryReply(state, '那件事怎么样了').reply, quick.reply, '同一天重复问不重复落账')
  assert.equal(state.gate.length, 1)
})

test('死分支可执行判定：merge-failed 恒为 exception，recordInternalNotice 在升级路径真实可达', () => {
  const route = classifyPresentationEvent({ kind: 'event', reviewState: 'merge-failed', key: 'merge-failed:t1:1', taskId: 't1' })
  assert.equal(route.tier, PRESENTATION_TIERS.exception)
  assert.equal(route.tierLabel, 'inapp')
  assert.ok(route.channels.includes('actionLedger') && route.channels.includes('notice-record'))
  assert.match(INDEX, /await recordInternalNotice\(\{ key: escalationKey/, '升级路径直接调用内部通知')
  assert.ok(!INDEX.includes('if (route.tier === PRESENTATION_TIERS.silent)'), '旧恒假条件已移除')
})

test('例外分支可达且按既有 key 去重：merge-failed 落 exception 账本并只出一张 decision 卡', async () => {
  const { fake, saved, t } = await flow({ check: fail, mergeCheckMaxFixes: 0, judgeText: verdictOf('accept'), wait: 320 })
  assert.equal(t.review.state, 'merge-failed'); assert.equal(t.flagText, '合并检查失败')
  const row = saved.gate.find(g => String(g.key).startsWith('merge-failed:'))
  assert.ok(row, 'recordInternalNotice 死分支已修：例外级账本真实落库')
  assert.equal(row.presentationTier, PRESENTATION_TIERS.exception)
  assert.equal(row.tier, 'inapp')
  const cards = saved.tasks.filter(x => x.owner === 'human' && x.kind === 'decision' && x.status === 'open')
  assert.equal(cards.length, 1, '一事一张 decision 卡')
  assert.match(cards[0].id, /^h-merge-/)
  assert.equal(cards[0].presentationTier, PRESENTATION_TIERS.exception)
  assert.equal(cards[0].source.ref, row.key, '按既有 key 去重')
  assert.equal(findPresentationDecisionCard(saved, { dedupeKey: row.key, taskId: 't1' }), cards[0])
  assert.equal(fake.followups.length, 0); assert.ok(!fake.prompts.some(p => p.sessionId === 'sec-1'))
  assert.equal(saved.nowDelivered, 0, '例外不占主动提醒额度')
})

test('去重过宽修复：已有别的 open decision 卡时例外仍落账，且不再出第二张卡', async () => {
  const existing = { id: 'h-old', owner: 'human', kind: 'decision', status: 'open', parentTaskId: 't1', source: { ref: 'other-key' } }
  const { fake, saved, t } = await flow({ check: fail, mergeCheckMaxFixes: 0, judgeText: verdictOf('accept'), wait: 320, extraTasks: [existing] })
  const row = saved.gate.find(g => String(g.key).startsWith('merge-failed:'))
  assert.ok(row, '不再因 parentTaskId 命中而静默丢弃账本')
  assert.equal(row.presentationTier, PRESENTATION_TIERS.exception)
  assert.equal(saved.tasks.filter(x => x.owner === 'human' && x.kind === 'decision' && x.status === 'open').length, 1)
  assert.equal(t.review.decisionCardId, 'h-old')
  assert.equal(fake.followups.length, 0); assert.ok(!fake.prompts.some(p => p.sessionId === 'sec-1'))
  assert.equal(saved.nowDelivered, 0)
})

test('通知记录页按三级展示且页头文案与三级一致', () => {
  assert.ok(!CLIENT.includes('四档，不是二选一'), '旧四档文案已改')
  assert.match(CLIENT, /'三级，不是四档'/)
  assert.match(CLIENT, /PRESENTATION_TIER_LABEL = \{ silent: '静默', queryable: '可查', exception: '例外' \}/)
  assert.match(CLIENT, /TIER_FILTERS = \[\['all', '全部级别'\], \['silent', '静默'\], \['queryable', '可查'\], \['exception', '例外'\]\]/)
  assert.match(CLIENT, /'aria-label': '按呈现级别筛选'/)
  assert.match(CLIENT, /presentationTierOf\(x\) === gateTier/)
  for (const cls of ['silent', 'queryable', 'exception']) assert.match(CLIENT, new RegExp("\\.dspa-tier\\." + cls + "\\{"))
})
