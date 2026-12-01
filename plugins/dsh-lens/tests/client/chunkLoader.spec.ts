import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'vitest'
import { bundleLoader, chunkLoader, installChunkLoader } from '../../src/client/chunkLoader'

describe('bundleLoader', () => {
  test('returns null without a binding or without its async member', () => {
    assert.equal(bundleLoader(undefined), null)
    assert.equal(bundleLoader({}), null)
  })

  test('forwards the specifier through the bundle binding', async () => {
    const seen: string[] = []
    const load = bundleLoader({ async: async (spec: string) => { seen.push(spec); return { marker: spec } } })
    assert.ok(load !== null)
    assert.deepEqual(await load('./client.x.js'), { marker: './client.x.js' })
    assert.deepEqual(seen, ['./client.x.js'])
  })
})

describe('chunkLoader', () => {
  afterEach(() => { installChunkLoader(null) })

  test('without an override it defers to the bundle binding', () => {
    installChunkLoader(null)
    // This spec has no wrapper-supplied `require`, so the bundle path yields null;
    // bundleLoader above covers the binding that a real bundle carries.
    assert.equal(chunkLoader(), null)
  })

  test('returns the installed loader, replacing an earlier one', async () => {
    installChunkLoader(async () => ({ first: true }))
    assert.deepEqual(await chunkLoader()!('./x.js'), { first: true })
    installChunkLoader(async () => ({ second: true }))
    assert.deepEqual(await chunkLoader()!('./x.js'), { second: true })
  })

  test('clearing the override falls back to the bundle binding', () => {
    installChunkLoader(async () => ({}))
    assert.ok(chunkLoader() !== null)
    installChunkLoader(null)
    assert.equal(chunkLoader(), null)
  })
})
