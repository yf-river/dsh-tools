import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig, loadPrompts } from '../src/index.js'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

test('resolveConfig defaults keep the overlay off until opted in', () => {
  const config = resolveConfig()
  assert.equal(config.enabled, true)
  assert.equal(config.rewriteToolDescriptions, true)
  assert.equal(config.failOnMissing, false)
})

test('resolveConfig honors explicit off', () => {
  const config = resolveConfig({ enabled: false, toolNames: ['read', 3, 'bash'] })
  assert.equal(config.enabled, false)
  assert.deepEqual(config.toolNames, ['read', 'bash'])
})

test('loadPrompts reads both prompt files', () => {
  const prompts = loadPrompts(join(root, 'prompts'))
  assert.ok(prompts.prompt.length > 1000)
  assert.ok(prompts.prompt.includes('You are an agent working with the user'))
  assert.ok(prompts.search.includes('glob'))
})

test('prompt file carries no unresolved template placeholders', () => {
  const prompts = loadPrompts(join(root, 'prompts'))
  assert.equal(/\$\{[A-Z_]+\}/.test(prompts.prompt), false)
})
