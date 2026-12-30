import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { apply, WORKER_LEAN_RULES, SECRETARY_DISPATCH_RULES, multiGoalDispatchHint } from '../index.js'

function harness(dir) {
  const events = {}
  const workerPrompts = []
  let assemble = null
  const tools = new Map()
  const scoped = { register(d) { tools.set(d.name, d); return () => tools.delete(d.name) }, restrict() { return () => {} } }
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register() { return () => {} } }
      if (name === 'agents') return { get: () => ({ session: {}, ctx: { tools: {} } }), list: () => [] }
      if (name === 'sessionController') return {
        create: async () => ({ sessionId: 'worker-lean' }), rename: async () => {}, selectModel: async () => {},
        prompt: async (req) => { workerPrompts.push(req); return { accepted: true } },
      }
      if (name === 'workspaceRegistry') return { list: () => [{ id: 'ws-1', path: dir }], get: () => ({ id: 'ws-1', path: dir }), create: async () => ({ id: 'ws-1', path: dir }) }
      return undefined
    },
    on(name, cb) { if (name === 'system-prompt/assemble') assemble = cb; (events[name] = events[name] || []).push(cb); return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: { register() {} } }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  ctx.effect = (fn) => fn()
  return {
    ctx, workerPrompts, getAssemble: () => assemble,
    tool: async (name, args) => {
      for (const cb of events['agent/created'] || []) await cb({ agent: { session: { id: 'sec-1' }, ctx: { tools: { ctx: { tools: scoped }, restrict() { return () => {} } } } } })
      const def = tools.get(name)
      assert.ok(def, 'tool registered: ' + name)
      return def.execute(args, {})
    },
  }
}

function env(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pa-lean-'))
    mkdirSync(join(dir, 'personal-agent'), { recursive: true })
    writeFileSync(join(dir, 'personal-agent', 'state.json'), JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, streams: [], tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], learningLog: [], suggestions: [], consultations: [] }))
    const prev = process.env.DSH_HOME
    process.env.DSH_HOME = dir
    try { await fn(dir) } finally { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
  }
}

test('WORKER_LEAN_RULES carries minimal-deliverable, dry-run, one-deliverable rules', () => {
  for (const k of ['最小可交付优先', '先复现/确认最小改动→验证→按固定汇报交回', '额外发现只记进「范围外动作」或「新问题」', '替换式任务按删除清单验收，不以新增一层实现代替旧实现退场', '先用 3 个样本做小范围 dry-run 确认规则', '写成一个脚本一次全量模拟', '禁止十几条临时命令反复手算预算/归因', '预算临界先截断并汇报', '一次只做一个交付物', '不同任务不要共用一个 deliveryId 串行排队']) {
    assert.ok(WORKER_LEAN_RULES.includes(k), 'WORKER_LEAN_RULES missing: ' + k)
  }
  assert.ok(!WORKER_LEAN_RULES.includes('约 30 分钟'), 'must not ask Worker to hand back after 30 minutes')
  assert.ok(!WORKER_LEAN_RULES.includes('task_step'), 'must not require progress reporting')
})

test('SECRETARY_PROMPT includes dispatch item 16 with split/deliveryId/dry-run rules and keeps 1-15', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-lean-sec-'))
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, streams: [], tasks: [], decisions: [], approvals: [], gate: [], chat: [], handled: [], learningLog: [], suggestions: [], consultations: [] }))
  const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const h = harness(dir)
    apply(h.ctx, { stateFile })
    await new Promise(r => setTimeout(r, 20))
    const assemble = h.getAssemble()
    assert.equal(typeof assemble, 'function')
    const result = await assemble({ sections: [] }, { session: { id: 'sec-1' } }, async () => ({ sections: [] }))
    const prompt = result.sections.find(s => s.name === 'personal-agent:secretary-persona')?.text || ''
    for (const k of ['一个任务只放一个可独立验收的交付物', '修 bug+回填+清理+审计这类多目标拆成多张任务卡', '确需同一次验收才共用 deliveryId', '无关任务不要用 relatedTaskId 串在同一次交付', '范围外只记不改、先给最小可交付', '先小样本 dry-run，再用一个脚本一次算清；交回 dry-run 报告与预算数量', '纯文档/静态 HTML 不传 skills', "传 ['ui']", "传 ['ui','dsh-restart']", "传 ['dsh-restart']", '不要依赖自动匹配']) {
      assert.ok(prompt.includes(k), 'SECRETARY_PROMPT missing: ' + k)
    }
    assert.ok(prompt.includes('16. 派活减负'))
    assert.ok(prompt.includes('派活不做事前写范围预测'))
    for (const n of ['1. 理解先于回答', '8. Worker 完成后由你复核', '11. 分清', '14. 任务卡是派活的载体', '15. 对照任务卡验收']) assert.ok(prompt.includes(n), 'missing item ' + n)
    assert.ok(prompt.includes('17. 换架构 / 换实现按首次实现来做'))
    assert.match(prompt, /换架构 \/ 换实现按首次实现来做/)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('worker brief from spawnWorkerNow includes lean rules', env(async (dir) => {
  const stateFile = join(dir, 'personal-agent', 'state.json')
  const h = harness(dir)
  apply(h.ctx, { stateFile })
  await new Promise(r => setTimeout(r, 20))
  const out = await h.tool('task_create', { title: '修复按钮文案', detail: '只改 client.js 的按钮文案，范围外只记不改。' })
  assert.match(out.text, /已创建任务/)
  const prompt = h.workerPrompts.map(p => p.content.map(c => c.text || '').join('\n')).join('\n')
  assert.ok(prompt.includes(WORKER_LEAN_RULES))
  for (const k of ['最小可交付优先', '先用 3 个样本做小范围 dry-run 确认规则', '写成一个脚本一次全量模拟', '一次只做一个交付物', '不同任务不要共用一个 deliveryId 串行排队']) assert.ok(prompt.includes(k), 'brief missing: ' + k)
  assert.ok(!prompt.includes('约 30 分钟'), 'brief must not ask Worker to hand back after 30 minutes')
  assert.ok(!prompt.includes('task_step'), 'brief must not require task_step progress reporting')
  assert.ok(!prompt.includes('提醒：标题/说明里似乎包含多个独立动作目标'), 'single-goal task must not get split hint')
}))

test('multiGoalDispatchHint flags multi-action titles only', () => {
  assert.equal(multiGoalDispatchHint('修复登录+回填旧数据+清理日志+审计权限', ''), true)
  assert.equal(multiGoalDispatchHint('修复并回填', '修按钮+回填旧数据'), true)
  assert.equal(multiGoalDispatchHint('修一个按钮', '只改 client.js'), false)
  assert.equal(multiGoalDispatchHint('功能A+B', '做两件展示'), false)
  assert.equal(multiGoalDispatchHint('修复登录', '只改 client.js 的按钮文案，范围外只记不改。'), false)
})

test('task_create adds split reminder for multi-goal task and not for normal task', env(async (dir) => {
  const stateFile = join(dir, 'personal-agent', 'state.json')
  const h = harness(dir)
  apply(h.ctx, { stateFile })
  await new Promise(r => setTimeout(r, 20))
  const multi = await h.tool('task_create', { title: '修复登录+回填旧数据+清理日志+审计权限', detail: '四件事一起做。' })
  assert.match(multi.text, /已创建任务/)
  assert.match(multi.text, /提醒：标题\/说明里似乎包含多个独立动作目标；建议拆成多张任务卡/)
  const single = await h.tool('task_create', { title: '修一个按钮文案', detail: '只改 client.js 的按钮文案。' })
  assert.match(single.text, /已创建任务/)
  assert.doesNotMatch(single.text, /多个独立动作目标/)
}))