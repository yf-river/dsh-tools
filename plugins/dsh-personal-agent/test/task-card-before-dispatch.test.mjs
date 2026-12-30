import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply, SECRETARY_DISPATCH_RULES } from '../index.js'
import { normalizeTaskCard, renderTaskCard } from '../lib/core.mjs'

function secretaryPrompt() {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const start = src.indexOf('const SECRETARY_PROMPT = [')
  assert.ok(start >= 0, 'SECRETARY_PROMPT array not found')
  return src.slice(start, src.indexOf('].join', start))
}

test('item 13 narrows card exemptions: only 1-2 step read-only answers and unique minimal actions', () => {
  const block = secretaryPrompt()
  for (const k of ['只有 1–2 步能只读答清的随手问答/小事、咨询', '复述用户确切指令且做法唯一的最小动作', '可以不建任务、不出卡', '凡是要交给 Worker 动工的任务一律先给七栏任务卡并等用户确认', '自动修复授权或既往同意不是长期免卡通行证', '“同意”“可以”“两个都做”“帮我看看”“按这个改”“就这么办”等短句不算免卡', '讨论中不改代码、不派任务、不调用 task_create', '确认方案后才执行，卡确认后才 task_create', '澄清只在答案会改变做法时问', '问完必须把结论落到卡上', '不把沉默当成卡片确认']) assert.ok(block.includes(k), 'item 13 missing: ' + k)
  assert.ok(!block.includes('的明确指令都不拦，直接办'), 'wide explicit-instruction exemption must be gone')
  assert.ok(block.includes('这个答案会不会改变我接下来怎么做') && block.includes('不设“最多问 N 个”的限额'))
})

test('item 13 covers four dispatch scenarios plus internal follow-ups', () => {
  const block = secretaryPrompt()
  const item13 = block.slice(block.indexOf("'13. 派活前先出卡"), block.indexOf("'14. 任务卡是派活的载体"))
  for (const scenario of ['新想法', '明确指令', '多步只读查因', '建议卡采纳后落实', '复盘改进', '衔接修正', '实验', '内部发起的落实/调研/衔接修正']) assert.ok(item13.includes(scenario), 'item 13 missing scenario: ' + scenario)
  assert.ok(item13.includes('不能据此直接建任务或派 Worker'))
})

test('item 14 keeps the seven-field card, no-padding rule and pre-confirmation dispatch ban', () => {
  const block = secretaryPrompt()
  for (const f of ['①要做什么', '②要解决什么', '③怎么算做完', '④不做什么 / 边界', '⑤怎么验证', '⑥需要你定的', '⑦结尾请用户回“可以”或改哪条']) assert.ok(block.includes(f), 'missing card field ' + f)
  for (const k of ['七栏加「所属项目」元信息一栏，每栏简短、不填满不凑', '不硬凑', '不要凑', '用户确认前不调用 task_create、不派 Worker、不改代码', '确认前不调用 task_create、不派 Worker', '把任务卡写进 task_create 的 card（含 project，按卡内容自然填）', 'detail 写清目标、交付物、边界与怎么算完成，并传 plan / goal / skills', '用户确认前不调用 task_create']) assert.ok(block.includes(k), 'item 14 missing: ' + k)
})

test('item 14 requires read-only investigations to show the investigation method in field 5', () => {
  const block = secretaryPrompt()
  for (const k of ['多步只读查因类任务（如“帮我看看 cwt 为什么失败了”）也要出卡', '⑤怎么验证里写清大致会怎么查（查哪些来源、看什么证据、什么算查清）', '让用户先知道查法', '只读查因写清查哪些来源、看什么证据、什么算查清', '1–2 步能只读答清的随手问答不建任务也不出卡']) assert.ok(block.includes(k), 'read-only card rule missing: ' + k)
})

test('dispatch item 16 keeps split rules and defers to card confirmation', () => {
  for (const k of ['一个任务只放一个可独立验收的交付物', '修 bug+回填+清理+审计这类多目标拆成多张任务卡', '仍须先按第 13/14 条出卡确认', '确认前不调用 task_create、不派 Worker']) assert.ok(SECRETARY_DISPATCH_RULES.includes(k), 'item 16 missing: ' + k)
})

test('assembled secretary persona prompt contains the narrowed card rules', async () => {
  const events = {}
  let assemble = null
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register() { return () => {} } }
      if (name === 'agents') return { get: () => ({ session: {}, ctx: { tools: {} } }), list: () => [] }
      if (name === 'sessionController') return { create: async () => ({ sessionId: 'worker' }), rename: async () => {}, selectModel: async () => {}, prompt: async () => ({ accepted: true }) }
      if (name === 'workspaceRegistry') return { list: () => [], get: () => ({}), create: async () => ({}) }
      return undefined
    },
    on(name, cb) { if (name === 'system-prompt/assemble') assemble = cb; (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  ctx.effect = (fn) => fn()
  const dir = mkdtempSync(join(tmpdir(), 'pa-card-prompt-'))
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    const stateFile = join(dir, 'personal-agent', 'state.json')
    writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, streams: [], tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], learningLog: [], suggestions: [], consultations: [] }))
    apply(ctx, { stateFile })
    await new Promise(r => setTimeout(r, 20))
    const result = await assemble({ sections: [] }, { session: { id: 'sec-1' } }, async () => ({ sections: [] }))
  const prompt = result.sections.find(s => s.name === 'personal-agent:secretary-persona')?.text || ''
  for (const k of ['凡是要交给 Worker 动工的任务一律先给七栏任务卡并等用户确认', '多步只读查因类任务', '讨论中不改代码、不派任务、不调用 task_create', '仍须先按第 13/14 条出卡确认', '不填满不凑']) assert.ok(prompt.includes(k), 'assembled prompt missing: ' + k)
  for (const k of ['项目名取长期存在的系统 / 平台 / 能力域', '最终以用户卡上确认的「所属项目」为准', '17. 换架构 / 换实现按首次实现来做', '七栏加「所属项目」元信息一栏', '④不做什么 / 边界（明确排除项；替换式任务写「旧实现退场清单」）', '替换式任务写「全仓检索旧符号无残留 + 当前链路单测/真实会话通过」']) assert.ok(prompt.includes(k), 'assembled prompt missing: ' + k)
  assert.doesNotMatch(prompt, /新建项目一律用中文名|七栏结构不变/)
  const card = normalizeTaskCard({ what: '修 A', project: 'CWE' })
  assert.equal(card.project, 'CWE')
  assert.match(renderTaskCard(card), /所属项目：CWE/)
  } finally { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})
