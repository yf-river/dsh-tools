import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RemoteClientPlugins } from '../src/client/remote-plugins.js'
import type { StatusFeed } from '../src/status-stream.js'
import type { RemoteStatus } from '../src/client/types.js'

const localGraph = {
  rev: 'l1', release: { version: '0.3.0', commit: 'abc' },
  entries: [
    { id: '@yf-river/dsh-mac-remote', url: '/plugins/mac.js', rev: 'l1' },
    { id: '@deepseek-ai/dsh-official', url: '/plugins/official.js', rev: 'l1' },
  ],
  batches: [],
}
const remoteGraph = {
  rev: 'r1', release: { version: '0.3.0', commit: 'abc' },
  entries: [{ id: '@yf-river/dsh-pinned-sessions', url: '/plugins/pinned.js', rev: 'r1' }],
  batches: [{ phase: 'application', url: '/plugins/pinned-batch.js', rev: 'r1', entries: ['@yf-river/dsh-pinned-sessions'] }],
}

function feed(initial: RemoteStatus) {
  let snapshot = initial
  const listeners = new Set<(status: RemoteStatus) => void>()
  const feed: StatusFeed<RemoteStatus> = {
    subscribe: (listener: (status: RemoteStatus) => void) => { listeners.add(listener); if (snapshot !== undefined) listener(snapshot); return () => listeners.delete(listener) },
    getSnapshot: () => snapshot,
    close: () => undefined,
  }
  return { feed, push(next: RemoteStatus) { snapshot = next; for (const listener of listeners) listener(snapshot) } }
}

const remoteStatus = (overrides: Partial<RemoteStatus> = {}): RemoteStatus => ({
  mode: 'remote', available: true, connected: true, transport: 'Direct', connectedTargetDeviceId: 'mac-1', recoveryGeneration: 1,
  remoteFeatures: { clientPlugins: true }, ...overrides,
} as RemoteStatus)

describe('RemoteClientPlugins', () => {
  beforeEach(() => { vi.stubGlobal('__DSH_BOOT__', JSON.parse(JSON.stringify(localGraph))) })
  afterEach(() => { vi.unstubAllGlobals() })

  it('syncs the merged graph when Remote becomes active and restores the local graph when it stops', async () => {
    const sync = vi.fn(async (_graph: unknown) => undefined)
    const stateFeed = feed({ mode: 'local', available: true, connected: false } as RemoteStatus)
    const states: string[] = []
    const syncClient = new RemoteClientPlugins({
      readModules: () => ({ entries: { sync } }),
      readGraph: async () => ({ graph: remoteGraph }),
      readConfig: () => true,
      feed: stateFeed.feed,
      onState: state => states.push(state.status),
    })
    const stop = syncClient.start()
    expect(sync).not.toHaveBeenCalled()
    stateFeed.push(remoteStatus())
    await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1))
    expect(sync.mock.calls[0]![0]).toMatchObject({ rev: 'remote:r1', release: { version: '0.3.0', commit: 'abc' } })
    expect(syncClient.snapshot()).toMatchObject({ status: 'remote' })
    stateFeed.push(remoteStatus({ mode: 'local', connected: false }))
    await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(2))
    expect(sync.mock.calls[1]![0]).toEqual(localGraph)
    expect(states).toContain('remote')
    expect(states.at(-1)).toBe('local')
    stop()
  })

  it('keeps local plugins when the config switch is off', async () => {
    const sync = vi.fn(async (_graph: unknown) => undefined)
    const stateFeed = feed(remoteStatus())
    const syncClient = new RemoteClientPlugins({
      readModules: () => ({ entries: { sync } }),
      readGraph: async () => ({ graph: remoteGraph }),
      readConfig: () => false,
      feed: stateFeed.feed,
    })
    const stop = syncClient.start()
    expect(sync).not.toHaveBeenCalled()
    expect(syncClient.snapshot().status).toBe('local')
    stop()
  })

  it('reports a version mismatch without syncing and records the error', async () => {
    const sync = vi.fn(async (_graph: unknown) => undefined)
    const onError = vi.fn()
    const stateFeed = feed(remoteStatus())
    const syncClient = new RemoteClientPlugins({
      readModules: () => ({ entries: { sync } }),
      readGraph: async () => ({ graph: { ...remoteGraph, release: { version: '0.2.0', commit: 'old' } } }),
      readConfig: () => true,
      feed: stateFeed.feed,
      onError,
    })
    const stop = syncClient.start()
    await vi.waitFor(() => expect(syncClient.snapshot().status).toBe('error'))
    expect(sync).not.toHaveBeenCalled()
    expect(syncClient.snapshot().message).toContain('different major.minor versions')
    stop()
  })

  it('accepts another release candidate or patch within the same major.minor series', async () => {
    const sync = vi.fn(async (_graph: unknown) => undefined)
    const stateFeed = feed(remoteStatus())
    const syncClient = new RemoteClientPlugins({
      readModules: () => ({ entries: { sync } }),
      readGraph: async () => ({ graph: { ...remoteGraph, release: { version: '0.3.0-rc.3', commit: 'other' } } }),
      readConfig: () => true,
      feed: stateFeed.feed,
    })
    const stop = syncClient.start()
    await vi.waitFor(() => expect(syncClient.snapshot().status).toBe('remote'))
    expect(sync).toHaveBeenCalledTimes(1)
    stop()
  })
})
