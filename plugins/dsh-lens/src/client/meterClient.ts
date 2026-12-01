/**
 * Mounts the cost-meter browser half inside dsh-lens.
 *
 * The meter ships as a package-local chunk (`lib/client.meter.js`) instead of a
 * Loader row of its own, so one plugin owns both halves of the merged UI. That
 * chunk's `apply` registers the sidebar balance strip, the composer dock, the
 * turn-cost tail and the cost settings sections.
 */

import { chunkLoader } from './chunkLoader'
import type { ClientCtx } from './services'

/** Registration faces the meter chunk exports after `apply` runs. */
interface MeterHalf {
  apply(ctx: ClientCtx): void
  inject: string[]
}

/**
 * Load and mount the meter chunk once per browser session.
 * @param ctx - the dsh-lens client context.
 * @returns nothing; the mount is an effect owned by the caller.
 */
export function mountMeterClient(ctx: ClientCtx): void {
  ctx.effect(() => {
    let mounted = true
    const load = chunkLoader()
    if (load === null) return () => { mounted = false }
    void load('./client.meter.js').then((loaded) => {
      const half = loaded as MeterHalf
      if (!mounted || typeof half?.apply !== 'function') return
      (ctx.plugin as (p: unknown, name: string) => unknown)({ apply: half.apply, inject: half.inject }, 'dsh-lens-cost-meter')
    }).catch(() => {
      // A missing chunk leaves the context half intact; the boot audit reports it.
    })
    return () => { mounted = false }
  }, 'dsh-lens: cost-meter client')
}
