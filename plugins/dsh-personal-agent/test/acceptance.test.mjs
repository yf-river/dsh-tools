import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

function fakeCtx({ resolveAgent } = {}) {
  let handler = null
  const tools = new Map()
  const prompts = []
  const followups = []
  const events = {}
  const ctx = {
    logger: () => ({ info() {}, warn() {}, error() {} }),
    get(name) {
      if (name === 'webServer') return { register(route) { handler = route.handler; return () => {} } }
      if (name === 'tools') return { register(def) { tools.set(def.name, def) } }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      if (name === 'sessionController') return {
        create: async () => ({ sessionId: 'sec-1' }), rename: async () => {}, selectModel: async () => {},
        prompt: async (req) => { prompts.push(req); return { accepted: true } },
        ...(resolveAgent ? { resolveAgent } : {}),
      }
      if (name === 'workspaceRegistry') return { create: async () => ({ id: 'ws-1' }) }
      return undefined
    },
    on(name, cb) { events[name] = cb; return () => {} },
    inject(deps, cb) { if (Array.isArray(deps)) { if (deps.includes('webServer')) cb({ webServer: ctx.get('webServer'), effect: ctx.effect }); else if (deps.includes('tools')) cb({ tools: ctx.get('tools') }); return } cb(ctx) },
    effect(fn) { return fn() },
  }
  return {
    ctx, tools, prompts, followups, events,
    tool: (name, args, exec = {}) => tools.get(name).execute(args, exec),
    attachSecretary: () => events['agent/created']({ agent: { session: { id: 'sec-1' }, ctx: { tools: ctx.get('tools') } } }),
    request: (body) => new Promise((resolve) => {
      const res = { writeHead() {}, end(payload) { resolve(JSON.parse(String(payload))) } }
      const req = { method: 'POST', url: '/plugin/dsh-personal-agent', headers: {}, on(event, cb) { if (event === 'data') cb(Buffer.from(JSON.stringify(body))); if (event === 'end') cb() } }
      handler(req, res, { principal: { kind: 'owner' } })
    }),
  }
}

function setupState(dir, state) {
  mkdirSync(join(dir, 'personal-agent'), { recursive: true })
  const stateFile = join(dir, 'personal-agent', 'state.json')
  writeFileSync(stateFile, JSON.stringify({ version: 2, secretarySessionId: 'sec-1', secretarySessionNamed: true, tasks: state.tasks || [], decisions: [], approvals: [], gate: [], chat: [], handled: [], streams: [], learningLog: [], suggestions: [], consultations: [] }))
  return stateFile
}

test('integration: acceptTask route merges same-delivery tasks and records one in-app notice without waking chat', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-accept-int-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [
      { id: 't1', title: '第一次拆分任务', deliveryId: 'delivery-1', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', report: '已热加载，8081 验证通过', events: [] },
      { id: 't2', title: '追加任务', deliveryId: 'delivery-1', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', report: '需要启用插件并重启生产后生效', events: [] },
      { id: 't3', title: '无关任务', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', report: '不需要处理', events: [] },
    ] })
    const { ctx, request, prompts, followups } = fakeCtx({ resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) })
    apply(ctx, { stateFile })
    const first = await request({ action: 'acceptTask', id: 't1' })
    assert.equal(first.ok, true)
    assert.deepEqual(first.acceptedIds, ['t1', 't2'])
    assert.equal(first.notified, true)
    assert.equal(followups.length, 0); assert.equal(prompts.length, 0)
    const notice = first.state.gate.find(g => String(g.key).startsWith('accept-notice:'))
    assert.ok(notice); assert.equal(notice.tier, 'inapp')
    assert.match(notice.reason, /第一次拆分任务/); assert.match(notice.reason, /追加任务/)
    assert.match(notice.reason, /汇报摘要：已热加载/); assert.match(notice.reason, /生效方式：已热加载/); assert.match(notice.reason, /需要启用插件或重启生产/)
    const t1 = first.state.tasks.find(t => t.id === 't1'); const t2 = first.state.tasks.find(t => t.id === 't2'); const t3 = first.state.tasks.find(t => t.id === 't3')
    assert.equal(t1.state, 'done'); assert.equal(t1.flagText, '已验收'); assert.equal(t1.effectiveAt, undefined); assert.ok(t1.acceptedAt)
    assert.equal(t2.flagText, '已验收'); assert.equal(t3.state, 'doing')
    const second = await request({ action: 'acceptTask', id: 't1' })
    assert.equal(second.notified, false); assert.equal(followups.length, 0); assert.equal(prompts.length, 0)
    assert.equal(second.state.gate.filter(g => String(g.key).startsWith('accept-notice:')).length, 1)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.tasks.find(t => t.id === 't1').acceptNotifiedAt > 0, true)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('integration: acceptance records the internal notice in-app even when no chat delivery channel exists', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-accept-fail-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [{ id: 't1', title: '通知失败不影响验收', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', report: '需要重启生产', events: [] }] })
    const { ctx, request, prompts, followups } = fakeCtx({ resolveAgent: async () => { throw new Error('boom') } })
    apply(ctx, { stateFile })
    const body = await request({ action: 'acceptTask', id: 't1' })
    assert.equal(body.ok, true); assert.equal(body.notified, true)
    const t = body.state.tasks.find(x => x.id === 't1')
    assert.equal(t.state, 'done'); assert.equal(t.flagText, '已验收')
    assert.equal(prompts.length, 0); assert.equal(followups.length, 0)
    const notice = body.state.gate.find(g => String(g.key).startsWith('accept-notice:'))
    assert.ok(notice); assert.match(notice.reason, /内部通知/)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('acceptance notice is not sent again after a worker-review or secretary acceptance', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-accept-merged-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [
      { id: 'r1', title: '秘书已复核验收', owner: 'ai', state: 'done', flag: 'done', flagText: '已验收', acceptedBy: 'secretary', review: { state: 'accepted', basis: 'worker-review' }, report: '已热加载', events: [] },
      { id: 'r2', title: '旧的插件复核验收', owner: 'ai', state: 'done', flag: 'done', flagText: '已验收', acceptedBy: 'secretary', review: { state: 'accepted', basis: 't1:123' }, report: '已热加载', events: [] },
      { id: 'r3', title: '人工验收照常通知', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', report: '已热加载', events: [] },
    ] })
    const { ctx, tools, tool, prompts, followups, attachSecretary } = fakeCtx({ resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) })
    apply(ctx, { stateFile })
    attachSecretary()
    await new Promise(resolve => setTimeout(resolve, 20))
    const res = await tool('task_accept', { id: 'r3' })
    assert.match(res.text, /已验收（待核对生效）/)
    assert.match(res.text, /验收后不再另发验收通知/)
    assert.doesNotMatch(res.text, /已通知人生搭子核对生产/)
    assert.equal(followups.length, 0); assert.equal(prompts.length, 0)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    const notice = saved.gate.find(g => String(g.key).startsWith('accept-notice:'))
    assert.ok(notice); assert.match(notice.reason, /人工验收照常通知/)
    assert.doesNotMatch(notice.reason, /秘书已复核验收|旧的插件复核验收/)
    // 再次调用 task_accept 也不会补发验收通知
    const again = await tool('task_accept', { id: 'r3' })
    assert.match(again.text, /没找到可验收的任务/)
    assert.equal(saved.gate.filter(g => String(g.key).startsWith('accept-notice:')).length, 1)
    assert.equal(followups.length, 0)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('integration: task_effective and task_accept tools update lifecycle without marking effective too early', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-eff-tools-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [
      { id: 't1', title: '工具链路', deliveryId: 'g1', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', report: '已热加载', events: [] },
      { id: 't2', title: '工具链路续', deliveryId: 'g1', owner: 'ai', state: 'doing', flag: 'done', flagText: '待验收', report: '已热加载', events: [] },
    ] })
    const { ctx, tools, tool, prompts, followups, attachSecretary } = fakeCtx({ resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) })
    apply(ctx, { stateFile })
    attachSecretary()
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.ok(tools.has('task_effective'))
    const early = await tool('task_effective', { id: 't1', evidence: '还没验收' })
    assert.match(early.text, /还没验收/)
    const accepted = await tool('task_accept', { id: 't1' })
    assert.match(accepted.text, /已验收（待核对生效）/)
    assert.match(accepted.text, /共 2 个任务一并验收/)
    assert.equal(followups.length, 0); assert.equal(prompts.length, 0)
    const eff = await tool('task_effective', { id: 't1', evidence: '8080 日志显示已加载新代码', method: 'hot-reload' })
    assert.match(eff.text, /已标记已生效/)
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.ok(saved.tasks.find(x => x.id === 't1').effectiveAt > 0)
    assert.ok(saved.tasks.find(x => x.id === 't2').effectiveAt > 0)
    assert.equal(saved.tasks.find(x => x.id === 't1').effectiveEvidence, '8080 日志显示已加载新代码')
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})

test('integration: secretary task_accept accepts batched followers of the same delivery and releases stranded ones on reconcile', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-batched-accept-')); const prevHome = process.env.DSH_HOME; process.env.DSH_HOME = dir
  try {
    const stateFile = setupState(dir, { tasks: [
      { id: 'lead', title: '计时需求补充', deliveryId: 'delivery-b', owner: 'ai', state: 'doing', flag: 'run', flagText: '秘书复核中', finishedAt: 300, report: 'lead 汇报', review: { id: 'lead:300', state: 'notified', batch: ['follower', 'lead'] }, events: [] },
      { id: 'follower', title: '计时修复', deliveryId: 'delivery-b', owner: 'ai', state: 'doing', flag: 'run', flagText: '随交付复核中', finishedAt: 200, report: 'follower 汇报', review: { id: 'follower:200', state: 'batched', batchLead: 'lead' }, events: [] },
      { id: 'stranded', title: '另一交付的跟随任务', deliveryId: 'delivery-c', owner: 'ai', state: 'doing', flag: 'run', flagText: '随交付复核中', finishedAt: 100, report: 'stranded 汇报', review: { id: 'stranded:100', state: 'batched', batchLead: 'gone-lead' }, events: [] },
    ] })
    const { ctx, tool, followups, attachSecretary } = fakeCtx({ resolveAgent: async () => ({ agent: { followup: (msg) => followups.push(msg) } }) })
    apply(ctx, { stateFile })
    attachSecretary()
    await new Promise(resolve => setTimeout(resolve, 20))
    const res = await tool('task_accept', { id: 'lead', note: '证据齐全' }, { agent: { session: { id: 'sec-1' } } })
    assert.match(res.text, /已验收（待核对生效）/)
    assert.match(res.text, /共 2 个任务一并验收/)
    let saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    for (const id of ['lead', 'follower']) {
      const t = saved.tasks.find(x => x.id === id)
      assert.equal(t.state, 'done'); assert.equal(t.flag, 'done'); assert.equal(t.flagText, '已验收')
      assert.equal(t.acceptedBy, 'secretary'); assert.equal(t.review.state, 'accepted'); assert.ok(t.acceptedAt > 0)
    }
    assert.equal(saved.tasks.find(x => x.id === 'follower').report, 'follower 汇报')
    assert.equal(saved.tasks.find(x => x.id === 'follower').finishedAt, 200)
    assert.equal(saved.tasks.find(x => x.id === 'follower').acceptedAt, saved.tasks.find(x => x.id === 'lead').acceptedAt)
    // 启动后 reconcile 已把失去 lead 的 batched 任务释放回待验收；报告和完成时间不能丢
    const stranded = saved.tasks.find(x => x.id === 'stranded')
    assert.equal(stranded.state, 'doing'); assert.equal(stranded.flag, 'done'); assert.equal(stranded.flagText, '待验收')
    assert.equal(stranded.review.state, 'skipped'); assert.equal(stranded.report, 'stranded 汇报'); assert.equal(stranded.finishedAt, 100)
    // 幂等：重复验收不再返回任何任务
    const again = await tool('task_accept', { id: 'lead' }, { agent: { session: { id: 'sec-1' } } })
    assert.match(again.text, /没找到可验收的任务/)
  } finally { if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome; rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 20 }) }
})
