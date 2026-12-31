import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
const HANDBOOK = readFileSync('/data/ida/openviking/data/viking/default/user/default/memories/preferences/default/人生搭子秘书工作手册.md', 'utf8')
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply } from '../index.js'
import { normalizeTaskCard, renderTaskCard } from '../lib/core.mjs'

function secretaryPrompt() {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const start = src.indexOf('export const SECRETARY_PROMPT = [')
  assert.ok(start >= 0, 'SECRETARY_PROMPT array not found')
  return src.slice(start, src.indexOf('].join', start))
}
test('secretary prompt keeps the clarification and dispatch map', () => {
  const block = secretaryPrompt()
  for (const k of ['【先想清楚，再问】', '答案会改变接下来怎么做才问', '信息再小，只要有歧义、不明确、不清晰也用 ask_user_question 问清', '按工作手册「二、出卡规范」出卡', '用户确认前不调用 task_create、不派 Worker、不改代码']) assert.ok(block.includes(k), 'prompt missing: ' + k)
  assert.ok(!block.includes('工作方式：'))
})

test('handbook carries the named card sections', () => {
  for (const f of ['①【元信息】', '②【要做什么】', '③【为什么做，要解决什么问题】', '④【怎么算做完】', '⑤【不做什么 / 边界】']) assert.ok(HANDBOOK.includes(f), 'missing card field ' + f)
  assert.ok(HANDBOOK.includes('涉及发版部署、删数据、git push、重启生产这类动作时'))
})

test('default one card and Teams parallelism stay in the prompt', () => {
  const block = secretaryPrompt()
  assert.ok(block.includes('默认一件要办的事一张卡，卡内事项交给 Worker 内 Teams 并行'))
  assert.ok(block.includes('只有几件事各自能独立验收、独立合并时才出多张卡'))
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
  for (const k of ['按工作手册「二、出卡规范」出卡', '用户确认前不调用 task_create、不派 Worker、不改代码', '默认一件要办的事一张卡，卡内事项交给 Worker 内 Teams 并行', '状态快照就是实情']) assert.ok(prompt.includes(k), 'assembled prompt missing: ' + k)
  for (const k of ['按工作手册「二、出卡规范」出卡', '⑤【不做什么 / 边界】写清替换范围与旧实现退场清单']) assert.ok(prompt.includes(k), 'assembled prompt missing: ' + k)
  assert.doesNotMatch(prompt, /新建项目一律用中文名|七栏结构不变/)
  const card = normalizeTaskCard({ what: '修 A', project: 'CWE' })
  assert.equal(card.project, 'CWE')
  assert.match(renderTaskCard(card), /所属项目：CWE/)
  } finally { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})
