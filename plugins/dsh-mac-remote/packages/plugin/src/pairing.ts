import { z } from 'zod'
import { DEFAULT_CUA_PORT, DEFAULT_CUA_SERVER_NAME } from './cua/config.js'

export const PAIRING_CODE_PREFIX = 'dsmr1.'

const fingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/)
const pairingSchema = z.object({
  v: z.literal(1),
  ssh: z.string().trim().min(1).max(255).refine(value => !/\s/.test(value) && !value.startsWith('-')),
  sshPort: z.number().int().min(1).max(65535),
  lanPort: z.number().int().min(1).max(65535),
  token: z.string().min(16).max(1024).refine(value => value.trim() === value),
  fp: fingerprintSchema,
  cuaPort: z.number().int().min(1).max(65535).default(DEFAULT_CUA_PORT),
  cuaName: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/).default(DEFAULT_CUA_SERVER_NAME),
  hostId: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(120).optional(),
}).strict()

export type PairingPayload = z.infer<typeof pairingSchema>

/** Fields a Host needs to produce a pairing code. */
export interface PairingHostInput {
  sshTarget: string
  sshPort: number
  lanPort: number
  accessToken: string
  identityFingerprint: string
  cuaEndpoint: string
  cuaServerName: string
  hostId: string
  name?: string
}

/** Encode a Host's connection facts into one copyable pairing code. */
export function encodePairingCode(input: PairingHostInput): string {
  let cuaPort = DEFAULT_CUA_PORT
  try {
    const endpoint = new URL(input.cuaEndpoint)
    if (endpoint.port !== '') cuaPort = Number(endpoint.port)
  } catch { /* invalid endpoint falls back to the default port */ }
  const payload = pairingSchema.parse({
    v: 1,
    ssh: input.sshTarget,
    sshPort: input.sshPort,
    lanPort: input.lanPort,
    token: input.accessToken,
    fp: input.identityFingerprint,
    cuaPort,
    cuaName: input.cuaServerName,
    hostId: input.hostId,
    ...(input.name === undefined ? {} : { name: input.name }),
  })
  return PAIRING_CODE_PREFIX + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

/** Decode a pairing code; rejects anything that does not match the published format. */
export function decodePairingCode(code: string): PairingPayload {
  const trimmed = code.trim()
  if (!trimmed.startsWith(PAIRING_CODE_PREFIX)) throw new Error('Invalid pairing code.')
  let raw: unknown
  try {
    raw = JSON.parse(Buffer.from(trimmed.slice(PAIRING_CODE_PREFIX.length), 'base64url').toString('utf8'))
  } catch {
    throw new Error('Invalid pairing code.')
  }
  const parsed = pairingSchema.safeParse(raw)
  if (!parsed.success) throw new Error('Invalid pairing code.')
  return parsed.data
}

type PairingSavedHost = { id: string; name: string; host: string; port: number; accessToken?: string; identityFingerprint?: string }

export interface PairingClientConfigPatch {
  lan: {
    enabled: boolean
    hosts: Array<{ id: string; name: string; host: string; port: number; accessToken?: string; identityFingerprint?: string }>
  }
  cua: { enabled: boolean; client: { sshTarget: string; sshPort: number; port: number; remotePort: number; forwardPort: number; localForwardPort: number } }
  role: 'client'
}

/**
 * Build the client-side configuration patch for a decoded pairing code.
 * The Mac reaches the Host through its own SSH local forward, so the saved
 * LAN host is loopback; the same SSH process also carries the CUA reverse forward.
 */
export function pairingClientPatch(payload: PairingPayload, existingHosts: readonly PairingSavedHost[]): PairingClientConfigPatch {
  const hostId = pairedHostId(payload)
  const entry = {
    id: hostId,
    name: payload.name ?? payload.ssh,
    host: '127.0.0.1',
    port: payload.lanPort,
    accessToken: payload.token,
    identityFingerprint: payload.fp,
  }
  const hosts = [...existingHosts.filter(host => host.id !== hostId), entry]
  return {
    role: 'client',
    lan: { enabled: false, hosts },
    cua: {
      enabled: true,
      client: {
        sshTarget: payload.ssh,
        sshPort: payload.sshPort,
        port: payload.cuaPort,
        remotePort: payload.cuaPort,
        forwardPort: payload.lanPort,
        localForwardPort: payload.lanPort,
      },
    },
  }
}

/** Deterministic saved-host id for a pairing payload, used to replace an older pairing. */
export function pairedHostId(payload: Pick<PairingPayload, 'ssh' | 'lanPort'>): string {
  return `paired-${payload.ssh.replace(/[^A-Za-z0-9_-]/g, '_')}-${payload.lanPort}`
}

