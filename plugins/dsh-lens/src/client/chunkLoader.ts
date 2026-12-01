/**
 * The bundle wrapper's chunk loader.
 *
 * The wrapper passes `require` into every bundle factory, so that binding always
 * exists at runtime; a harness that imports a module directly has no such
 * binding, so specs install their own loader through `installChunkLoader`.
 */

/** Loads one package-local chunk by its `./client.<name>.js` specifier. */
export type ChunkLoader = (spec: string) => Promise<unknown>

/** Harness override; the bundle never sets it. */
let installed: ChunkLoader | null = null

/**
 * Install a chunk loader for tests, or clear the override.
 * @param loader - the replacement loader, or null to fall back to the bundle's own.
 * @returns nothing.
 */
export function installChunkLoader(loader: ChunkLoader | null): void {
  installed = loader
}

/**
 * Wrap the bundle's own `require.async`, if this module has one.
 * @param binding - the module-local `require`, when the bundle supplied it.
 * @returns the wrapped loader, or null when the binding is absent.
 */
export function bundleLoader(binding: { async?(spec: string): Promise<unknown> } | undefined): ChunkLoader | null {
  const run = binding?.async
  if (typeof run !== 'function') return null
  return spec => run.call(binding, spec)
}

/**
 * Resolve the chunk loader.
 * @returns the installed loader, else the bundle's own, else null.
 */
export function chunkLoader(): ChunkLoader | null {
  if (installed !== null) return installed
  // `require` is the wrapper's module-local binding; a harness supplies its own
  // loader through installChunkLoader instead of reaching this branch.
  return bundleLoader(require as unknown as { async?(spec: string): Promise<unknown> })
}
