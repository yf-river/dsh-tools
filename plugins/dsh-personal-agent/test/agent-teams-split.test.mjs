import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
process.env.OPENVIKING_BASE = 'http://127.0.0.1:9'
import { SECRETARY_PROMPT } from '../index.js'

const overlayDir = join(import.meta.dirname, '..', '..', 'dsh-prompt-overlay', 'prompts')
const policy = readFileSync(join(overlayDir, 'team-policy-extra.md'), 'utf8')
const profilePatch = readFileSync('/root/.dsh-superagent-test/profiles/superagent-test/cordis.patch.yml', 'utf8')

test('team-policy-extra keeps orchestration guidance and adds marginal-benefit splitting criteria', () => {
  for (const k of ['Prefer multiple sub-agents to parallelize your work', 'When you have a plan with multiple steps', 'If sub-agents are running, wait for them before yielding', 'Splitting criteria', 'Split the execution process, not the deliverable']) assert.ok(policy.includes(k), 'policy missing: ' + k)
  for (const k of ['Write scopes do not intersect', 'post-hoc diff', 'No data dependency', 'blocked_by', 'Results can be merged independently', 'main agent can actually merge', 'clearly larger than the coordination overhead']) assert.ok(policy.includes(k), 'criterion missing: ' + k)
  for (const k of ['no fixed cap', 'write why it is being spawned into the shared task graph', 'Resource limits and measured benefit', 'short tasks', 'Do not pick model tiers by task difficulty']) assert.ok(policy.includes(k), 'constraint/reason-trace missing: ' + k)
})

test('8081 agent-team patch block keeps maxTasks and sets defaultEnabled', () => {
  const block = /- id: agent-team\s*\n  name: ["']@deepseek-ai\/dsh-agent-team["']\s*\n  config:\s*\n([\s\S]*?)(?=\n- id: |\n- insert: |$)/.exec(profilePatch)
  assert.ok(block, 'agent-team block exists in 8081 patch')
  assert.match(block[1], /maxTasks: 256/)
  assert.match(block[1], /defaultEnabled: true/)
})

test('secretary prompt keeps one-card default and Teams parallelism', () => {
  assert.ok(SECRETARY_PROMPT.includes('默认一件要办的事一张卡，卡内事项交给 Worker 内 Teams 并行'))
  assert.ok(SECRETARY_PROMPT.includes('只有几件事各自能独立验收、独立合并时才出多张卡'))
})
