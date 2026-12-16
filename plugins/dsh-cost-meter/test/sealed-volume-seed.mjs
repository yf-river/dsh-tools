import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { replaySessionRecords, repairSealedVolumeSeed } from '../lib/backfill.js'
import { inheritedPrefixLength, sessionBillingHeader } from '../lib/session-billing-events.js'
import { __testProjection } from '../lib/index.js'
import { billingSessionRecord } from '../lib/session-storage-compat.js'
import { Ledger, localDayKey, sanitizeConfig } from '../lib/store.js'

const cfg = sanitizeConfig({ peakEnabled: false, prices: { models: { flash: { input: 2, cachedInput: 0.2, output: 10 }, pro: { input: 5, cachedInput: 0.5, output: 20 } } } })
const at = Date.parse('2026-11-20T08:00:00Z')
const seedAt = at - 2 * 86400_000
const ownAt = at + 3600_000
const seedDay = localDayKey(seedAt)
const ownDay = localDayKey(ownAt)
assert.notEqual(seedDay, ownDay)
const usageEvent = (seq, time, turn, step, input, output = 0) => ({
  type: 'assistant/message', seq, time,
  data: { turn, step, usage: { inputTokens: input, outputTokens: output, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 } },
})
const headerEvent = (seq, time, model) => ({ type: 'request/header', seq, time, data: { header: { config: { provider: 'deepseek', model } } } })

// 封卷新卷(dsh-session-seal):isSeeded:false + parentSession,前缀保留父会话时间戳。
const sealedHeader = { type: 'session', version: 4, id: 'sealed-sess', createdAt: at, parentSession: 'parent-sess', isSeeded: false }
const sealedEvents = [
  headerEvent(0, seedAt, 'flash'),
  usageEvent(1, seedAt, 1, 1, 1000, 100),
  { type: 'session/end-seed', seq: 2, time: seedAt + 1000, data: {} }, // 父会话被拷贝的重启标记
  usageEvent(3, seedAt + 2000, 1, 2, 500, 50),
  { type: 'session/end-seed', seq: 4, time: at + 5, data: {} }, // 新卷构造追加的普通边界
  headerEvent(5, ownAt, 'pro'),
  usageEvent(6, ownAt, 2, 1, 200, 20),
]
const sealedRecords = [sealedHeader, ...sealedEvents]

assert.equal(inheritedPrefixLength(sessionBillingHeader('sealed-sess', sealedHeader, 0), sealedRecords), 4, '封卷边界取新卷首条事件 seq')
assert.equal(inheritedPrefixLength(sealedHeader, sealedRecords), 4, 'JSONL 原始 header 同样识别封卷前缀')

const sealedReplay = replaySessionRecords(sealedRecords, cfg)
assert.equal(sealedReplay.days[ownDay]?.['deepseek:pro']?.calls, 1, 'own 段只计新卷自己的调用')
assert.equal(sealedReplay.days[seedDay], undefined, '拷贝前缀不进入 own days')
const sealedSeed = sealedReplay.seedDays[seedDay]?.['deepseek:flash']
assert.equal(sealedSeed?.calls, 2, '前缀两次调用都归入 seedDays')
assert.equal(sealedSeed?.input, 1500)

// 普通会话(无 parentSession)与未继承的 subagent 不能被封卷判定误伤。
const ordinaryHeader = { type: 'session', version: 4, id: 'plain-sess', createdAt: at, isSeeded: false }
const ordinaryRecords = [ordinaryHeader,
  headerEvent(0, at + 10, 'flash'),
  usageEvent(1, at + 20, 1, 1, 300, 30),
  { type: 'session/end-seed', seq: 2, time: at + 30, data: {} },
  usageEvent(3, at + 40, 2, 1, 400, 40),
]
assert.equal(inheritedPrefixLength(ordinaryHeader, ordinaryRecords), 0, '普通会话不是封卷')
const ordinaryReplay = replaySessionRecords(ordinaryRecords, cfg)
assert.equal(ordinaryReplay.days[ownDay]?.['deepseek:flash']?.calls, 2, '普通会话重启前后调用都计入')
assert.equal(Object.keys(ordinaryReplay.seedDays).length, 0)

const subagentHeader = { type: 'session', version: 4, id: 'sub-sess', createdAt: at, parentSession: 'parent-sess', isSeeded: false, origin: 'subagent' }
const subagentRecords = [subagentHeader, headerEvent(0, at + 10, 'flash'), usageEvent(1, at + 20, 1, 1, 123, 1)]
assert.equal(inheritedPrefixLength(subagentHeader, subagentRecords), 0, '未继承的 subagent 不是封卷')
assert.equal(replaySessionRecords(subagentRecords, cfg).days[ownDay]?.['deepseek:flash']?.input, 123)

// 标准 fork(isSeeded:true)仍按 inherited 标记/显式 seedLength 处理。
const forkHeader = { type: 'session', version: 4, id: 'fork-sess', createdAt: at, parentSession: 'parent-sess', isSeeded: true }
const forkRecords = [forkHeader,
  headerEvent(0, seedAt, 'flash'),
  usageEvent(1, seedAt, 1, 1, 999, 1),
  { type: 'session/end-seed', seq: 2, time: at, data: { inherited: true } },
  headerEvent(3, ownAt, 'pro'),
  usageEvent(4, ownAt, 2, 1, 50, 5),
]
assert.equal(inheritedPrefixLength(forkHeader, forkRecords), 2)
const forkReplay = replaySessionRecords(forkRecords, cfg)
assert.equal(forkReplay.days[ownDay]?.['deepseek:pro']?.calls, 1)
assert.equal(forkReplay.seedDays[seedDay]?.['deepseek:flash']?.calls, 1)

// 实时投影:封卷新卷在越过新卷边界后才扣回影子,结果只含 own。
{
  const { makeCostUsageProjection } = __testProjection
  const ledger = new Ledger(cfg, {}, '')
  const def = makeCostUsageProjection(ledger)
  let state = def.init({ id: 'sealed-sess', createdAt: at, isSeeded: false, parentSession: 'parent-sess' }, 0)
  for (const event of sealedEvents) state = def.apply(state, event)
  assert.equal(state.seedLength, 4)
  assert.equal(state.seedDeducted, true)
  assert.equal(state.totals.input, 200, '封卷投影只保留 own 输入')
  assert.equal(state.totals.output, 20)
  assert.equal(state.byProviderModel['deepseek:flash'], undefined, '纯种子模型桶被扣回')
  assert.equal(state.byProviderModel['deepseek:pro']?.calls ?? 1, 1)

  // 旧宿主路径:header 以 session 事件进入投影。
  let oldHost = def.init()
  for (const event of sealedRecords) oldHost = def.apply(oldHost, event)
  assert.equal(oldHost.totals.input, 200, '旧宿主 session 事件路径同样识别封卷')
  assert.equal(oldHost.seedLength, 4)
  def.stateSchema.parse(state)
  def.stateSchema.parse(oldHost)

  // 普通会话投影完整累计。
  let plain = def.init(ordinaryHeader, 0)
  for (const event of ordinaryEvents(ordinaryRecords)) plain = def.apply(plain, event)
  assert.equal(plain.totals.input, 700)
}

function ordinaryEvents(records) {
  return records.filter(row => row.type !== 'session')
}

assert.equal(sessionBillingHeader('sealed-sess', sealedHeader, 0).seedLength, undefined, '封卷不把普通 0 边界当显式 seedLength')
assert.equal(billingSessionRecord({ type: 'session/end-seed', seq: 4, time: at + 5, data: {} }).time, at + 5, '普通 end-seed 在归一化记录中保留时间')

// 一次性清洗:账本里封卷新卷条目错误包含前缀(legacy 回放量)时扣回,只扣 own 差异。
{
  const root = mkdtempSync(join(tmpdir(), 'cm-sealed-seed-'))
  try {
    const legacyRecords = sealedRecords.map(row => row === sealedHeader
      ? { ...sealedHeader, parentSession: undefined, seedLength: undefined } : row)
    const legacy = replaySessionRecords(legacyRecords, cfg)
    const seedPm = legacy.days[seedDay]
    const ownPm = sealedReplay.days[ownDay]
    assert.ok(seedPm && ownPm, '测试前提:前缀与 own 分属两天')
    const seedTotals = Object.values(seedPm).reduce((acc, row) => {
      acc.input += row.input; acc.output += row.output; acc.cacheRead += row.cacheRead; acc.cacheWrite += row.cacheWrite; acc.reasoning += row.reasoning
      acc.calls += row.calls; acc.cost += row.cost; acc.apiCost += row.apiCost; acc.costCny = (acc.costCny ?? 0) + row.costCny
      return acc
    }, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, calls: 0, cost: 0, apiCost: 0, costCny: 0 })
    const ownTotals = Object.values(ownPm).reduce((acc, row) => {
      acc.input += row.input; acc.output += row.output; acc.cacheRead += row.cacheRead; acc.cacheWrite += row.cacheWrite; acc.reasoning += row.reasoning
      acc.calls += row.calls; acc.cost += row.cost; acc.apiCost += row.apiCost
      return acc
    }, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, calls: 0, cost: 0, apiCost: 0 })
    const bucket = pm => Object.fromEntries(Object.entries(pm).map(([key, row]) => [key, { ...row }]))
    const pollutedSession = { id: 'sealed-sess', ...seedTotals, byProviderModel: bucket(seedPm) }
    const seedDayEntry = { date: seedDay, ...seedTotals, byProviderModel: bucket(seedPm), sessions: [pollutedSession, { id: 'parent-sess', input: 10, output: 1, calls: 1, cost: 1, byProviderModel: {} }] }
    const ownSession = { id: 'sealed-sess', ...ownTotals, byProviderModel: bucket(ownPm) }
    const ownDayEntry = { date: ownDay, ...ownTotals, byProviderModel: bucket(ownPm), sessions: [ownSession] }
    const ledger = new Ledger(cfg, { [seedDay]: seedDayEntry, [ownDay]: ownDayEntry }, join(root, 'ledger.json'))
    let scheduled = 0
    ledger.scheduleWrite = () => { scheduled += 1 }

    mkdirSync(join(root, 'sessions', '--proj--', 'sealed-sess'), { recursive: true })
    writeFileSync(join(root, 'sessions', '--proj--', 'sealed-sess', 'session.jsonl'), sealedRecords.map(row => JSON.stringify(row)).join('\n') + '\n')
    mkdirSync(join(root, 'sessions', '--proj--', 'plain-sess'), { recursive: true })
    writeFileSync(join(root, 'sessions', '--proj--', 'plain-sess', 'session.jsonl'), ordinaryRecords.map(row => JSON.stringify(row)).join('\n') + '\n')

    const repaired = await repairSealedVolumeSeed(ledger, join(root, 'sessions'))
    assert.equal(repaired.sessions, 1, '只清洗封卷会话')
    assert.equal(repaired.days, 1)
    assert.equal(repaired.calls, seedTotals.calls)
    const afterSession = seedDayEntry.sessions.find(row => row.id === 'sealed-sess')
    assert.equal(afterSession.calls, 0, '种子桶扣至 0')
    assert.ok(afterSession.input === 0 && Math.abs(afterSession.cost) < 1e-12)
    assert.equal(seedDayEntry.sessions.find(row => row.id === 'parent-sess').calls, 1, '父会话条目不动')
    assert.equal(ownDayEntry.sessions[0].calls, 1, 'own 日条目不动')
    assert.ok(scheduled >= 1)
    const snapshot = JSON.stringify(ledger.days)
    const again = await repairSealedVolumeSeed(ledger, join(root, 'sessions'))
    assert.equal(again.sessions, 0, '第二次运行不重复扣减')
    assert.equal(JSON.stringify(ledger.days), snapshot, '重跑账本不变')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

console.log('[ok] 封卷新卷种子前缀去重(回放/投影/清洗/普通与 subagent 不误伤/幂等)通过')
