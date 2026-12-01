/**
 * Mounts the cost-meter host half as a child plugin of dsh-lens.
 *
 * dsh-lens owns the only Loader row, so the meter arrives through `ctx.plugin()`
 * instead of a row of its own. The meter ships as its own module tree under
 * `lib/meter/` rather than being bundled in: it loads locale files and spawns a
 * ledger worker by path, both of which a single-file bundle would break. The
 * specifier is built at runtime so no bundler rewrites it.
 */

import type { Context } from '@deepseek-ai/cordis'

/** The cost-meter host plugin body and its declaration name. */
interface MeterHost {
  apply(ctx: Context): void
  name: string
}

/** The meter's Typert manifest: its RPC surface, registered apart from the Loader row. */
interface MeterTypert {
  package: string
  face: 'host'
}

/** Path of the vendored meter entry, relative to the built host bundle; split so no bundler folds it into a static import. */
const METER_DIR = './meter'
const METER_FILE = 'index.js'
/** The meter's Typert manifest file, whose RPC declarations the lens host must publish. */
const METER_TYPERT = 'typert.host.js'

/** Loads a module by URL; parameterized so a spec can supply the meter without the built tree. */
export type ModuleLoader = (url: string) => Promise<Record<string, unknown>>

/** Runtime module loading for the entry and the Typert manifest. */
const loadModule: ModuleLoader = url => import(/* @vite-ignore */ url) as Promise<Record<string, unknown>>

/**
 * Mount the meter for the lifetime of the calling fiber.
 * @param ctx - the dsh-lens plugin context.
 * @param load - module loader; defaults to the runtime dynamic import.
 * @returns nothing; the mount is an effect owned by the caller.
 */
export function mountCostMeter(ctx: Context, load: ModuleLoader = loadModule): void {
  ctx.effect(() => {
    let disposed = false
    const entry = new URL(`${METER_DIR}/${METER_FILE}`, import.meta.url).href
    const typertEntry = new URL(`${METER_DIR}/${METER_TYPERT}`, import.meta.url).href
    void load(entry).then(async (loaded) => {
      const meter = loaded as unknown as MeterHost
      if (disposed || typeof meter?.apply !== 'function') return
      // The Typert loader scans Loader rows, and the meter has no row of its own.
      const manifest = (await load(typertEntry)).default as MeterTypert
      ctx.inject(['typert'], (typertCtx) => {
        const registry = (typertCtx as unknown as { typert: { getPackage(n: string, f: string): unknown, register(m: unknown): unknown } }).typert
        if (registry.getPackage(manifest.package, manifest.face) !== undefined) return
        typertCtx.effect(() => registry.register(manifest) as unknown as () => void, 'dsh-lens: cost-meter typert manifest')
      })
      ;(ctx.plugin as (p: unknown, name: string) => unknown)({ apply: meter.apply }, 'dsh-lens-cost-meter')
    }).catch((error: unknown) => {
      ctx.logger?.warn?.(error)
    })
    return () => {
      disposed = true
    }
  }, 'dsh-lens: cost-meter host')
}
