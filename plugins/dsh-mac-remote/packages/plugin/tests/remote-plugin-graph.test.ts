import { describe, expect, it } from 'vitest'
import { buildRemoteClientGraph, readBootGraph, type BootGraph } from '../src/remote-plugin-graph.js'

function graph(overrides: Partial<BootGraph> = {}): BootGraph {
  return {
    rev: 'r1',
    release: { version: '0.3.0', commit: 'abc' },
    entries: [],
    batches: [],
    ...overrides,
  }
}

const entry = (id: string, extra: Record<string, unknown> = {}) => ({ id, url: `/plugins/${id}.js`, rev: 'r1', ...extra })

describe('readBootGraph', () => {
  it('accepts a valid graph and rejects malformed shapes', () => {
    expect(readBootGraph(graph({ entries: [entry('a')] }))).toBeDefined()
    expect(readBootGraph({ rev: 'r1', entries: [], batches: [] })).toBeDefined()
    expect(readBootGraph(null)).toBeUndefined()
    expect(readBootGraph({ rev: 'r1', entries: [{}], batches: [] })).toBeUndefined()
    expect(readBootGraph({ rev: 'r1', entries: [], batches: [{ phase: 'nope', url: '/x', rev: 'r', entries: [] }] })).toBeUndefined()
  })
})

describe('buildRemoteClientGraph', () => {
  it('keeps local entries shared with the Host and rewrites remote-only bundle URLs through the proxy', () => {
    const local = graph({ entries: [entry('@yf-river/dsh-mac-remote'), entry('@deepseek-ai/dsh-official', { url: '/plugins/official.js' })] })
    const remote = graph({ entries: [entry('@yf-river/dsh-mac-remote'), entry('@yf-river/dsh-pinned', { url: '/plugins/pinned.js' })] })
    const merged = buildRemoteClientGraph(local, remote, 'dsh-mac-remote-plugins/')
    expect(merged.entries.map(item => item.id)).toEqual(['@yf-river/dsh-mac-remote', '@yf-river/dsh-pinned'])
    expect(merged.entries[0]!.url).toBe('/plugins/@yf-river/dsh-mac-remote.js')
    expect(merged.entries[1]!.url).toBe('dsh-mac-remote-plugins/plugins/pinned.js')
    expect(merged.rev).toBe('remote:r1')
    expect(merged.release).toEqual(local.release)
  })

  it('drops official local plugins missing on the Host but keeps non-official local extras', () => {
    const local = graph({ entries: [entry('@deepseek-ai/dsh-disabled'), entry('local-extra')] })
    const merged = buildRemoteClientGraph(local, graph(), 'dsh-mac-remote-plugins/')
    expect(merged.entries.map(item => item.id)).toEqual(['local-extra'])
  })

  it('creates batches for added non-isolated entries and leaves script-isolated entries out of batches', () => {
    const remote = graph({
      entries: [entry('added'), entry('isolated', { isolation: { script: true } })],
      batches: [{ phase: 'application', url: '/plugins/batch.js', rev: 'r1', entries: ['added', 'isolated'] }],
    })
    const merged = buildRemoteClientGraph(graph(), remote, 'dsh-mac-remote-plugins/')
    expect(merged.batches).toHaveLength(1)
    expect(merged.batches[0]).toMatchObject({ entries: ['added'], url: 'dsh-mac-remote-plugins/plugins/batch.js', phase: 'application' })
    expect(merged.entries.map(item => item.id)).toContain('isolated')
  })

  it('adds a synthetic application batch when a remote-added entry has no batch coverage', () => {
    const remote = graph({ entries: [entry('lone')] })
    const merged = buildRemoteClientGraph(graph(), remote, 'dsh-mac-remote-plugins/')
    expect(merged.batches).toEqual([{ phase: 'application', url: 'dsh-mac-remote-plugins/plugins/lone.js', rev: 'r1', entries: ['lone'] }])
  })
})
