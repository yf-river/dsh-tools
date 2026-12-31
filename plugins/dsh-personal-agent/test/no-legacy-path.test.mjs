import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const INDEX = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const CLIENT = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const CHAT = readFileSync(new URL('../lib/chat.mjs', import.meta.url), 'utf8')
const TOOLS = ['brief_get', 'brief_save', 'consult_end', 'consult_list', 'consult_start', 'note_add', 'note_done', 'note_list', 'task_accept', 'task_answer', 'task_create', 'task_decision', 'task_effective', 'task_list', 'task_set_project', 'task_step']

test('only the current prompt set remains', () => {
  for (const symbol of ['SYSTEM_PROMPT', 'OUTPUT_CONTRACT', 'handleChat', "case 'chat'"]) assert.ok(!INDEX.includes(symbol), 'legacy path remains: ' + symbol)
  assert.match(INDEX, /const SECRETARY_PROMPT = \[/)
  assert.match(INDEX, /export const SECRETARY_PROMPT = \[/)
  for (const name of ['SECRETARY_DISPATCH_RULES', 'SECRETARY_DECISION_RULES', 'SECRETARY_ESCALATION_RULES', 'SECRETARY_PRESENTATION_RULES']) assert.ok(!INDEX.includes(name), 'legacy constant remains: ' + name)
  assert.match(INDEX, /WORKER_LEAN_RULES/)
  assert.match(INDEX, /DECISION_CARD_POLISH_SYSTEM/)
  assert.match(INDEX, /QA_REVIEW_SYSTEM/)
  assert.match(INDEX, /REVIEW_JUDGE_SYSTEM/)
})

test('QA clock is aligned to the half-hour bucket instead of a 60s poll', () => {
  assert.match(INDEX, /QA half-hour clock/)
  assert.match(INDEX, /scheduleQaClock\(ok \? QA_BUCKET_MS - \(Date\.now\(\) % QA_BUCKET_MS\) : QA_CLOCK_RETRY_MS\)/)
  assert.match(INDEX, /QA_CLOCK_RETRY_MS/)
  assert.doesNotMatch(INDEX, /QA half-hour review/)
})

test('callModel requires an explicit system prompt', () => {
  assert.match(INDEX, /async function callModel\(messages, system, stats, options\) \{\s*\n\s*if \(!system\) throw new Error\('LLM_SYSTEM_REQUIRED'\)/)
  assert.ok(!/callModel\([^)]*,\s*null\s*,/.test(INDEX), 'callModel must not pass a null system prompt')
  assert.doesNotMatch(INDEX, /systemOverride \|\| SYSTEM_PROMPT/)
})

test('native secretary session projection and message delivery remain', () => {
  assert.match(INDEX, /async function chatSend\(message\)/)
  assert.match(INDEX, /case 'chatSend':/)
  assert.match(INDEX, /export function localSecretaryReply/)
  assert.match(CHAT, /export function projectEvents/)
  assert.match(CHAT, /export function metricsOf/)
  for (const path of ["case 'chatHistory'", "case 'cancelChat'", 'secretaryChat', 'cancelChat']) assert.ok(!INDEX.includes(path), 'legacy chat path remains: ' + path)
  assert.ok(!/chatSend|chatHistory|cancelChat/.test(CLIENT), 'client has no JSON chat route calls')
})

test('all 18 secretary tools are declared', () => {
  for (const name of TOOLS) assert.ok(INDEX.includes('name: "' + name + '"'), 'missing tool declaration: ' + name)
  assert.equal(new Set(TOOLS).size, 16)
})