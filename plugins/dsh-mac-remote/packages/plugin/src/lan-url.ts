/**
 * Default LAN Host listener port. The manual connection form prefills it so a
 * Host running the default configuration only needs an address and a token.
 */
export const DEFAULT_LAN_PORT = 59290

/** Connection data for the LAN client, not a browsable Host web page. */
export interface LanConnectionAddress {
  /** Canonical IP literal without IPv6 brackets; DNS names are not accepted. */
  host: string
  port: number
  accessToken: string
  /**
   * Full SHA-256 (lowercase hex) of the Host identity public key. When present,
   * the client refuses any discovery response with a different key, closing the
   * first-contact TOFU window for URLs delivered out of band.
   */
  identityFingerprint?: string
}

const MAX_TOKEN_LENGTH = 1024
const MAX_URL_LENGTH = 16_384
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/
const IDENTITY_FINGERPRINT = /^[0-9a-f]{64}$/

function invalidConnectionUrl(): never {
  // Never include input, token, URL parser errors or their causes in diagnostics.
  throw new Error('Invalid LAN connection URL.')
}

function validateHost(host: string): void {
  if (typeof host !== 'string' || host.length > 45 || !host) invalidConnectionUrl()
  if (host.includes(':')) {
    // WHATWG URL is available in browsers and validates IPv6 without node:net.
    // Comparing the raw literal also rejects expanded/uppercase/noncanonical forms,
    // zone identifiers, IPv4-tail aliases, brackets and URL authority injection.
    if (!/^[0-9a-f:]+$/.test(host) || host === '::') invalidConnectionUrl()
    try {
      if (new URL(`http://[${host}]/`).hostname !== `[${host}]`) invalidConnectionUrl()
    } catch { invalidConnectionUrl() }
  } else {
    const parts = host.split('.')
    if (parts.length !== 4 || parts.some(part => !/^(0|[1-9][0-9]{0,2})$/.test(part) || Number(part) > 255)
      || host === '0.0.0.0') invalidConnectionUrl()
  }
}

function validateAddress(address: LanConnectionAddress): void {
  if (!address || typeof address !== 'object') invalidConnectionUrl()
  validateHost(address.host)
  if (!Number.isInteger(address.port) || address.port < 1 || address.port > 65535) invalidConnectionUrl()
  if (typeof address.accessToken !== 'string' || address.accessToken.length > MAX_TOKEN_LENGTH
    || address.accessToken.trim().length < 16 || CONTROL_CHARACTERS.test(address.accessToken)) invalidConnectionUrl()
  if (address.identityFingerprint !== undefined
    && (typeof address.identityFingerprint !== 'string' || !IDENTITY_FINGERPRINT.test(address.identityFingerprint))) {
    invalidConnectionUrl()
  }
}

/**
 * Serialize an importable LAN connection address. Do not navigate to this URL.
 * The token lives only in the fragment to avoid sending it in accidental HTTP
 * requests; the full string is still a secret and must not be logged.
 * Tokens retain their original padding and are limited to 1024 UTF-16 units.
 * The optional identity fingerprint anchors the Host key independently of
 * unauthenticated discovery and stays in the same secret fragment.
 */
export function formatLanConnectionUrl(address: LanConnectionAddress): string {
  validateAddress(address)
  let token: string
  try { token = encodeURIComponent(address.accessToken) } catch { invalidConnectionUrl() }
  const host = address.host.includes(':') ? `[${address.host}]` : address.host
  const fingerprint = address.identityFingerprint === undefined ? '' : `&fingerprint=${address.identityFingerprint}`
  return `http://${host}:${address.port}/#token=${token}${fingerprint}`
}

/**
 * Parse only the dedicated format emitted above (maximum 16384 UTF-16 units).
 * An omitted port means 80: WHATWG URL serialization removes explicit :80.
 * All other ports must be explicit canonical decimal integers. The root slash
 * and the encodeURIComponent-encoded token fragment are mandatory; the
 * lowercase-hex identity fingerprint is optional and must be the last fragment
 * parameter. No URL normalization, whitespace trimming or token trimming is
 * performed.
 */
export function parseLanConnectionUrl(input: string): LanConnectionAddress {
  if (typeof input !== 'string' || input.length > MAX_URL_LENGTH || CONTROL_CHARACTERS.test(input)) invalidConnectionUrl()
  // Check the original spelling before URL can normalize aliases, paths or auth.
  const match = /^http:\/\/(\[[0-9a-f:]+\]|[0-9.]+)(?::([1-9][0-9]{0,4}))?\/#token=([^\s&#]*)(?:&fingerprint=([0-9a-f]{64}))?$/.exec(input)
  if (!match) invalidConnectionUrl()
  const host = match[1].startsWith('[') ? match[1].slice(1, -1) : match[1]
  const port = match[2] === undefined ? 80 : Number(match[2])
  let accessToken: string
  try {
    accessToken = decodeURIComponent(match[3])
    // Avoid form decoding (+ => space), malformed escapes, raw delimiters and
    // ambiguous encodings. Import exactly the formatter's fragment grammar.
    if (encodeURIComponent(accessToken) !== match[3]) invalidConnectionUrl()
  } catch { invalidConnectionUrl() }
  const address = { host, port, accessToken, ...(match[4] === undefined ? {} : { identityFingerprint: match[4] }) }
  validateAddress(address)
  return address
}
