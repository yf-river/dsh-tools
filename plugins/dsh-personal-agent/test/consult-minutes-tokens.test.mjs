import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const INDEX = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const EVIDENCE = '/data/ida/ai/secretary-workspace/evidence/deep-8080-audit-20261229/8081-consult-tokens.json'

test('consultation minutes reserve enough tokens for the high-effort model to emit正文', () => {
  assert.match(INDEX, /专业方向：[\s\S]{0,400}maxTokens: 1400, noTools: true/)
  const samples = JSON.parse(readFileSync(EVIDENCE, 'utf8'))
  const at = (maxTokens) => samples.find(s => s.maxTokens === maxTokens)
  assert.equal(at(260).textChars, 0)
  assert.equal(at(260).finish, '{"kind":"max-tokens"}')
  assert.ok(at(1400).textChars > 0)
  assert.equal(at(1400).finish, '{"kind":"stop"}')
  assert.ok(at(1400).ms < 15000, 'within the 15s consultation summary timeout')
})
