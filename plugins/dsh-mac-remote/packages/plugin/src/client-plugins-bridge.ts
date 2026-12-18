import { MAX_SECURE_MESSAGE_BYTES } from '@dsh-remote/protocol'
import { z } from 'zod'
import type { SafeLogger } from './logging.js'
import { RpcError } from './safe-error.js'

export interface ClientModulesLike {
  graph(): unknown
  fetchBundle(request: Request): Promise<Response>
}

export interface PluginApiRequest {
  method: string
  path: string
  contentType?: string
  body?: string
}

export interface PluginApiResponse {
  status: number
  contentType: string
  body: string
}

export type PluginApiDispatcher = (request: PluginApiRequest, signal: AbortSignal) => Promise<PluginApiResponse>

const MAX_BUNDLE_BYTES = 3 * 1024 * 1024
const MAX_API_RESPONSE_BYTES = 1024 * 1024
const PLUGIN_PATH_PATTERN = /^\/plugins\/[A-Za-z0-9@._~!$&'()*+,;=:%/?-]+$/
const API_PATH_PATTERN = /^\/(?:api|plugin)\/[A-Za-z0-9@._~!$&'()*+,;=:%/-]+(?:\?[A-Za-z0-9@._~!$&'()*+,;=:%/?-]*)?$/

const bundleSchema = z.object({ path: z.string().min(1).max(4096) }).strict()
const apiSchema = z.object({
  method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().min(1).max(4096),
  contentType: z.string().max(256).optional(),
  body: z.string().max(MAX_SECURE_MESSAGE_BYTES).optional(),
}).strict()

function hasTraversal(value: string): boolean {
  return value.split('/').some(segment => segment === '..' || segment === '.')
}

/** Serves the Host's composed client-plugin graph and bundles over the authenticated peer channel. */
export class ClientPluginsBridge {
  constructor(
    private readonly readModules: () => ClientModulesLike | undefined,
    private readonly dispatchApi: PluginApiDispatcher | undefined,
    private readonly logger?: SafeLogger,
  ) {}

  async graph(): Promise<{ graph: unknown }> {
    const modules = this.readModules()
    if (modules === undefined) throw new RpcError('FEATURE_NOT_SUPPORTED', 'This Host does not provide client plugins.')
    return { graph: modules.graph() }
  }

  async bundle(input: unknown): Promise<{ status: number; contentType: string; body: string }> {
    const parsed = bundleSchema.safeParse(input)
    if (!parsed.success) throw new RpcError('INVALID_MESSAGE', 'The plugin bundle request is invalid.')
    const { path } = parsed.data
    if (!path.startsWith('/plugins/') || !PLUGIN_PATH_PATTERN.test(path) || hasTraversal(path)) {
      throw new RpcError('INVALID_MESSAGE', 'Only plugin bundle paths are allowed.')
    }
    const modules = this.readModules()
    if (modules === undefined) throw new RpcError('FEATURE_NOT_SUPPORTED', 'This Host does not provide client plugins.')
    const startedAt = performance.now()
    let response: Response
    try {
      response = await modules.fetchBundle(new Request(`http://dsh.internal${path}`, { method: 'GET' }))
    } catch (error) {
      this.logger?.warn('client plugin bundle fetch failed', { path })
      throw error
    }
    const contentType = response.headers.get('content-type') ?? 'application/octet-stream'
    if (response.status !== 200) return { status: response.status, contentType, body: '' }
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.byteLength > MAX_BUNDLE_BYTES) {
      throw new RpcError('RESPONSE_TOO_LARGE', 'The plugin bundle exceeds the remote transfer limit.')
    }
    this.logger?.debug('client plugin bundle served', {
      path,
      bytes: buffer.byteLength,
      durationMs: Math.round(performance.now() - startedAt),
    })
    return { status: 200, contentType, body: buffer.toString('base64') }
  }

  async fetchApi(input: unknown): Promise<PluginApiResponse> {
    const parsed = apiSchema.safeParse(input)
    if (!parsed.success) throw new RpcError('INVALID_MESSAGE', 'The plugin API request is invalid.')
    const { method, path, contentType, body } = parsed.data
    if ((!path.startsWith('/api/') && !path.startsWith('/plugin/')) || !API_PATH_PATTERN.test(path) || hasTraversal(path)) {
      throw new RpcError('INVALID_MESSAGE', 'Only plugin API paths are allowed.')
    }
    if (this.dispatchApi === undefined) {
      throw new RpcError('FEATURE_NOT_SUPPORTED', 'This Host cannot forward plugin API requests.')
    }
    const result = await this.dispatchApi({ method, path, ...(contentType === undefined ? {} : { contentType }), ...(body === undefined ? {} : { body }) }, AbortSignal.timeout(30_000))
    if (Buffer.byteLength(result.body, 'utf8') > MAX_API_RESPONSE_BYTES) {
      throw new RpcError('RESPONSE_TOO_LARGE', 'The plugin API response exceeds the remote transfer limit.')
    }
    return result
  }
}
