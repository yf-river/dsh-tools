import type { StatusFeed } from '../status-stream.js'
import type { RemoteStatus } from './types.js'
import { buildRemoteClientGraph, readBootGraph, REMOTE_PLUGIN_PROXY_BASE, type BootGraph } from '../remote-plugin-graph.js'

export interface ModulesLike {
  entries: { sync(graph: unknown): Promise<void> }
}

export interface RemotePluginSyncOptions {
  readModules: () => ModulesLike | undefined
  readGraph: () => Promise<unknown>
  readConfig: () => boolean
  feed: StatusFeed<RemoteStatus>
  onError?: (error: unknown) => void
  onState?: (state: RemotePluginSyncState) => void
}

export interface RemotePluginSyncState {
  status: 'idle' | 'syncing' | 'remote' | 'local' | 'unsupported' | 'error'
  message?: string
  entries?: number
}

function releaseSeries(release: BootGraph['release']): string | undefined {
  const match = release?.version.match(/^(\d+\.\d+)/)
  return match?.[1]
}

function compatibleRelease(local: BootGraph['release'], remote: BootGraph['release']): boolean {
  if (local === undefined || remote === undefined) return true
  const localSeries = releaseSeries(local)
  const remoteSeries = releaseSeries(remote)
  return localSeries === undefined || remoteSeries === undefined || localSeries === remoteSeries
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** Mirrors the connected Host's client plugin graph into this page while Remote mode is active. */
export class RemoteClientPlugins {
  private readonly localGraph: BootGraph | undefined
  private readonly localRelease: BootGraph['release']
  private state: RemotePluginSyncState = { status: 'idle' }

  private setState(state: RemotePluginSyncState): void {
    this.state = state
    this.options.onState?.(this.snapshot())
  }
  private tail: Promise<void> = Promise.resolve()
  private lastMode: 'local' | 'remote' = 'local'
  private lastRemoteKey = ''
  private appliedRemote = false
  private disposed = false

  constructor(private readonly options: RemotePluginSyncOptions) {
    this.localGraph = readBootGraph((globalThis as { __DSH_BOOT__?: unknown }).__DSH_BOOT__)
    this.localRelease = this.localGraph?.release
  }

  snapshot(): RemotePluginSyncState { return { ...this.state } }

  start(): () => void {
    const unsubscribe = this.options.feed.subscribe(status => { this.evaluate(status) })
    this.evaluate(this.options.feed.getSnapshot())
    return () => {
      this.disposed = true
      unsubscribe()
    }
  }

  private evaluate(status: RemoteStatus | undefined): void {
    if (this.disposed) return
    const modules = this.options.readModules()
    if (modules === undefined || this.localGraph === undefined) {
      this.setState({ status: 'unsupported', message: 'This page does not expose the DSH client module system.' })
      return
    }
    const remoteReady = status?.mode === 'remote' && status.connected === true
    const supported = status?.remoteFeatures?.clientPlugins === true
    const enabled = this.options.readConfig()
    if (!remoteReady || !supported || !enabled) {
      if (remoteReady && !supported && !this.appliedRemote) {
        this.setState({ status: 'unsupported', message: 'The connected Host does not support remote client plugins.' })
        return
      }
      if (remoteReady && !enabled) {
        this.setState({ status: 'local' })
        if (this.appliedRemote) this.restoreLocal(modules)
        return
      }
      this.lastMode = 'local'
      this.setState({ status: 'local' })
      if (this.appliedRemote) this.restoreLocal(modules)
      return
    }
    const key = `${status?.connectedTargetDeviceId ?? ''}:${status?.recoveryGeneration ?? 0}:${status?.connected === true}`
    this.lastMode = 'remote'
    if (key === this.lastRemoteKey && (this.state.status === 'remote' || this.state.status === 'syncing')) return
    this.lastRemoteKey = key
    this.setState({ status: 'syncing' })
    this.enqueue(async () => {
      try {
        const remoteRaw = await this.options.readGraph()
        if (this.disposed) return
        const remoteGraph = readBootGraph((remoteRaw as { graph?: unknown } | undefined)?.graph ?? remoteRaw)
        if (remoteGraph === undefined) throw new Error('The Host returned an invalid client plugin graph.')
        if (!compatibleRelease(this.localRelease, remoteGraph.release)) {
          this.setState({ status: 'error', message: 'The Remote Host and this DSH app use different major.minor versions; remote plugins were not loaded.' })
          return
        }
        const merged = buildRemoteClientGraph(this.localGraph!, remoteGraph, REMOTE_PLUGIN_PROXY_BASE)
        await modules.entries.sync(merged)
        this.appliedRemote = true
        this.setState({ status: 'remote', entries: merged.entries.length })
      } catch (error) {
        this.setState({ status: 'error', message: error instanceof Error ? error.message : String(error) })
        this.options.onError?.(error)
      }
    })
  }

  private restoreLocal(modules: ModulesLike): void {
    this.appliedRemote = false
    this.lastRemoteKey = ''
    this.setState({ status: 'local' })
    void this.enqueue(async () => {
      try { await modules.entries.sync(clone(this.localGraph!)) } catch (error) { this.options.onError?.(error) }
    })
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.tail = this.tail.then(task, task)
    return this.tail
  }
}
