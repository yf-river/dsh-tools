import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')

test('等你处理在卡住了之前：右栏状态屏与工作台两处分组顺序一致', () => {
  const railHuman = src.indexOf("sec('sec-human', '等你处理'")
  const railStalled = src.indexOf("sec('sec-stalled', '卡住了'")
  assert.ok(railHuman > 0 && railStalled > 0)
  assert.ok(railHuman < railStalled, '右栏状态屏：等你处理应排在卡住了之前')

  const benchVerify = src.indexOf("shown.verify && verifyCards.length ? h('section'")
  const benchWait = src.indexOf("shown.wait && suggestList.length ? h('section'")
  const benchStuck = src.indexOf("shown.stuck && statusGroups.stuck.length ? h('section'")
  const benchDoing = src.indexOf("shown.doing && runningCards.length ? h('section'")
  assert.ok(benchVerify > 0 && benchWait > 0 && benchStuck > 0 && benchDoing > 0)
  assert.ok(benchVerify < benchWait && benchWait < benchStuck && benchStuck < benchDoing, '工作台：等你验收 → 等你处理 → 卡住了 → AI 正在做')

  const chips = src.match(/const chipDefs = (\[.*\])/)
  const overview = src.match(/\[\['is-amber', '等你验收'.*?\]\]/s)
  assert.ok(chips && overview)
  assert.ok(chips[1].indexOf("'wait', '等你处理'") > 0)
  assert.ok(chips[1].indexOf("'wait', '等你处理'") < chips[1].indexOf("'stuck', '卡住了'"))
  assert.ok(overview[0].indexOf("'等你处理'") > 0)
  assert.ok(overview[0].indexOf("'等你处理'") < overview[0].indexOf("'卡住了'"))
})
