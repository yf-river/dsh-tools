import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createSeed, ensureState, normalizeTaskCard, renderTaskCard, acceptTask, markTaskEffective, isTaskAccepted, isTaskEffective, doneTaskNoChangeNeeded, doneTaskAdmissible, buildReviewNotice, buildAcceptanceNotice, addConversationDecision, createHumanTask, answerHumanTask, ensureTaskShape } from '../lib/core.mjs'
import { QUEUED_SUB, isQueueWaiting, isQueuedDeliveryTask, markDeliveryQueued, deliveryAllDelivered, pendingDeliveryQueues } from '../lib/delivery-queue.mjs'
import { parseReviewVerdict, reviewEvidenceSupported, REVIEW_JUDGE_SYSTEM, judgeDigestOf } from '../lib/review-judge.mjs'
import { RETRO_DIMENSIONS, RETRO_TYPES, normalizeRetro, buildSuggestionCard, isCopyOnlyClientChange, COPY_ONLY_UI_NOTE } from '../lib/adapters.mjs'
import { buildRetroPrompt, parseRetro, summarizeTrace } from '../lib/retro.mjs'
import { applyRetroFindings, shouldSkipSuggestion } from '../lib/learning.mjs'
import { SECRETARY_ESCALATION_RULES, SECRETARY_DISPATCH_RULES, SECRETARY_DECISION_RULES, WORKER_LEAN_RULES } from '../index.js'

const CLIENT = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const INDEX = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const task = (id, extra = {}) => ({ id, title: '任务 ' + id, owner: 'ai', state: 'doing', flag: 'run', flagText: '运行中', createdAt: Date.now(), events: [], ...extra })

test('full-8081: 现有能力入口在 client.js 的代码/构建层真实挂载', () => {
  assert.match(CLIENT, /ctx\.inject\(\['sidebarRight', 'sidebarRightTabs'\]/)
  assert.match(CLIENT, /slots\.register\(\{ name: 'sidebar\.right\.pane\.tab'/)
  assert.match(CLIENT, /const tabs = \[.*\['settings', '设置'\]/)
  for (const label of ['近况', '任务', '速记', '咨询', '例程', '审批', '通知记录', '复盘', '授权回顾', '设置']) assert.ok(CLIENT.includes("'" + label + "'"), 'missing tab ' + label)
  assert.match(CLIENT, /dspa-header-workbench/)
  assert.match(CLIENT, /data-dspa-recent-done/)
  assert.match(CLIENT, /dspa-project-card|dspa-stream-card|项目卡/)
  assert.match(CLIENT, /dspa-decision|决策卡|等你处理/)
  assert.match(CLIENT, /'aria-label': '给人看的结论'/)
  assert.match(CLIENT, /秘书验收通过/)
  assert.match(CLIENT, /已验收 · 待生效|已验收/)
  assert.match(CLIENT, /'授权回顾'/)
  assert.match(INDEX, /case 'state':/)
  assert.match(INDEX, /case 'doneTasks':/)
  assert.match(INDEX, /case 'qaReport':/)
  assert.match(INDEX, /case 'tab':/)
})

test('full-8081: 复盘相关入口与文案统一到复盘口径，无非复盘口径标题', () => {
  assert.equal((CLIENT.match(/质检/g) || []).length, 0)
  assert.match(CLIENT, /\['qa', '复盘'\]/)
  assert.ok(CLIENT.includes("h('h2', null, '复盘')"))
  for (const label of ['复盘报告', '复盘最近窗口', '已复盘最近有内容的窗口', '复盘过的窗口', '上次复盘', '还没复盘过', '正在复盘…', '上次复盘出错：']) assert.ok(CLIENT.includes(label), 'missing retro copy ' + label)
  assert.match(CLIENT, /case 'qa'|qaReport|qaRun/)
  assert.match(CLIENT, /run\('retroRun'/)
  assert.match(CLIENT, /'重新复盘'|'复盘'/)
})

test('full-8081: 复盘能力链路（轨迹摘要、提示词、归一、改进卡、落账）', () => {
  const trace = summarizeTrace(task('t1', { progress: [{ text: '跑单测' }], report: '结论：完成' }), {})
  assert.match(String(trace), /任务：/)
  const prompt = buildRetroPrompt(task('t1'), { known: '系统已知情况' })
  assert.match(prompt.system, /复盘评估者/)
  assert.equal(RETRO_DIMENSIONS.length, 10)
  assert.deepEqual(RETRO_TYPES, ['走了弯路', '方案可以更优', '下次可以更省力'])
  const parsed = normalizeRetro({ findings: [{ dimension: '路径', type: '走了弯路', suggestion: '先跑小样本', evidence: '第 2 轮' }] })
  assert.equal(parsed.findings.length, 1)
  assert.equal(parseRetro(JSON.stringify({ findings: [] })).findings.length, 0)
  const card = buildSuggestionCard(parsed.findings[0])
  assert.ok(card.card.title && card.card.action && card.options.length)
  const s = ensureState(createSeed())
  const t = task('t-retro', { state: 'done' }); s.tasks.push(t)
  applyRetroFindings(s, t, parsed.findings)
  assert.ok(s.suggestions.length || s.learningLog.length || s.tasks.some(x => x.kind === 'suggestion'))
  assert.equal(shouldSkipSuggestion(s, '未驳回维度'), false)
})

test('full-8081: 创建/排队/执行/交回/验收/生效/通知记录逐级可核', () => {
  const s = ensureState(createSeed())
  const t = task('t-flow'); s.tasks.push(t)
  assert.equal(t.state, 'doing')
  const card = normalizeTaskCard({ what: '做一件事', problem: '解决一件事', definitionOfDone: '证据齐', boundary: '不改生产', verification: '单测', decisions: '没有', assumptions: '先 8081' })
  assert.equal(Object.keys(card).length, 7)
  assert.match(renderTaskCard(card), /做一件事/)
  t.card = card; ensureTaskShape(t)
  const notice = buildReviewNotice(s, t)
  assert.ok(notice && notice.text)
  acceptTask(s, t, { by: 'secretary', why: '证据齐' })
  assert.equal(isTaskAccepted(t), true)
  assert.equal(isTaskEffective(t), false)
  const accepted = buildAcceptanceNotice(s, [t])
  assert.ok(accepted && accepted.text)
  assert.ok(s.gate.some(g => g.tier === 'inapp'))
  markTaskEffective(s, t, { evidence: '只读核实无需加载新代码', method: 'no-change', by: 'secretary' })
  assert.equal(isTaskEffective(t), true)
  assert.equal(s.nowDelivered, 0, '不占主动提醒额度')
})

test('full-8081: 判官三选一、effort=off(no_think) 与 maxTokens=8000 链路约束', () => {
  for (const decision of ['accept', 'reject', 'decision']) {
    const v = parseReviewVerdict(JSON.stringify({ decision, summary: '依据：材料里有交付说明与单测结果', why: '交付说明与单测结果都在材料里', evidence: ['交付说明', '单测结果'], confidence: 'high', risk: 'low' }))
    assert.equal(v.decision, decision)
    assert.equal(reviewEvidenceSupported(v, '交付说明：单测结果全过'), true)
  }
  assert.match(INDEX, /reasoningEffort: 'off'/)
  assert.match(INDEX, /maxTokens: 8000/)
  assert.match(INDEX, /judgeTokenBudget|adaptiveTokens/)
  assert.match(INDEX, /no_think|off/)
  assert.ok(REVIEW_JUDGE_SYSTEM.length > 0)
  assert.match(judgeDigestOf(task('t-judge', { review: { verdict: { decision: 'accept', summary: '证据齐', why: '单测全过', evidence: ['单测结果'] } } })), /自动验收|证据齐/)
})

test('full-8081: 决策卡、Worker 提问逐级上报与会话决定挂任务', () => {
  assert.match(SECRETARY_ESCALATION_RULES, /逐级上报/)
  assert.match(SECRETARY_ESCALATION_RULES, /出一张决策卡给用户/)
  assert.match(SECRETARY_DECISION_RULES, /task_decision/)
  assert.match(INDEX, /workerQuestions|dsh-worker-question|ask_user_question/)
  assert.match(INDEX, /秘书建议：|截止时间：/)
  const s = ensureState(createSeed())
  const t = task('t-ask'); s.tasks.push(t)
  const d = addConversationDecision(s, 't-ask', { source: '决策卡答复', text: '最终按原样重放改同构新任务', quote: '原样重放改同构新任务', by: 'user' })
  assert.ok(d && t.conversationDecisions.length === 1)
  const human = createHumanTask(s, { title: '等你拍板', kind: 'decision', parentTaskId: 't-ask', options: [{ label: '合并', value: 'merge' }, { label: '重放', value: 'replay' }], recommend: 'merge' })
  assert.equal(human.owner, 'human')
  answerHumanTask(s, human.id, 'merge')
  assert.ok(s.gate.some(g => g.tier === 'inapp') || human.status === 'done' || human.state === 'done')
})

test('full-8081: 依赖队列、同交付 FIFO 与副本合并舍弃写范围后行为', () => {
  const s = ensureState(createSeed())
  const lead = task('t-lead', { deliveryId: 'd1', workerState: 'running' })
  const next = task('t-next', { deliveryId: 'd1' })
  s.tasks.push(lead, next)
  markDeliveryQueued(next, Date.now())
  assert.equal(isQueueWaiting(next), true)
  assert.equal(isQueuedDeliveryTask(next), true)
  assert.equal(next.sub, QUEUED_SUB)
  assert.equal(deliveryAllDelivered(s, lead), false)
  assert.ok(Array.isArray(pendingDeliveryQueues(s)))
  assert.equal(ensureTaskShape({ id: 'old', owner: 'ai' }).writeScopes, undefined)
  assert.equal(SECRETARY_DISPATCH_RULES.includes('writeScopes'), false)
  assert.ok(SECRETARY_DISPATCH_RULES.includes('rebase 合并'))
})

test('full-8081: 冲突三选一、只读核实卡 no-change 与减负规则口径', () => {
  assert.match(SECRETARY_DECISION_RULES, /原样重放改同构新任务/)
  assert.match(SECRETARY_ESCALATION_RULES, /验收、退回补一件具体事或只留作不阻塞的独立新问题/)
  assert.match(WORKER_LEAN_RULES, /最小可交付优先/)
  assert.match(SECRETARY_DISPATCH_RULES, /cp -a/)
  assert.match(INDEX, /effectiveMethod === 'no-change'/)
  assert.match(INDEX, /卡二/)
  const s = ensureState(createSeed())
  const t = task('t-readonly', { state: 'done', report: '结论：纯只读核实，无代码改动', effectiveMethod: 'no-change' })
  s.tasks.push(t)
  assert.equal(doneTaskNoChangeNeeded(t), true)
  assert.equal(typeof doneTaskAdmissible(s, t), 'boolean')
  markTaskEffective(s, t, { method: 'no-change', evidence: '只读核实无代码改动', by: 'secretary' })
  assert.equal(t.effectiveMethod, 'no-change')
})

test('full-8081: 统一模型档声明与纯文案前端改动无需重启生产', () => {
  assert.equal(isCopyOnlyClientChange({ title: '只改 client.js 的复盘文案', detail: '把质检标签改成复盘' }), true)
  assert.match(COPY_ONLY_UI_NOTE, /无需重启 8080/)
  assert.match(INDEX, /workerModelSettings|modelSelection/)
  assert.match(INDEX, /理解先于回答/)
})
