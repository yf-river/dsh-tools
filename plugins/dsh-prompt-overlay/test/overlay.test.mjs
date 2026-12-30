import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../src/index.js'
import { OVERRIDES, REQUIRED_SECTIONS } from '../src/overrides.js'

const registered = new Set([...Object.keys(OVERRIDES), ...REQUIRED_SECTIONS])
const sections = [...registered].map((name) => ({ name, text: `original ${name}` }))

function setup(options = {}) {
  const listeners = []
  const warnings = []
  const ctx = {
    on(event, listener, meta) { listeners.push({ event, listener, meta }) },
    logger: { info() {}, warn(message) { warnings.push(message) } },
  }
  apply(ctx, { enabled: true, failOnMissing: true, warnOnDrift: false, promptDir: '', ...options })
  assert.equal(listeners.length, 1)
  assert.equal(listeners[0].event, 'system-prompt/assemble')
  assert.deepEqual(listeners[0].meta, { prepend: true })
  const listener = listeners[0].listener
  return {
    warnings,
    assemble: async (preset, currentSections = sections) => listener(
      { sections: currentSections },
      { session: { header: { agentPreset: preset } } },
      async () => ({ sections: currentSections }),
    ),
  }
}

test('buddy and consult sessions keep stock sections and bypass verification', async () => {
  const { assemble, warnings } = setup()
  for (const preset of ['buddy', 'consult']) {
    const result = await assemble(preset, [{ name: 'stock-only', text: 'original stock-only' }])
    assert.deepEqual(result.sections, [{ name: 'stock-only', text: 'original stock-only' }])
    assert.equal(result.sections.some((section) => section.text.includes('persona-prefix.md')), false)
  }
  assert.deepEqual(warnings, [])
})

test('buddy and consult sessions do not inject OVERRIDES content', async () => {
  const { assemble } = setup()
  for (const preset of ['buddy', 'consult']) {
    const result = await assemble(preset)
    const prefix = result.sections.find((section) => section.name === 'deployment:persona-prefix')
    assert.equal(prefix.text, 'original deployment:persona-prefix')
    for (const section of result.sections) {
      assert.equal(section.text.startsWith('original '), true)
    }
  }
})

test('standard and ptc sessions still fail when a required section is missing', async () => {
  for (const preset of ['standard', 'ptc']) {
    const { assemble } = setup()
    const missing = sections.filter((section) => section.name !== 'tool:grep')
    await assert.rejects(
      assemble(preset, missing),
      /expected system-prompt section\(s\) are missing: tool:grep/,
    )
  }
})

test('standard and ptc sessions still apply the overlay', async () => {
  for (const preset of ['standard', 'ptc']) {
    const { assemble } = setup()
    const result = await assemble(preset)
    const prefix = result.sections.find((section) => section.name === 'deployment:persona-prefix')
    assert.notEqual(prefix.text, 'original deployment:persona-prefix')
  }
})

test('verification runs once per preset, and preset switches re-check', async () => {
  const { assemble, warnings } = setup({ failOnMissing: false })
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    const missing = sections.filter((section) => section.name !== 'tool:grep')
    await assemble('standard', missing)
    await assemble('standard', missing)
    assert.equal(warnings.length, 1)
    await assemble('ptc', missing)
    assert.equal(warnings.length, 2)
    await assemble('buddy', missing)
    await assemble('consult', missing)
    assert.equal(warnings.length, 2)
    await assemble('standard', missing)
    assert.equal(warnings.length, 2)
  } finally {
    console.warn = originalWarn
  }
})
