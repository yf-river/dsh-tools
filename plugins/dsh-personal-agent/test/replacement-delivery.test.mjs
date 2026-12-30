import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSeed, ensureStream, parseReportLines, reportSectionNoticeLines, buildReviewNotice } from '../lib/core.mjs'
import { REVIEW_JUDGE_SYSTEM, parseReviewVerdict } from '../lib/review-judge.mjs'
import { QA_REVIEW_SYSTEM, QA_KINDS, parseQaVerdictDetailed } from '../lib/qa.mjs'

const INDEX = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const CORE = readFileSync(new URL('../lib/core.mjs', import.meta.url), 'utf8')

test('replacement task cards carry an exit list and residual search in fields 4 and 5', () => {
  assert.match(INDEX, /④不做什么 \/ 边界（明确排除项；替换式任务写「旧实现退场清单」）/)
  assert.match(INDEX, /⑤怎么验证（真跑一遍、截图、单测等；替换式任务写「全仓检索旧符号无残留 \+ 当前链路单测\/真实会话通过」/)
  assert.match(INDEX, /boundary \/ verification 在替换式任务里承载删除清单与残留检索/)
  assert.match(INDEX, /17\. 换架构 \/ 换实现按首次实现来做/)
  assert.match(INDEX, /替换式交付：任务涉及换架构 \/ 换实现时/)
  assert.match(INDEX, /已删除清单 \+ 全仓检索无残留 \+ 当前链路验证/)
})

test('Worker report deletion list and residual search reach the review notice', () => {
  const report = [
    '结论：旧聊天链路已删除，当前链路单测通过。',
    '新决定：无',
    '新问题：无',
    '改动文件：index.js、client.js',
    '原要求核对：',
    '- 删掉旧入口 → 已完成（index.js）',
    '范围外动作：无',
    '已删除清单：SYSTEM_PROMPT、OUTPUT_CONTRACT、handleChat、case chat',
    '残留检索结果：全仓检索旧符号无残留',
  ].join('\n')
  const parsed = parseReportLines(report)
  assert.deepEqual(parsed.requirementChecks, ['删掉旧入口 → 已完成（index.js）'])
  assert.match(parsed.outOfScopeActions, /已删除清单|残留检索结果/)
  const state = createSeed(); const stream = ensureStream(state, '人生搭子')
  const task = { id: 't1', title: '替换旧聊天链路', owner: 'ai', state: 'doing', flag: 'done', streamId: stream.id, detail: '退场清单', report, events: [] }
  state.tasks.push(task)
  const lines = reportSectionNoticeLines(task)
  assert.ok(lines.some(x => /原要求核对/.test(x)))
  assert.ok(!lines.some(x => /本次要求内改动|顺手发现并修的问题/.test(x)))
  const notice = buildReviewNotice(state, task).text
  assert.match(notice, /原要求核对/)
  assert.match(INDEX, /if \(built\)[\s\S]{0,600}已删除清单：[\s\S]{0,200}残留检索结果：/)
  assert.match(notice, /已删除清单/)
  assert.match(notice, /残留检索结果/)
})

test('judge rejects a replacement delivery that still has two entry points, with one concrete action', () => {
  assert.match(REVIEW_JUDGE_SYSTEM, /替换式交付还要看「已删除清单」与残留检索：仍存在两套入口/)
  assert.match(REVIEW_JUDGE_SYSTEM, /判 reject，reworkItems 只写一件具体清场动作/)
  const verdict = parseReviewVerdict(JSON.stringify({ decision: 'reject', summary: '仍存在两套入口', why: '旧入口与旧字段读写还在', evidence: ['已删除清单缺两项', '残留检索命中旧符号'], reworkItems: ['删掉旧入口及其兼容注释'] }))
  assert.equal(verdict.decision, 'reject')
  assert.equal(verdict.reworkItems.length, 1)
})

test('QA classifies a newly created compatibility layer as 派活组织', () => {
  assert.match(QA_REVIEW_SYSTEM, /替换式任务若只新增一层实现/)
  assert.match(QA_REVIEW_SYSTEM, /本轮新产生兼容层/)
  assert.match(QA_REVIEW_SYSTEM, /归入「派活组织」类 finding/)
  assert.ok(QA_KINDS.includes('派活组织'))
  const parsed = parseQaVerdictDetailed(JSON.stringify({ findings: [{ level: 'soft', kind: '派活组织', evidence: '本轮产生新兼容层：旧入口仍挂载', why: '替换式任务只加了新层', suggestion: '按退场清单清场' }] }))
  assert.equal(parsed.verdict.findings[0].kind, '派活组织')
  assert.equal(parsed.verdict.verdict, 'soft')
})