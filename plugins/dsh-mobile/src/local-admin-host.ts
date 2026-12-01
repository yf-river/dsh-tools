/** Browser-safe desktop-admin Host checks. Do not import Node APIs here. */

export const DESKTOP_ADMIN_HEADER = 'x-dsh-mobile-desktop-admin'
export const DESKTOP_ADMIN_MARKER = 'dsh-app://app'
/** Non-simple source marker for this plugin's same-origin JSON management actions. */
export const WEB_ADMIN_HEADER = 'x-dsh-mobile-web-admin'
export const WEB_ADMIN_MARKER = 'same-origin-json'
/** Boot-time global carrying this deployment's additional management Host IP literals. */
export const ADMIN_HOSTS_GLOBAL = '__DSH_MOBILE_ADMIN_HOSTS__'

/**
 * Read the Host allowlist the Host face injected into this document.
 *
 * The browser cannot read plugin config, so the Host face publishes the
 * effective list as a boot global. The value crosses a page boundary and is
 * treated as untrusted input: anything but a string array reads as empty, which
 * only narrows the surface back to the built-in hostnames.
 * @returns the admitted IP literals, or an empty list.
 */
export function injectedAdminAllowedHosts(): readonly string[] {
  const value = (globalThis as { readonly __DSH_MOBILE_ADMIN_HOSTS__?: unknown }).__DSH_MOBILE_ADMIN_HOSTS__
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

/** Attach separate Desktop/Web source markers only to matching mutating admin requests. */
export function localAdminRequestHeaders(
  init: RequestInit | undefined,
  location: Pick<Location, 'hostname' | 'protocol'>,
  adminAllowedHosts: readonly string[] = [],
): Headers {
  const headers = new Headers(init?.headers)
  if (!headers.has('content-type')) headers.set('content-type', 'application/json')
  headers.delete(DESKTOP_ADMIN_HEADER)
  headers.delete(WEB_ADMIN_HEADER)
  if (init?.method?.toUpperCase() === 'POST' && location.protocol === 'dsh-app:' && location.hostname === 'app') {
    headers.set(DESKTOP_ADMIN_HEADER, DESKTOP_ADMIN_MARKER)
  } else if (init?.method?.toUpperCase() === 'POST' && (location.protocol === 'http:' || location.protocol === 'https:')
    && isLocalAdminHostname(location.hostname, adminAllowedHosts)
    && headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() === 'application/json') {
    headers.set(WEB_ADMIN_HEADER, WEB_ADMIN_MARKER)
  }
  return headers
}

function unwrapBrackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
}

function parseIpv4(hostname: string): readonly [number, number, number, number] | undefined {
  const parts = hostname.split('.')
  if (parts.length !== 4) return undefined
  const octets: number[] = []
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/u.test(part)) return undefined
    const value = Number(part)
    if (value > 255) return undefined
    octets.push(value)
  }
  return octets as [number, number, number, number]
}

function isLoopbackIpv4(octets: readonly [number, number, number, number]): boolean {
  return octets[0] === 127
}

function isPrivateIpv4(octets: readonly [number, number, number, number]): boolean {
  return octets[0] === 10
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 192 && octets[1] === 168)
}

function isLinkLocalIpv4(octets: readonly [number, number, number, number]): boolean {
  return octets[0] === 169 && octets[1] === 254
}

/**
 * Hostnames that may appear on the DSH desktop admin surface.
 * Loopback, RFC1918, and IPv4 link-local are accepted. Public IPs,
 * CGNAT, and arbitrary DNS names stay rejected so DNS rebinding
 * cannot reach `/api/mobile-access`, unless a deployment names the exact
 * public listener in `adminAllowedHosts`.
 * @param hostname - Host header hostname or `location.hostname`.
 * @param adminAllowedHosts - Exact hostnames this deployment additionally admits; empty keeps the built-in set.
 * @returns whether the hostname may carry the management surface.
 */
export function isLocalAdminHostname(hostname: string, adminAllowedHosts: readonly string[] = []): boolean {
  const host = unwrapBrackets(hostname).trim().toLowerCase()
  if (host === 'localhost' || host === '::1') return true
  if (adminAllowedHosts.some(entry => unwrapBrackets(entry).trim().toLowerCase() === host && host !== '')) return true
  const octets = parseIpv4(host)
  if (octets === undefined) return false
  return isLoopbackIpv4(octets) || isPrivateIpv4(octets) || isLinkLocalIpv4(octets)
}

/**
 * Whether the current browser document should mount the desktop Mobile access
 * control. Dedicated Mobile HTTPS (the phone surface) stays native even when
 * the Host is a private LAN address. DSH Desktop (dsh-app://app) has neither,
 * so its protocol gated on the fixed hostname "app" counts too.
 * @param hostname - `location.hostname`.
 * @param search - `location.search`, checked for the preview opt-out.
 * @param frontend - the dedicated-Mobile marker, when the page carries one.
 * @param protocol - `location.protocol`.
 * @param adminAllowedHosts - Exact hostnames this deployment additionally admits.
 * @returns whether the desktop control belongs on this document.
 */
export function isDesktopAdminSurface(
  hostname: string,
  search = '',
  frontend?: string,
  protocol = '',
  adminAllowedHosts: readonly string[] = [],
): boolean {
  const query = search.startsWith('?') ? search.slice(1) : search
  return (protocol === 'dsh-app:' ? hostname === 'app' : (protocol === '' || protocol === 'http:' || protocol === 'https:') && isLocalAdminHostname(hostname, adminAllowedHosts))
    && frontend !== 'dedicated'
    && !new URLSearchParams(query).has('dsh-mobile-preview')
}
