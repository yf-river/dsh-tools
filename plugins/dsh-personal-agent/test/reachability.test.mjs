import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const EVIDENCE = '/data/ida/ai/secretary-workspace/evidence/pa-cleanup-20261230/reachability.md'
const SOURCE_FILES = ['index.js', 'client.js', ...readdirSync(join(ROOT, 'lib')).filter(f => f.endsWith('.mjs')).map(f => 'lib/' + f)]
const SOURCE = SOURCE_FILES.map(f => ({ file: f, text: readFileSync(join(ROOT, f), 'utf8') }))

const DELETED_SYMBOLS = ['SYSTEM_PROMPT', 'OUTPUT_CONTRACT', 'handleChat', 'case \'chat\'', 'chatHistory', 'cancelChat', 'secretaryChat', 'appendOpenQuestions', 'fitAcceptDigest', 'backfillProjectSediment', 'taskBelongsToProject', 'PROJECT_ATTRIBUTION_KEYWORDS', 'acceptGroupDigest', 'acceptSedimentKeyOf', 'briefFileLabel', 'briefNextForAcceptedTask', 'restoreLifePartnerBrief', 'LEGACY_BACKUP_BRIEF', 'openQuestions', 'goalHistory', 'restoredFromBackup', 'archiveVersions', 'briefNextForAcceptedTask', 'projectSedimentBackfill', 'migrateProjectSedimentOnLoad']
const DELETED_ROUTES = ['chat', 'chatHistory', 'cancelChat', 'briefGet', 'briefSave', 'streamStartNext', 'projectSedimentBackfill']

test('reachability evidence exists and declares the baseline deletion candidates', () => {
  let evidence
  try { evidence = readFileSync(EVIDENCE, 'utf8') } catch { evidence = readFileSync(join(ROOT, 'evidence/pa-cleanup-20261230/reachability.md'), 'utf8') }
  assert.match(evidence, /可达性清单|引用计数|删除候选/)
  for (const symbol of ['PROJECT_ATTRIBUTION_KEYWORDS', 'briefNextForAcceptedTask', 'projectSedimentBackfill']) assert.ok(evidence.includes(symbol), 'evidence missing deletion candidate: ' + symbol)
})

test('symbols judged for deletion cannot be found in the whole plugin source', () => {
  for (const symbol of DELETED_SYMBOLS) {
    for (const { file, text } of SOURCE) assert.ok(!text.includes(symbol), file + ' still contains ' + symbol)
  }
})

test('deleted actions are not registered as HTTP routes', () => {
  const index = SOURCE.find(x => x.file === 'index.js').text
  const routes = Array.from(index.matchAll(/case '([^']+)'/g), m => m[1])
  for (const action of DELETED_ROUTES) assert.ok(!routes.includes(action), 'route still present: ' + action)
  assert.ok(routes.includes('chatSend'), 'native chat delivery must remain reachable')
  assert.ok(routes.includes('state'))
})