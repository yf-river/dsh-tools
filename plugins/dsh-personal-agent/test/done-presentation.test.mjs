import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { doneTaskRow, doneInferredConclusion, doneReportOf } from '../lib/core.mjs'
import { doneCleanSentence, doneDecisionOf, doneFlowSentence, doneHumanConclusion } from '../lib/done-report.mjs'

const core = readFileSync(new URL('../lib/core.mjs', import.meta.url), 'utf8')
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const reportLib = readFileSync(new URL('../lib/done-report.mjs', import.meta.url), 'utf8')

const ai = (extra = {}) => ({ id: 'ai-1', title: '最近完成呈现改造', owner: 'ai', state: 'done', acceptedAt: 100, effectiveAt: 200, acceptedBy: 'secretary', events: [], ...extra })
const human = (extra = {}) => ({ id: 'h-1', title: '副本合并撞同一段，等你定：三层概念统一', owner: 'human', status: 'done', answerValue: 'merge-both', options: [{ label: '合并两边', value: 'merge-both' }], parentTaskId: 'ai-parent', events: [{ type: 'answered', at: 200, value: 'merge-both' }], ...extra })
const parent = { id: 'ai-parent', title: '三层概念统一与决策卡可读', review: { conclusion: '三层概念统一、例外卡给人看、秘书可直接决定重载已完整交付并验收。' }, report: '任务已完成并验收：三条都已落地。\n\n验证方式：8081 真实闭环与 8080 重启后能力核对全部通过。\n生效方式：需要启用插件或重启生产，交回秘书安排重载。' }
const state = { tasks: [parent] }

test('验收/处理标记：AI 三类徽标保留，人工卡补你已处理且与人验收区分', () => {
  const secretary = doneTaskRow(ai(), 200)
  const you = doneTaskRow(ai({ acceptedBy: 'user' }), 200)
  const humanRow = doneTaskRow(human(), 200, state)
  assert.equal(secretary.sourceMark, '秘书验收通过')
  assert.equal(secretary.markTone, 'is-secretary')
  assert.equal(you.sourceMark, '你验收通过')
  assert.equal(you.markTone, 'is-you')
  assert.equal(humanRow.sourceMark, '你已处理')
  assert.equal(humanRow.markTone, 'is-human')
  assert.notEqual(humanRow.markTone, you.markTone)
  assert.match(client, /dspa-acceptor\.is-human/)
  assert.match(client, /doneMarkToneOf\(row\)/)
  assert.match(core, /row\.sourceMark = t\.owner === 'human' \? '你已处理'/)
})

test('通俗结论：人工卡从会话决定与最终口径生成具体人话，AI 无结论时也不回退占位句', () => {
  const row = doneTaskRow(human(), 200, state)
  assert.match(row.conclusion, /^你定了「合并两边」，三层概念统一与决策卡可读，按这个口径收口。$/)
  assert.ok(!row.conclusion.includes('这件事已经收口'))
  assert.equal(doneDecisionOf(human()), '合并两边')
  assert.equal(doneHumanConclusion(human(), state), row.conclusion)
  const inferred = doneInferredConclusion(ai({ report: '结论：验收标记、通俗结论与可关闭的附加报告都已交付。\n新决定：无' }), state)
  assert.equal(inferred, '验收标记、通俗结论与可关闭的附加报告都已交付。')
  const titleFallback = doneInferredConclusion(ai({ title: '手册维护' }), state)
  assert.equal(titleFallback, '手册维护已按任务要求完成。')
  assert.match(core, /doneInferredConclusion\(t, state\)/)
  assert.match(client, /doneInferredConclusionOf\(task, state\)/)
})

test('原始噪声过滤：技术词、文件路径与固定四行不进结论和附加报告', () => {
  const t = ai({ review: { conclusion: '验收标记已补齐；node --check 与 8081 双宽度实测通过。' }, report: '结论：验收标记与通俗结论已交付。\n改动文件：client.js\n新问题：无\n\n验证方式：全量单测 373/373 与 8081 双宽度实测通过。\n生效方式：不用处理，纯文档改动；未改运行时代码、未重启服务。' })
  const row = doneTaskRow(t, 200, state)
  assert.equal(row.conclusion, '验收标记已补齐。')
  const report = row.report
  for (const noise of ['node --check', '8081', '单测', 'test/', 'client.js', '/data/', 'REPORT.md', '改动文件：', '新问题：']) {
    for (const s of report.sections) assert.ok(!s.text.includes(noise), noise + ' in ' + s.label + ': ' + s.text)
  }
  assert.equal(report.sections.length, 4)
  assert.deepEqual(report.sections.map(x => x.label), ['做了什么', '结果/产出在哪', '怎么验证', '生效方式'])
  assert.equal(doneCleanSentence('弹窗重复收起已去掉；node --check 通过。'), '弹窗重复收起已去掉')
  assert.equal(doneFlowSentence(t.report, '生效方式'), '不用处理，纯文档改动；未改运行时代码、未重启服务')
  assert.match(reportLib, /DONE_REPORT_NOISE/)
  assert.match(client, /DONE_TECH_NOISE/)
})

test('附加报告：按任务特点生成四段人话，原始入口仍在次要位置', () => {
  const t = ai({ report: '验收标记已补齐，通俗结论和附加报告都已交付。\n\n验证方式：逐项对照任务卡检查后确认完成。\n生效方式：不用处理。', review: { files: '[REPORT.md](</data/ida/ai/secretary-workspace/evidence/done-presentation-20261230/REPORT.md>)' } })
  const row = doneTaskRow(t, 200, state)
  const report = row.report
  assert.equal(report.title, '最终完成了什么')
  assert.equal(report.category, '秘书验收通过')
  assert.equal(report.sections[0].text, '验收标记已补齐，通俗结论和附加报告都已交付。')
  assert.match(report.sections[1].text, /看交付说明/)
  assert.match(report.sections[2].text, /逐项对照|已按任务要求逐条核对完成/)
  assert.match(report.sections[3].text, /不用处理/)
  assert.deepEqual(report.artifacts, [{ label: '看交付说明', path: '/data/ida/ai/secretary-workspace/evidence/done-presentation-20261230/REPORT.md' }])
  assert.equal(doneReportOf(t, state, row).sections.length, 4)
  assert.match(client, /dspa-done-report-btn[^\n]*'附加报告'/)
  assert.match(client, /dspa-done-source-links/)
  assert.equal((client.match(/doneReportButton\(row,/g) || []).length, 2)
  assert.equal((client.match(/doneSourceLinks\(/g) || []).length, 2)
})

test('可关闭：两处弹层都有关闭按钮、遮罩与 Escape，原始面板也能关，不破坏行展开', () => {
  assert.equal((client.match(/function DoneReportModal/g) || []).length, 1)
  assert.equal((client.match(/h\(DoneReportModal,/g) || []).length, 2)
  assert.match(client, /e\.key === 'Escape'\) onClose\(\)/)
  assert.match(client, /aria-label': '关闭附加报告'/)
  assert.match(client, /if \(e\.target === e\.currentTarget\) onClose\(\)/)
  assert.equal((client.match(/setArtifactView\(null\)/g) || []).length, 1)
  assert.equal((client.match(/setDoneArtifactView\(null\)/g) || []).length, 1)
  assert.equal((client.match(/setReportRow\(null\)/g) || []).length + (client.match(/setDoneReportRow\(null\)/g) || []).length, 2)
  assert.equal((client.match(/toggleComment\(row\.id\)/g) || []).length, 1)
  assert.equal((client.match(/toggleDoneComment\(row\.id\)/g) || []).length, 2)
  assert.match(client, /aria-expanded': expanded \? 'true' : 'false'/)
})

test('两处渲染路径与服务端行数据同口径，不新增入口', () => {
  assert.equal((client.match(/function RecentDoneSection/g) || []).length, 1)
  assert.equal((client.match(/const doneTable =/g) || []).length, 1)
  assert.match(index, /doneTaskRow\(x\.task, x\.doneAt, state\)/)
  assert.match(client, /doneRowOf\(x\.task, x\.doneAt, state\)/)
  assert.match(client, /doneRowOf\(t, doneTimeOf\(t\), state\)/)
  assert.match(client, /conclusion, artifacts/)
  assert.match(core, /row\.report = doneReportOf\(t, state, row\)/)
})