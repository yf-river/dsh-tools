/**
 * Session split, host half.
 *
 * This bundle is a Client-only feature: two Conversations side by side is
 * rendering work, and reading-position memory is per-browser state that must
 * not be shared between devices. The Host half therefore owns nothing — it
 * exists because a package's Client bundle is discovered by scanning the Host
 * Loader's entries, so the package has to mount as a plugin to be seen at all.
 *
 * @module @yf-river/dsh-session-split
 */

/** Services this half needs; it provides nothing, so the list stays empty. */
export const inject = []

/**
 * Mount the bundle. Everything the feature does happens in the Client half.
 * @param ctx - Host plugin context, used only for the load record.
 */
export function apply(ctx) {
  ctx.logger?.info?.('session-split: Client-only bundle mounted')
}
