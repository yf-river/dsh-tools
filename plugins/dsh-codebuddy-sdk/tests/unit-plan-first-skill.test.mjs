import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context, Service } from '@deepseek-ai/cordis'
import { registerPlanFirstSkill } from '../src/plan-first-skill.ts'

/** Mirrors the registry contract: registrations are effects of the calling context's fiber. */
class MockSkills extends Service {
  constructor(ctx) {
    super(ctx, 'skills')
    this.providers = []
  }

  registerProvider(create) {
    const provider = create()
    this.providers.push(provider)
    return this.ctx.effect(() => () => {
      this.providers = this.providers.filter(candidate => candidate !== provider)
    })
  }
}

function setup() {
  const ctx = new Context()
  const skills = new MockSkills(ctx)
  const fiber = ctx.plugin({ name: 'codebuddy-test', apply: sub => { registerPlanFirstSkill(sub) } })
  return { ctx, skills, fiber }
}

async function settle() {
  await new Promise(resolve => setImmediate(resolve))
}

test('registers the plan-first skill under its bundled provider', async () => {
  const { skills } = setup()
  await settle()
  assert.equal(skills.providers.length, 1)
  assert.equal(skills.providers[0].name, 'dsh-codebuddy-sdk')
  const list = await skills.providers[0].list()
  assert.equal(list.length, 1)
  assert.equal(list[0].name, 'plan-first')
  assert.equal(list[0].provider, 'dsh-codebuddy-sdk')
  assert.equal(list[0].source, 'bundled')
  assert.equal(list[0].rank, 600)
  assert.deepEqual(list[0].invocation, { modelInvocable: true, userInvocable: true })
  assert.ok(list[0].description.includes('plan-first'))
})

test('loads the full plan-first body without the YAML frontmatter', async () => {
  const { skills } = setup()
  await settle()
  const [candidate] = await skills.providers[0].list()
  const definition = await skills.providers[0].get(candidate, {})
  assert.equal(definition.name, 'plan-first')
  assert.ok(definition.content.startsWith('# Plan-first mode'))
  assert.ok(!definition.content.includes('name: plan-first'), 'frontmatter must not reach the model')
  for (const heading of [
    '## How a plan is delivered',
    '## Approval rules (strict)',
    '## Execution vs. mutation',
    '## Asking questions',
    '## Finalization',
  ]) {
    assert.ok(definition.content.includes(heading), heading)
  }
  assert.ok(!definition.content.includes('exit_plan_mode'))
  assert.ok(definition.content.includes('A great plan is very detailed'))
  assert.ok(definition.content.includes('A plan is a deliverable, not a chat reply'))
  assert.ok(definition.content.includes('Concise means no filler and no repetition — never missing decisions'))
  assert.ok(!definition.content.includes('Expand only when the user asks for more detail'))
  // The plan is delivered as a plain reply, never through an approval card:
  // text attached to a tool call renders as process, so the user never reads it.
  const delivery = definition.content.slice(
    definition.content.indexOf('## How a plan is delivered'),
    definition.content.indexOf('## Approval rules (strict)'),
  )
  assert.ok(delivery.includes('do not call any tool'))
  assert.ok(delivery.includes('Do not use `ask_user_question` to ask for plan approval'))
  assert.ok(!definition.content.includes('Keep planning'))
  assert.ok(!definition.content.includes('plan-review'))
})

test('unregisters the provider when the plugin fiber is disposed', async () => {
  const { skills, fiber } = setup()
  await settle()
  assert.equal(skills.providers.length, 1)
  await fiber.dispose()
  await settle()
  assert.equal(skills.providers.length, 0)
})

test('skips registration when no skills service is composed', async () => {
  const ctx = new Context()
  assert.doesNotThrow(() => {
    ctx.plugin({ name: 'codebuddy-test', apply: sub => { registerPlanFirstSkill(sub) } })
  })
  await settle()
})
