import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { mountCostMeter, type ModuleLoader } from '../../src/lens-meter'

interface FakeCtx {
  effect(fn: () => unknown, label: string): () => void
  plugin(plugin: unknown, name?: string): unknown
  inject(deps: string[], cb: (scope: unknown) => void): void
  logger: { warn(message: unknown): void }
}

/** A context that records the effects, child plugins and injects the mount asks for. */
function fakeContext(registered?: { package: string, face: string }): {
  ctx: FakeCtx
  labels: string[]
  plugged: { apply: unknown }[]
  pluginNames: (string | undefined)[]
  injects: string[][]
  manifestRegistrations: unknown[]
  warnings: unknown[]
  run(): Promise<void>
} {
  const disposers: (() => void)[] = []
  const labels: string[] = []
  const plugged: { apply: unknown }[] = []
  const pluginNames: (string | undefined)[] = []
  const injects: string[][] = []
  const manifestRegistrations: unknown[] = []
  const warnings: unknown[] = []
  const ctx: FakeCtx = {
    effect(fn, label) {
      labels.push(label)
      const off = fn()
      if (typeof off === 'function') disposers.push(off as () => void)
      return () => {}
    },
    plugin(plugin, name) {
      plugged.push(plugin as { apply: unknown })
      pluginNames.push(name)
      return {}
    },
    inject(deps, cb) {
      injects.push(deps)
      cb({
        effect: (fn: () => unknown) => { fn(); return () => {} },
        typert: {
          getPackage: () => registered,
          register: (manifest: unknown) => { manifestRegistrations.push(manifest); return () => {} },
        },
      })
    },
    logger: { warn: message => { warnings.push(message) } },
  }
  return {
    ctx,
    labels,
    plugged,
    pluginNames,
    injects,
    manifestRegistrations,
    warnings,
    run: async () => { for (const off of disposers) off() },
  }
}

/** A loader returning the meter host and its Typert manifest by URL suffix. */
function loaderOf(meter: Record<string, unknown>, manifest: Record<string, unknown> = { package: 'm', face: 'host' }): ModuleLoader {
  return async url =>
    url.endsWith('typert.host.js') ? { default: manifest } : meter
}

/** Let the mount's promise chain settle. */
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

describe('mountCostMeter', () => {
  test('loads the meter, publishes its Typert manifest, then mounts the child plugin', async () => {
    const fake = fakeContext()
    mountCostMeter(fake.ctx as never, loaderOf({ apply: () => {} }))
    await settle()
    assert.deepEqual(fake.labels, ['dsh-lens: cost-meter host'], 'one labelled effect owns the mount')
    assert.deepEqual(fake.injects, [['typert']], 'the Typert registry is required')
    assert.deepEqual(fake.manifestRegistrations, [{ package: 'm', face: 'host' }])
    assert.deepEqual(fake.pluginNames, ['dsh-lens-cost-meter'])
    assert.equal(fake.plugged.length, 1)
  })

  test('skips the manifest when the registry already owns it', async () => {
    const fake = fakeContext({ package: 'm', face: 'host' })
    mountCostMeter(fake.ctx as never, loaderOf({ apply: () => {} }))
    await settle()
    assert.deepEqual(fake.manifestRegistrations, [], 'a registered manifest is not registered twice')
    assert.equal(fake.plugged.length, 1, 'the meter still mounts')
  })

  test('does not mount a module without apply', async () => {
    const fake = fakeContext()
    mountCostMeter(fake.ctx as never, loaderOf({}))
    await settle()
    assert.deepEqual(fake.plugged, [])
  })

  test('does not mount after the effect is disposed', async () => {
    const fake = fakeContext()
    mountCostMeter(fake.ctx as never, loaderOf({ apply: () => {} }))
    await fake.run()
    await settle()
    assert.deepEqual(fake.plugged, [], 'a disposed fiber mounts nothing')
  })

  test('warns instead of throwing when the meter cannot load', async () => {
    const fake = fakeContext()
    mountCostMeter(fake.ctx as never, async () => { throw new Error('missing meter tree') })
    await settle()
    assert.equal(fake.warnings.length, 1)
    assert.match(String(fake.warnings[0]), /missing meter tree/)
    assert.deepEqual(fake.plugged, [])
  })
})
