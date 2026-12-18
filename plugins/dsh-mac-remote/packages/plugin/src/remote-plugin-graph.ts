/** Pure transformation of DSH client boot graphs for Remote plugin loading. */

export interface BootGraphEntry {
  id: string
  url: string
  rev: string
  inject?: string[]
  immediately?: boolean
  external?: string[]
  config?: Record<string, unknown>
  isolation?: { script?: boolean; style?: boolean }
}

export interface BootGraphBatch {
  phase: 'bootstrap' | 'application'
  url: string
  rev: string
  entries: string[]
}

export interface BootGraph {
  rev: string
  release?: { version: string; commit?: string }
  entries: BootGraphEntry[]
  batches: BootGraphBatch[]
}

const LOCAL_PLUGIN_IDS = new Set(['@yf-river/dsh-mac-remote'])
const OFFICIAL_PREFIX = '@deepseek-ai/'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Validate the minimal wire shape needed to merge a remote graph. */
export function readBootGraph(value: unknown): BootGraph | undefined {
  if (!isRecord(value) || typeof value.rev !== 'string' || !Array.isArray(value.entries) || !Array.isArray(value.batches)) return undefined
  for (const entry of value.entries) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.url !== 'string' || typeof entry.rev !== 'string') return undefined
  }
  for (const batch of value.batches) {
    if (!isRecord(batch) || (batch.phase !== 'bootstrap' && batch.phase !== 'application') || typeof batch.url !== 'string' || typeof batch.rev !== 'string' || !Array.isArray(batch.entries)) return undefined
  }
  return value as unknown as BootGraph
}

function rewriteUrl(url: string, proxyBase: string): string {
  return url.startsWith('/') ? `${proxyBase}${url.slice(1)}` : `${proxyBase}${url}`
}

/**
 * Merge the connected Host's client graph into the page's local boot graph.
 *
 * - The local release identity is preserved so DSH's release gate accepts it.
 * - Official entries present only locally are removed (the Host disabled them).
 * - Non-official local entries (the Remote plugin itself and local extras) stay.
 * - Remote-only entries load through the same-origin proxy base URL.
 */
export function buildRemoteClientGraph(localGraph: BootGraph, remoteGraph: BootGraph, proxyBase: string): BootGraph {
  const localById = new Map(localGraph.entries.map(entry => [entry.id, entry]))
  const remoteById = new Map(remoteGraph.entries.map(entry => [entry.id, entry]))
  const entries: BootGraphEntry[] = []
  const batches: BootGraphBatch[] = []
  const added = new Set<string>()

  for (const remote of remoteGraph.entries) {
    const local = localById.get(remote.id)
    if (local !== undefined) { entries.push({ ...local }); continue }
    const entry: BootGraphEntry = { ...remote, url: rewriteUrl(remote.url, proxyBase) }
    entries.push(entry)
    added.add(remote.id)
  }
  for (const local of localGraph.entries) {
    if (remoteById.has(local.id) || added.has(local.id)) continue
    if (LOCAL_PLUGIN_IDS.has(local.id)) { entries.push({ ...local }); continue }
    if (local.id.startsWith(OFFICIAL_PREFIX)) continue
    entries.push({ ...local })
  }

  const keptIds = new Set(entries.map(entry => entry.id))
  const addedBatchable = new Set([...added].filter(id => remoteById.get(id)?.isolation?.script !== true))
  const addedScriptIsolated = new Set([...added].filter(id => remoteById.get(id)?.isolation?.script === true))
  const covered = new Set<string>()
  for (const batch of localGraph.batches) {
    const kept = batch.entries.filter(id => keptIds.has(id) && localById.has(id) && !added.has(id))
    const fresh = kept.filter(id => !covered.has(id))
    if (fresh.length > 0) {
      for (const id of fresh) covered.add(id)
      batches.push({ ...batch, entries: fresh })
    }
  }
  for (const remoteBatch of remoteGraph.batches) {
    const kept = remoteBatch.entries.filter(id => addedBatchable.has(id) && !covered.has(id))
    if (kept.length === 0) continue
    for (const id of kept) covered.add(id)
    batches.push({
      phase: remoteBatch.phase === 'bootstrap' ? 'application' : remoteBatch.phase,
      url: rewriteUrl(remoteBatch.url, proxyBase),
      rev: remoteBatch.rev,
      entries: kept,
    })
  }
  for (const id of addedBatchable) {
    if (covered.has(id)) continue
    const entry = remoteById.get(id)!
    batches.push({ phase: 'application', url: rewriteUrl(entry.url, proxyBase), rev: entry.rev, entries: [id] })
  }
  // Script-isolated entries load from their own URL; they never join a batch.
  void addedScriptIsolated
  return {
    rev: `remote:${remoteGraph.rev}`,
    ...(localGraph.release === undefined ? {} : { release: localGraph.release }),
    entries,
    batches,
  }
}

/** Proxy base prefix relative to the page document; no leading slash. */
export const REMOTE_PLUGIN_PROXY_BASE = 'dsh-mac-remote-plugins/'
