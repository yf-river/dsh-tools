import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSeed, ensureStream, ensureBrief, emptyBrief, applyBriefPatch, BRIEF_LIMITS, renderBrief, renderBriefDiff } from '../lib/core.mjs'

const CORE = readFileSync(new URL('../lib/core.mjs', import.meta.url), 'utf8')
const INDEX = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const CLIENT = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const SOURCES = [CORE, INDEX, CLIENT, ...['lib/adapters.mjs', 'lib/learning.mjs', 'lib/qa.mjs', 'lib/restart-recovery.mjs'].map(p => readFileSync(new URL('../' + p, import.meta.url), 'utf8'))]

test('emptyBrief has exactly the six contract fields', () => {
  const brief = emptyBrief(1234)
  assert.deepEqual(Object.keys(brief), ['version', 'decisions', 'links', 'updatedAt', 'updatedBy'])
  assert.equal(brief.version, 0)
  assert.deepEqual(brief.decisions, [])
  assert.deepEqual(brief.links, { sessions: [], files: [], tasks: [] })
  assert.equal(brief.updatedAt, 1234)
  assert.equal(brief.updatedBy, '')
})

test('ensureBrief maintains only the six contract fields', () => {
  const state = createSeed(); const stream = ensureStream(state, 'CWE')
  stream.brief = { version: 2, decisions: [{ id: 'd1', text: '当前结论' }], links: { files: ['index.js'] } }
  const brief = ensureBrief(stream, 42)
  assert.deepEqual(Object.keys(brief).sort(), ['decisions', 'links', 'updatedAt', 'updatedBy', 'version'] )
  for (const key of ['goal', 'next', 'openQuestions', 'goalHistory', 'history']) assert.equal(Object.hasOwn(brief, key), false, 'brief must not restore ' + key)
  assert.deepEqual(brief.links, { sessions: [], files: ['index.js'], tasks: [] })
})

test('applyBriefPatch replaces conclusions without archiving versions', () => {
  const state = createSeed(); const stream = ensureStream(state, 'CWT')
  applyBriefPatch(state, stream, { decisions: [{ key: 'k1', text: '用 A' }] }, { at: 10 })
  applyBriefPatch(state, stream, { decisions: [{ key: 'k1', text: '改用 B' }] }, { at: 20 })
  assert.deepEqual(stream.brief.decisions.map(x => x.text), ['改用 B'])
  assert.deepEqual(Object.keys(stream.brief).sort(), ['decisions', 'links', 'updatedAt', 'updatedBy', 'version'] )
  for (const key of ['archiveVersions', 'history', 'goalHistory']) assert.equal(CORE.includes(key), false, 'core must not archive ' + key)
  assert.deepEqual(BRIEF_LIMITS, { item: 520, decisions: 40, totalChars: 6000 })
})

test('brief rendering carries current facts only', () => {
  const state = createSeed(); const stream = ensureStream(state, '人生搭子')
  applyBriefPatch(state, stream, { decisions: ['不主动弹窗'] }, { at: 10 })
  assert.equal(renderBrief(stream), '【项目底稿】人生搭子\n最近已定结论：不主动弹窗')
  assert.equal(renderBriefDiff(stream, { decisions: [] }), '【底稿更新】人生搭子\n新增决定：不主动弹窗')
  assert.doesNotMatch(INDEX + CORE + CLIENT, /当前目标：|目标改为：|版本 \d+；/)
})

test('source has no compatibility branch markers', () => {
  for (const [index, text] of SOURCES.entries()) {
    assert.doesNotMatch(text, /openQuestions|goalHistory|restoredFromBackup|archiveVersions|briefNextForAcceptedTask|backfillProjectSediment|PROJECT_ATTRIBUTION_KEYWORDS|projectSedimentBackfill|migrateProjectSedimentOnLoad/, 'source ' + index)
    assert.doesNotMatch(text, /已停用|旧数据兼容|第一版|旧版兼容|向后兼容|deprecated/, 'source ' + index)
  }
  assert.doesNotMatch(INDEX, /name: "brief_save"[\s\S]{0,1500}goal: \{ type: "string", description: "当前目标/)
  assert.match(INDEX, /name: "brief_save", description: "更新项目卡：只写当前有效事实与相关链接/)
})