/**
 * Per-session costs for the insight cards, read from the cost-meter ledger.
 *
 * The insight page's own `costUsd` comes from a models.dev price book, which
 * leaves models it does not know at `—`. The meter bills every call it observed,
 * including subscription-plan and wrapper providers, so the cards report its
 * ledger amounts and keep the book only as a fallback.
 *
 * The meter splits its session-list RPC into its own contribution, which it
 * mounts on demand and never as part of the main half; the reader mounts it here
 * and then calls the namespace that mount publishes.
 */

import { chunkLoader } from './chunkLoader'
import type { ClientCtx } from './services'

/** One session's billed amounts from the meter ledger. */
export interface MeterSessionCost {
  id: string
  found: boolean
  cost: number
  costCny?: number
}

/** The meter's session-list contribution chunk. */
interface SessionListChunk {
  CONTRIBUTION: unknown
}

/** The namespace the contribution publishes. */
interface SessionListFace {
  getSessionListCosts(query: { sessionIds: string[]; period: 'total' | 'today' }): Promise<
    { ok: true, value: MeterSessionCost[] } | { ok: false, error?: { message?: string } }
  >
}

/** `remote` service: mounts contributions and exposes their namespaces. */
interface RemoteService {
  $mount(contribution: unknown): Promise<() => void>
}

/** Largest batch the meter accepts in one read. */
const BATCH = 100

/**
 * Collect session costs through the meter's RPC face.
 * @param face - the mounted session-list namespace.
 * @param ids - session ids to price.
 * @returns costs by session id, omitting sessions the ledger never billed.
 */
async function readCosts(face: SessionListFace, ids: string[]): Promise<Map<string, MeterSessionCost>> {
  const out = new Map<string, MeterSessionCost>()
  for (let at = 0; at < ids.length; at += BATCH) {
    try {
      const answer = await face.getSessionListCosts({ sessionIds: ids.slice(at, at + BATCH), period: 'total' })
      if (!answer.ok) continue
      for (const row of answer.value) out.set(row.id, row)
    } catch {
      // One failed batch leaves the rest priced; the cards fall back per session.
    }
  }
  return out
}

/** The reader, published once the contribution is mounted. */
let pending: Promise<((ids: string[]) => Promise<Map<string, MeterSessionCost>>) | null> | undefined

/**
 * Drop the cached reader so the next call resolves again.
 *
 * The cache exists because mounting the contribution is not idempotent; a test
 * that swaps the meter face needs a clean slate.
 * @returns nothing.
 */
export function resetSessionCostReader(): void {
  pending = undefined
}

/**
 * Resolve a reader for session costs.
 * @param ctx - the dsh-lens client context.
 * @returns a function returning costs by session id, or null when the meter is absent.
 */
export function sessionCostReader(ctx: ClientCtx): Promise<((ids: string[]) => Promise<Map<string, MeterSessionCost>>) | null> {
  pending ??= new Promise((resolve) => {
    // Every `remote` access needs the declaration this scope provides: the context
    // proxy rejects an undeclared read, and `$mount` is such a read.
    ctx.inject(['remote'], (scope) => {
      const lookup = (scope as unknown as { get(name: string): unknown }).get.bind(scope)
      const remote = lookup('remote') as RemoteService | undefined
      if (remote?.$mount === undefined) { resolve(null); return }
      const load = chunkLoader()
      if (load === null) { resolve(null); return }
      void load('./client.session-list.js')
        .then(async chunk => {
          const unmount = await remote.$mount((chunk as SessionListChunk).CONTRIBUTION)
          ctx.effect(() => unmount, 'dsh-lens: cost-meter session-list contribution')
          // The namespace appears once the contribution above mounts.
          const face = lookup('remote.costMeter') as SessionListFace | undefined
          resolve(face === undefined
            ? async () => new Map<string, MeterSessionCost>()
            : ids => readCosts(face, ids))
        })
        .catch(() => { resolve(null) })
    })
  })
  return pending
}

