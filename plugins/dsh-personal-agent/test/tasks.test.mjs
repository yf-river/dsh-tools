import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed, ensureState, ensureTaskShape, addTaskEvent, createHumanTask, answerHumanTask, createAdapterRegistry, setNow } from '../lib/core.mjs'
import { makeTaskFromSource, decideSink, pickSkillsFor, normalizeRetro, createDefaultRegistry, clipCardText, semanticCardOptions, buildSuggestionCard } from '../lib/adapters.mjs'
import { applyRetroFindings, recordSuggestionFeedback, shouldSkipSuggestion, repairSuggestionRejectRecords } from '../lib/learning.mjs'
import { buildRetroPrompt } from '../lib/retro.mjs'

test('ensureTaskShape backfills new fields on old task records', () => {
  const s = createSeed()
  s.tasks.push({ id: 't1', title: '旧任务', state: 'doing', flag: 'run', flagText: '运行中' })
  const back = ensureState(JSON.parse(JSON.stringify(s)))
  const t = back.tasks[0]
  assert.equal(t.owner, 'ai'); assert.equal(t.kind, 'work'); assert.deepEqual(t.childIds, []); assert.deepEqual(t.events, [])
  assert.equal(t.waiting.on, null); assert.equal(t.source.adapter, 'dsh-session'); assert.equal(t.executor.adapter, 'dsh-worker'); assert.deepEqual(t.skills, [])
  assert.deepEqual(back.learningLog, []); assert.deepEqual(back.suggestions, [])
})

test('addTaskEvent appends once per key and keeps order', () => {
  const s = createSeed(); s.tasks.push({ id: 't1', title: 'x' })
  assert.ok(addTaskEvent(s, 't1', 'dispatched', { key: 'd1' }))
  assert.equal(addTaskEvent(s, 't1', 'dispatched', { key: 'd1' }), null)
  addTaskEvent(s, 't1', 'report', { key: 'r1', text: 'done' })
  assert.deepEqual(s.tasks[0].events.map(e => e.type), ['dispatched', 'report'])
  assert.equal(addTaskEvent(s, 'missing', 'x'), null)
})

test('creating a human task for a parent pauses the parent on human; answering resumes it exactly once', () => {
  const s = createSeed()
  const parent = makeTaskFromSource('dsh-session', { title: '发布核对', state: 'doing', flag: 'run', flagText: '运行中' })
  s.tasks.push(parent)
  const child = createHumanTask(s, { title: '灰度口径按哪种核对？', parentTaskId: parent.id, reason: '你更清楚发布单', options: [{ label: '按建议办', value: 'accept' }, { label: '先放着', value: 'later' }], at: 1000 })
  assert.equal(child.owner, 'human'); assert.equal(child.kind, 'decision'); assert.equal(child.status, 'open')
  assert.equal(parent.waiting.on, 'human')
  assert.ok(parent.childIds.includes(child.id))
  assert.ok(parent.events.some(e => e.type === 'question'))
  const first = answerHumanTask(s, child.id, 'accept', 2000)
  assert.ok(first); assert.equal(first.answer.label, '按建议办')
  assert.equal(child.status, 'done'); assert.equal(child.answerValue, 'accept')
  assert.equal(child.events.filter(e => e.type === 'answered').length, 1)
  assert.equal(parent.waiting.on, 'worker'); assert.equal(parent.state, 'doing'); assert.equal(parent.flag, 'run')
  assert.ok(parent.events.some(e => e.type === 'resumed'))
  // 同一个决定点再回一遍：不再处理、不重复记
  const eventsBefore = parent.events.length
  assert.equal(answerHumanTask(s, child.id, 'accept', 3000), null)
  assert.equal(parent.events.length, eventsBefore)
})

test('answering "later" records the choice but does not auto-resume the parent', () => {
  const s = createSeed()
  const parent = makeTaskFromSource('dsh-session', { title: 'P', state: 'doing', flag: 'run', flagText: '运行中' }); s.tasks.push(parent)
  const child = createHumanTask(s, { title: 'Q', parentTaskId: parent.id, options: ['accept', 'later', 'reject'], at: 1000 })
  const out = answerHumanTask(s, child.id, 'later', 2000)
  assert.ok(out); assert.equal(out.task.status, 'done'); assert.equal(out.task.answerValue, 'later')
  assert.equal(out.task.events.filter(e => e.type === 'answered').length, 1)
  assert.notEqual(parent.flag, 'run')
})

test('sink permission: private skill auto, shared skill / prompt / preference / tool need confirmation', () => {
  assert.deepEqual(decideSink({ target: 'skill' }), { sink: 'dsh-skill', permission: 'auto', scope: 'private' })
  assert.equal(decideSink({ target: 'skill', shared: true }).permission, 'confirm')
  assert.equal(decideSink({ target: 'prompt' }).permission, 'confirm')
  assert.equal(decideSink({ target: 'preference' }).sink, 'openviking-preference')
  assert.equal(decideSink({ target: 'tool' }).sink, 'tool-proposal')
})

test('registry accepts adapters per kind and returns them', () => {
  const reg = createDefaultRegistry()
  const off = reg.register('source', 'fake-im', { start() {} })
  assert.ok(reg.has('source', 'fake-im')); assert.equal(reg.get('source', 'fake-im').start instanceof Function, true)
  off(); assert.equal(reg.has('source', 'fake-im'), false)
  assert.throws(() => reg.register('nope', 'x', {}))
  const r2 = createAdapterRegistry(); r2.register('executor', 'e1', { start() {} }); assert.equal(r2.list('executor').length, 1)
})

test('pickSkillsFor: explicit skills/tags win, case-insensitive, deduped, only from catalog, capped', () => {
  const catalog = [{ name: 'ui', description: '界面设计' }, { name: 'dsh-restart', description: '重启' }, { name: 'sop-init', description: '初始化 SOP 骨架' }, { name: 'tapd-cli', description: 'TAPD queries' }]
  assert.deepEqual(pickSkillsFor({ title: '随便', skills: ['UI', 'ui', ' dsh-restart '] }, catalog), ['ui', 'dsh-restart'])
  assert.deepEqual(pickSkillsFor({ title: '随便', skillTags: ['sop-init', 'not-in-catalog'] }, catalog), ['sop-init'])
  assert.deepEqual(pickSkillsFor({ title: '随便', skills: ['sop-init', 'tapd-cli', 'ui'], skillTags: ['dsh-restart'] }, catalog, 2), ['sop-init', 'tapd-cli'])
})

test('pickSkillsFor: pure doc tasks attach nothing, even when description keywords overlap', () => {
  const catalog = [
    { name: 'ui', description: '界面 页面 样式' },
    { name: 'dsh-restart', description: '重启 插件 配置' },
    { name: 'awesome-dsh-plugin-submit', description: '提交 插件 注册表' },
    { name: 'gongfeng-cli', description: '工蜂 仓库' },
    { name: 'humanizer-cn', description: '中文 文档 润色' }
  ]
  assert.deepEqual(pickSkillsFor({ title: '删掉文档里的一个 HTML 标题', detail: '只改 readme.md，不动代码', steps: ['改 .md 文件', '核对标题'] }, catalog), [])
  assert.deepEqual(pickSkillsFor({ title: '调整方案文档里的文字说明' }, catalog), [])
})

test('pickSkillsFor: UI tasks always get ui + dsh-restart, regardless of catalog order', () => {
  const catalog = [{ name: 'awesome-dsh-plugin-submit', description: '' }, { name: 'dsh-restart', description: '' }, { name: 'ui', description: '' }, { name: 'tapd-cli', description: '' }]
  assert.deepEqual(pickSkillsFor({ title: '改一下插件界面', detail: '窄屏下状态屏溢出' }, catalog), ['ui', 'dsh-restart'])
  assert.deepEqual(pickSkillsFor({ title: '调整 client.js 样式' }, catalog), ['ui', 'dsh-restart'])
  assert.deepEqual(pickSkillsFor({ title: '做 UI 页面并审查' }, catalog), ['ui', 'dsh-restart'])
})

test('pickSkillsFor: runtime plugin code/config tasks get dsh-restart only', () => {
  const catalog = [{ name: 'dsh-restart', description: '' }, { name: 'ui', description: '' }, { name: 'gongfeng-cli', description: '' }, { name: 'tapd-cli', description: '' }, { name: 'awesome-dsh-plugin-submit', description: '' }]
  assert.deepEqual(pickSkillsFor({ title: '修 index.js 的派活逻辑', detail: '改 lib/adapters.mjs 和测试' }, catalog), ['dsh-restart'])
  assert.deepEqual(pickSkillsFor({ title: '更新插件 cordis.patch.yml 配置' }, catalog), ['dsh-restart'])
  assert.deepEqual(pickSkillsFor({ title: '改秘书提示词' }, catalog), ['dsh-restart'])
})

test('pickSkillsFor: submit/gongfeng/tapd only when the task explicitly mentions them', () => {
  const catalog = [{ name: 'awesome-dsh-plugin-submit', description: '' }, { name: 'gongfeng-cli', description: '' }, { name: 'tapd-cli', description: '' }, { name: 'dsh-restart', description: '' }, { name: 'ui', description: '' }]
  assert.deepEqual(pickSkillsFor({ title: '把这个插件提交到 awesome-dsh-plugin' }, catalog), ['dsh-restart', 'awesome-dsh-plugin-submit'])
  assert.deepEqual(pickSkillsFor({ title: '在工蜂提交 MR 并修一个 index.js 问题' }, catalog), ['dsh-restart', 'gongfeng-cli'])
  assert.deepEqual(pickSkillsFor({ title: '查一下 TAPD 需求并改插件代码' }, catalog), ['dsh-restart', 'tapd-cli'])
  assert.deepEqual(pickSkillsFor({ title: '写周报文档', detail: '提到 tapd 但只是引用' }, catalog).includes('tapd-cli'), true)
  assert.deepEqual(pickSkillsFor({ title: '写周报文档', detail: '不碰任何仓库与接口' }, catalog), [])
})

test('normalizeRetro keeps at most two findings with valid dimensions and types', () => {
  const r = normalizeRetro({ findings: [
    { dimension: '路径', type: '走了弯路', evidence: 'e1', suggestion: '先查再改', target: 'skill' },
    { dimension: '乱写', type: '乱写', evidence: 'e2', suggestion: '补检查', target: 'prompt' },
    { dimension: '结果', type: '方案可以更优', suggestion: '第三条应被丢掉', target: 'skill' }
  ] })
  assert.equal(r.findings.length, 2); assert.equal(r.none, false)
  assert.equal(r.findings[0].dimension, '路径'); assert.equal(r.findings[1].dimension, '结果')
  assert.deepEqual(normalizeRetro({ none: true }).findings, [])
  assert.equal(normalizeRetro(null).none, true)
})

test('applyRetroFindings: private skill applied automatically; others become human tasks with suggestion fields', () => {
  const s = createSeed()
  const parent = makeTaskFromSource('dsh-session', { title: '发布核对', state: 'doing', flag: 'run', flagText: '运行中' }); s.tasks.push(parent)
  const appliedCalls = []
  const out = applyRetroFindings(s, parent, [
    { dimension: '路径', type: '走了弯路', evidence: '多翻了三页', suggestion: '先查路由表', target: 'skill', shared: false },
    { dimension: '工具', type: '下次可以更省力', evidence: '手工翻页', suggestion: '做一个发布状态一屏核对工具', target: 'tool', basis: '行业常规做法是先看一屏汇总', gap: '现在要翻三个页面', benefit: '十秒出证据', how: '聚合三个接口', risk: '只读，无风险' }
  ], { applyAuto: (f, sink) => { appliedCalls.push(f.target); return { ok: true, ref: 'viking://user/default/skills/demo/SKILL.md' } } })
  assert.deepEqual(appliedCalls, ['skill'])
  assert.equal(out.applied.length, 1); assert.equal(out.applied[0].applied, true)
  assert.equal(out.created.length, 1)
  const child = out.created[0]
  assert.equal(child.kind, 'suggestion'); assert.equal(child.parentTaskId, parent.id)
  assert.equal(child.options.length, 2)
  assert.deepEqual(child.options.map(o => o.value), ['accept', 'reject'])
  assert.equal(child.options[1].label, '不改')
  assert.equal(child.suggestion.why, '行业常规做法是先看一屏汇总')
  assert.equal(child.suggestion.evidence, '手工翻页')
  assert.equal(parent.waiting.on, 'human')
  assert.ok(s.learningLog.some(e => e.applied === true))
  assert.ok(parent.learning.some(l => l.applied === true))
})

test('shared skill edit requires confirmation instead of auto-applying', () => {
  const s = createSeed()
  const parent = makeTaskFromSource('dsh-session', { title: 'P', state: 'doing', flag: 'run', flagText: '运行中' }); s.tasks.push(parent)
  let called = 0
  const out = applyRetroFindings(s, parent, [{ dimension: '沉淀', type: '方案可以更优', suggestion: '改共享 SOP', target: 'skill', shared: true }], { applyAuto: () => { called++; return { ok: true } } })
  assert.equal(called, 0); assert.equal(out.created.length, 1)
  assert.ok(s.learningLog.some(x => x.dimension === '沉淀' && x.scope === 'shared'))
})

test('suggestion feedback: ordinary reject does not block the dimension; explicit never does', () => {
  const s = createSeed()
  s.suggestions = [{ childId: 'suggest-tool', dimension: '工具', target: 'tool-proposal' }]
  const child = createHumanTask(s, { id: 'suggest-tool', title: '建议：做工具', kind: 'suggestion', suggestion: { why: '省时间', evidence: '重复整理' }, options: ['accept', 'reject', 'never'] })
  assert.equal(shouldSkipSuggestion(s, '工具'), false)
  recordSuggestionFeedback(s, child, 'reject', 1000)
  assert.equal(shouldSkipSuggestion(s, '工具'), false)
  assert.equal(s.suggestionFeedback[0].feedback, 'reject')
  recordSuggestionFeedback(s, child, 'never', 1001)
  assert.equal(shouldSkipSuggestion(s, '工具'), true)
  assert.equal(shouldSkipSuggestion(s, '路径'), false)
})

test('S8 retro findings apply recorded: private skill auto-applied, shared skill waits for confirmation, tool suggestion has five elements', () => {
  const state = createSeed()
  const task = { id: 't1', title: '任务', state: 'done', owner: 'ai' }
  state.tasks.push(task)
  const findings = [
    { dimension: '工具', type: '方案可以更优', evidence: '用了 3 次 bash 才完成', suggestion: '改用专用脚本一步完成', target: 'skill', shared: false, basis: '三步变一步', gap: '多两次调用', benefit: '省 2 次调用', how: '写一个脚本', risk: '低' },
    { dimension: '路径', type: '走了弯路', evidence: '先做错方向再回头', suggestion: '先读文档', target: 'skill', shared: true },
    { dimension: '工具', type: '下次可以更省力', evidence: '重复手工整理', suggestion: '新增整理工具', target: 'tool', basis: '同类任务每周都做', gap: '没有现成工具', benefit: '省半小时', how: '写脚本', risk: '低' }
  ]
  const res = applyRetroFindings(state, task, findings, { at: 100, applyAuto: (f) => f.shared ? { ok: true, ref: 'should-not-run' } : { ok: true, ref: 'ov://skill/1', before: 'old', after: 'new' } })
  assert.equal(res.applied.length, 1)
  assert.equal(res.applied[0].target, 'dsh-skill')
  assert.equal(res.created.length, 2)
  assert.deepEqual(Object.keys(res.created[0].suggestion).sort(), ['evidence', 'why'])
  assert.ok(res.created[1].suggestion.why && res.created[1].suggestion.evidence)
  assert.ok(state.learningLog.some(x => x.dimension === '工具' && x.target === 'tool-proposal'))
  assert.ok(task.learning.some(l => l.applied === true))
  assert.ok(state.learningLog.length >= 3)
});

test('S10 explicit never suppresses same dimension in future', () => {
  const state = createSeed()
  const task = { id: 't2', title: '任务2', state: 'done', owner: 'ai' }
  state.tasks.push(task)
  const child = applyRetroFindings(state, task, [{ dimension: '上下文', type: '走了弯路', suggestion: '先读 skill', target: 'prompt' }], { at: 200 }).created[0]
  recordSuggestionFeedback(state, child, 'never', 300)
  assert.equal(shouldSkipSuggestion(state, '上下文'), true)
  assert.equal(shouldSkipSuggestion(state, '工具'), false)
  assert.equal(state.suggestionFeedback.length, 1)
  assert.ok(state.rejectedSuggestionTypes.includes('上下文'))
});

test('S1-S6 ledger invariants: answered only once, later keeps parent, shared write decision, adapter registry classes', () => {
  const state = createSeed()
  const parent = { id: 'tp', title: '父', state: 'doing', flag: 'run', owner: 'ai' }
  state.tasks.push(parent)
  const child = createHumanTask(state, { title: '问', kind: 'decision', parentTaskId: 'tp', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], recommend: 'a' })
  assert.equal(parent.waiting.on, 'human')
  const first = answerHumanTask(state, child.id, 'a', 10)
  assert.equal(first.answer.value, 'a')
  assert.equal(parent.state, 'doing')
  const second = answerHumanTask(state, child.id, 'b', 11)
  assert.equal(second, null)
  assert.equal(child.answerValue, 'a'); assert.equal(child.events.filter(e => e.type === 'answered').length, 1)
  const parent2 = { id: 'tp2', title: '父2', state: 'doing', flag: 'wait', owner: 'ai' }
  state.tasks.push(parent2)
  const child2 = createHumanTask(state, { title: '问2', kind: 'decision', parentTaskId: 'tp2', options: [{ label: 'A', value: 'a' }, { label: '以后', value: 'later' }] })
  answerHumanTask(state, child2.id, 'later', 12)
  assert.notEqual(parent2.flag, 'run')
  const reg = createDefaultRegistry()
  for (const k of ['source', 'executor', 'sink', 'presentation']) assert.ok(Array.isArray(reg.list(k)))
});


test('retro prompt asks for structured card fields alongside legacy fields', () => {
  const { system } = buildRetroPrompt({ title: 'T', events: [] }, {})
  for (const key of ['cardTitle', 'cardAction', 'cardWhy', 'cardOptions']) assert.match(system, new RegExp(key))
  assert.match(system, /≤24/); assert.match(system, /半个词/)
  for (const key of ['dimension', 'suggestion', 'basis', 'benefit', 'how', 'risk', 'evidence']) assert.match(system, new RegExp(key))
})

test('normalizeRetro keeps structured card fields and truncates on character boundaries with fallbacks', () => {
  const longTitle = '重启判断照 dsh-restart 清单走，不逐项手工检查端口再凭感觉决定要不要重启'
  const r = normalizeRetro({ findings: [
    { dimension: '路径', type: '走了弯路', evidence: 'e1', suggestion: '先查再改', target: 'skill', basis: 'b', gap: 'g', benefit: 'ben', how: 'h', risk: 'r',
      cardTitle: longTitle, cardAction: '在 dsh-restart skill 的「验证」节加一份固定收尾清单，不新建命令，不改现有入口，也不增加额外脚本或依赖，先这么试', cardWhy: '现在 skill 只写了重启后检查 8080 能访问，缺重启前判断和收尾清单，Worker 只能手工探测。改完后照清单走三步就能判断，不用来回问。'.repeat(2),
      cardOptions: [{ label: '按这个改（我派 Worker 落实）', value: 'accept' }, { label: '不用了，以后这类都别再来问我', value: 'reject' }, { label: '乱写', value: 'bad' }, { label: '重复', value: 'accept' }] },
    { dimension: '结果', type: '方案可以更优', evidence: 'e2', suggestion: '采纳这一条改进：先写测试再改，省得返工', target: 'skill' }
  ] })
  assert.equal(r.findings.length, 2)
  const f = r.findings[0]
  assert.ok(f.cardTitle.length <= 24)
  assert.equal(f.cardTitle, '重启判断照 dsh-restart 清单走')
  assert.ok(f.cardAction.length <= 60); assert.match(f.cardAction, /清单/)
  assert.ok(f.cardWhy.length <= 120); assert.match(f.cardWhy, /^现在 skill/)
  assert.deepEqual(f.cardOptions.map(o => o.value), ['accept', 'reject'])
  assert.equal(f.cardOptions[0].label, '按这个改（我派 Worker 落实）')
  assert.ok(f.cardOptions[1].label.length <= 24)
  assert.equal(f.suggestion, '先查再改'); assert.equal(f.basis, 'b'); assert.equal(f.how, 'h')
  const g = r.findings[1]
  assert.equal(g.cardTitle, '先写测试再改，省得返工')
  assert.equal(g.cardAction, '先写测试再改，省得返工')
  assert.equal(g.cardWhy, '')
  assert.equal(g.cardOptions, undefined)
  assert.equal(clipCardText('一二三四五六七八九十', 6), '一二三四五六')
  assert.equal(clipCardText('短句', 6), '短句')
})

test('applyRetroFindings builds structured suggestion cards and keeps legacy suggestions compatible', () => {
  const s = createSeed()
  const parent = makeTaskFromSource('dsh-session', { title: '发布核对', state: 'doing', flag: 'run', flagText: '运行中' }); s.tasks.push(parent)
  const out = applyRetroFindings(s, parent, [
    { dimension: '路径', type: '走了弯路', evidence: '多翻了三页', suggestion: '先查路由表再改', target: 'skill', shared: true,
      cardTitle: '先查路由表再改', cardAction: '在发布前先查路由表，确认入口再动手', cardWhy: '现在直接动手常翻错页，白花三分钟。' },
    { dimension: '工具', type: '下次可以更省力', evidence: '手工翻页', suggestion: '做一个一屏核对工具', target: 'tool', basis: '行业常规做法是先看一屏汇总', gap: '现在要翻三个页面', benefit: '十秒出证据', how: '聚合三个接口', risk: '只读，无风险',
      cardTitle: '做一屏核对工具', cardAction: '聚合三个只读接口，做一屏发布状态核对', cardWhy: '现在要翻三个页面才能拼出证据。', cardOptions: [{ label: '按这个出方案（先看我给的方案再动手）', value: 'accept' }, { label: '先放着', value: 'later' }, { label: '不用（以后同类不再提）', value: 'reject' }] }
  ], { at: 100 })
  assert.equal(out.created.length, 2)
  const first = out.created[0]
  assert.equal(first.title, '先查路由表再改')
  assert.ok(!first.title.includes('采纳这一条改进'))
  assert.equal(first.detail, '在发布前先查路由表，确认入口再动手')
  assert.equal(first.reason, '现在直接动手常翻错页，白花三分钟。')
  assert.equal(first.suggestion.evidence, '多翻了三页')
  assert.equal(first.card.title, '先查路由表再改')
  assert.equal(first.card.action, first.detail)
  assert.equal(first.card.why, first.reason)
  assert.equal(first.card.evidence, '多翻了三页')
  assert.deepEqual(first.options.map(o => o.value), ['accept', 'reject'])
  assert.equal(first.options[0].label, '采纳')
  assert.equal(first.options[1].label, '不改')
  assert.equal(first.recommend, 'accept')
  const tool = out.created[1]
  assert.equal(tool.detail, '聚合三个只读接口，做一屏发布状态核对')
  assert.equal(tool.card.evidence, '手工翻页')
  assert.equal(tool.options[0].label, '采纳')
  assert.equal(tool.options[1].label, '不改')
  assert.deepEqual(tool.options.map(o => o.value), ['accept', 'reject'])
  assert.deepEqual(Object.keys(tool.suggestion).sort(), ['evidence', 'why'])
  assert.match(tool.suggestion.evidence, /手工翻页/)
  // 旧式调用/旧数据：没有结构化字段时也能兜底出动作标题和语义化选项
  const legacy = createHumanTask(s, { title: '采纳这一条改进', kind: 'suggestion', parentTaskId: '', options: ['accept', 'later', 'reject'] })
  assert.equal(legacy.card, undefined)
  const kept = createHumanTask(s, { title: '保留结构化字段', kind: 'suggestion', card: { title: ' 先改   这里 ', action: '改这里', why: '因为省事', evidence: '证据' }, options: ['accept', 'later', 'reject'] })
  assert.deepEqual(kept.card, { title: '先改 这里', action: '改这里', why: '因为省事', evidence: '证据' })
  assert.equal(createHumanTask(s, { title: '空卡片', kind: 'suggestion' }).card, undefined)
  const fallback = buildSuggestionCard({ suggestion: '采纳这一条改进：先读文档再动手', evidence: 'e' }, { isTool: false })
  assert.equal(fallback.card.title, '先读文档再动手')
  assert.equal(fallback.options[0].label, '采纳')
  assert.deepEqual(semanticCardOptions(false, null).map(o => o.value), ['accept', 'reject'])
  assert.equal(semanticCardOptions(false, null)[0].label, '采纳')
  assert.equal(semanticCardOptions(true, null)[0].label, '采纳', 'tool proposals use the same label')
  assert.equal(semanticCardOptions(false, null)[1].label, '不改')
  // 旧卡/旧 API 里显式传入的 later/never 不再出现在新卡选项里，但兼容读取
  const oldStyle = semanticCardOptions(false, [{ label: '先放着', value: 'later' }, { label: '以后同类不再提', value: 'never' }, { label: '改这个', value: 'accept' }])
  assert.deepEqual(oldStyle.map(o => o.value), ['accept', 'reject'])
  assert.equal(oldStyle[0].label, '采纳', 'custom long accept label is normalized too')
  assert.equal(oldStyle[1].label, '不改')
})

test('suggestion reject always reads 不改 for old cards and does not notify or ban', () => {
  const s = createSeed()
  s.suggestions = [{ childId: 'legacy-tool', dimension: '工具', target: 'dsh-skill' }]
  const legacy = createHumanTask(s, { id: 'legacy-tool', title: '旧卡', kind: 'suggestion', suggestion: { why: '省时间', evidence: '重复整理' }, options: ['accept', 'reject', 'never'] })
  const out = answerHumanTask(s, legacy.id, 'reject', 10)
  assert.equal(out.answer.label, '不改')
  assert.equal(out.task.answerValue, 'reject')
  assert.equal(out.task.events.filter(e => e.type === 'answered').length, 1)
  assert.equal(s.rejectedSuggestionTypes, undefined)
  // 后端历史兼容：显式 never（旧数据/API）仍然封禁维度
  recordSuggestionFeedback(s, legacy, 'never', 11)
  assert.equal(s.rejectedSuggestionTypes.includes('工具'), true)
})

test('client suggestion rendering filters later and never options and normalizes存量 accept labels', async () => {
  const fs = await import('node:fs')
  const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(src, /SUGGESTION_HIDDEN_OPTION_VALUES = \['later', 'never'\]/)
  assert.match(src, /value === 'reject' \? '不改'/)
  assert.match(src, /o\.value === 'accept' \? '采纳'/)
  assert.match(src, /suggestionVisibleOptions\(task\)/)
  const block = /const SUGGESTION_HIDDEN_OPTION_VALUES = \[[\s\S]*?\n    \}/.exec(src)?.[0]
  assert.ok(block, 'suggestionVisibleOptions is intact')
  const visible = new Function(block + '; return suggestionVisibleOptions')()
  const legacy = { kind: 'suggestion', recommend: 'accept', options: [
    { label: '按这个改（我派 Worker 落实）', value: 'accept' }, { label: '先放着', value: 'later' }, { label: '不用', value: 'reject' }, { label: '以后同类不再提', value: 'never' }
  ] }
  const first = visible(legacy).map(o => [o.label, o.value])
  assert.deepEqual(first, [['采纳', 'accept'], ['不改', 'reject']])
  assert.deepEqual(visible(legacy).map(o => [o.label, o.value]), first, 'display migration is idempotent and leaves state options untouched')
  assert.deepEqual(legacy.options[0], { label: '按这个改（我派 Worker 落实）', value: 'accept' }, 'no state rewrite')
})

test('optional retro suggestion does not hide a finished task awaiting acceptance', () => {
  const s = createSeed()
  const parent = { id: 'tp-done', title: '已交付', state: 'doing', flag: 'done', flagText: '待验收', owner: 'ai', childIds: [], events: [], learning: [], retro: null }
  s.tasks.push(parent)
  const child = createHumanTask(s, { title: '采纳这一条改进', kind: 'suggestion', parentTaskId: parent.id, options: ['accept', 'later', 'reject'] })
  assert.equal(child.parentTaskId, parent.id)
  assert.equal(parent.flag, 'done')
  assert.equal(parent.flagText, '待验收')
})


test('recordSuggestionFeedback: ordinary reject does not ban dimension; userExplicitNever does; repair migrates old rejects', () => {
  const s = createSeed()
  s.suggestions = [{ childId: 'suggest-a', dimension: '工具', target: 'tool-proposal' }, { childId: 'suggest-b', dimension: '路径', target: 'dsh-skill' }]
  const child = createHumanTask(s, { id: 'suggest-a', title: '建议', kind: 'suggestion', suggestion: { why: '省时间', evidence: '重复整理' }, options: ['accept', 'reject', 'never'] })
  recordSuggestionFeedback(s, child, 'reject', 1000)
  assert.equal(shouldSkipSuggestion(s, '工具'), false)
  assert.equal(s.suggestionFeedback[0].feedback, 'reject')
  const other = createHumanTask(s, { id: 'suggest-b', title: '建议2', kind: 'suggestion', suggestion: { why: '少翻页', evidence: '三页资料' }, options: ['accept', 'reject', 'never'] })
  recordSuggestionFeedback(s, other, 'accept', 1001, { userExplicitNever: true })
  assert.equal(shouldSkipSuggestion(s, '路径'), true)
  const s2 = createSeed()
  const c2 = createHumanTask(s2, { title: '旧', kind: 'suggestion', suggestion: { why: '少翻页', evidence: '三页资料' }, options: ['accept', 'reject'] })
  s2.suggestionFeedback = [{ at: 1, taskId: c2.id, feedback: 'reject', dimension: '上下文', target: 'skill' }]
  s2.rejectedSuggestionTypes = ['上下文']
  const fixed = repairSuggestionRejectRecords(s2, 2, { taskIds: [c2.id] })
  assert.equal(fixed.corrected, 1)
  assert.equal(s2.suggestionFeedback[0].feedback, 'dismissed')
  assert.equal(shouldSkipSuggestion(s2, '上下文'), false)
})


test('pickSkillsFor: copy-only client.js changes only get ui (never dsh-restart), even when explicitly passed', () => {
  const catalog = [{ name: 'ui', description: '' }, { name: 'dsh-restart', description: '' }, { name: 'tapd-cli', description: '' }, { name: 'gongfeng-cli', description: '' }]
  assert.deepEqual(pickSkillsFor({ title: '速记本按钮文案改成 do it', detail: '改 client.js 的按钮文案，只动文案，后端行为不变' }, catalog), ['ui'])
  assert.deepEqual(pickSkillsFor({ title: '改文案', detail: '只调整 client.js 的按钮颜色和间距样式常量，逻辑不变' }, catalog), ['ui'])
  assert.deepEqual(pickSkillsFor({ title: '纯文案', detail: 'client.js 文案微调：把「提交」改为「发送」，只改这一处文字', skills: ['ui', 'dsh-restart', 'tapd-cli'] }, catalog), ['ui'])
  assert.deepEqual(pickSkillsFor({ title: '文案', detail: '只改 client.js 文案；不要重启 8080、不写 state.json、不 git push', steps: ['先重读 client.js，确认并行任务的改动仍在'] }, catalog), ['ui'])
})

test('pickSkillsFor: real copy/behavior tasks from 8080 classify as expected (copy -> ui, runtime -> ui+dsh-restart)', () => {
  const catalog = [{ name: 'ui', description: '' }, { name: 'dsh-restart', description: '' }, { name: 'tapd-cli', description: '' }, { name: 'gongfeng-cli', description: '' }, { name: 'awesome-dsh-plugin-submit', description: '' }]
  const copyTask = { title: '速记成功提示极简化', detail: '插件 /data/ida/dsh-plugin/dsh-tools/plugins/dsh-personal-agent，当前 client.js 的 saveQuickNote：不再写 setQuickHint，成功只留短暂悬浮提示「已记下」；失败提示留在输入框旁；统一文案。验证：8081 Playwright 无报错、无溢出、按钮不换行。不要重启 8080、不 git push、不写 state.json。', plan: '去掉速记成功后的常驻指路提示，只保留短暂悬浮提示「已记下」；失败提示留在输入框旁；统一速记本页短句文案', steps: ['先重读最新 client.js', '修改文案', '实测 8081'] }
  assert.deepEqual(pickSkillsFor(copyTask, catalog), ['ui'])
  const styleTask = { title: '速记对勾改成纯文字绿色', detail: '把右侧「助理任务栏」→ 速记本每条速记的第三个操作按钮从深绿实心圆改成纯文字绿色「✓ 去做」，只改 client.js 的这个按钮样式常量；保留 noteDelegate 行为。不要重启 8080、不写 state.json。', plan: '按钮样式常量微调，行为不变；1440/390 实测' }
  assert.deepEqual(pickSkillsFor(styleTask, catalog), ['ui'])
  const cardLogicTask = { title: '建议卡按钮精简', detail: '改 client.js、lib/core.mjs、lib/learning.mjs：去掉「先放着」按钮，旧卡过滤逻辑保留，改渲染逻辑并补测', plan: '兼容旧卡；改 retro 生成侧' }
  assert.deepEqual(pickSkillsFor(cardLogicTask, catalog), ['ui', 'dsh-restart'])
})

test('pickSkillsFor: runtime logic / API / multi-file changes keep dsh-restart (no false negatives)', () => {
  const catalog = [{ name: 'ui', description: '' }, { name: 'dsh-restart', description: '' }]
  assert.deepEqual(pickSkillsFor({ title: '改文案并改逻辑', detail: '把 client.js 按钮文案改成 do it，并修改点击后的跳转逻辑' }, catalog), ['ui', 'dsh-restart'])
  assert.deepEqual(pickSkillsFor({ title: '文案+接口', detail: '只改 client.js 文案并改调用 noteDelegate 接口的请求' }, catalog), ['ui', 'dsh-restart'])
  assert.deepEqual(pickSkillsFor({ title: '纯样式+后端', detail: '调整 client.js 配色，同时改 index.js 的返回数据' }, catalog), ['ui', 'dsh-restart'])
  assert.deepEqual(pickSkillsFor({ title: '调整 client.js 样式' }, catalog), ['ui', 'dsh-restart'])
  assert.deepEqual(pickSkillsFor({ title: '改 index.js 的派活逻辑', detail: '同时改 client.js 文案' }, catalog), ['ui', 'dsh-restart'])
  assert.deepEqual(pickSkillsFor({ title: '只改 readme.md 的文案' }, catalog), [])
})
