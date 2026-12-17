import { RemoteClientCore } from '@dsh-remote/client-core'
import type { RtcPeerConnectionFactory } from '@dsh-remote/webrtc'
import { AdaptiveTransport } from '@dsh-remote/webrtc'
import { probeRemoteHostFeatures } from './client-capabilities.js'
import type {
  ConnectedRemote,
  ConnectionProgressState,
  TransportAttempt,
} from './client-runtime-contract.js'
import {
  assertAuthorizedHost,
  ClientModeError,
  diagnosticReason,
  DIRECT_LAN_PROGRESS_DISPLAY_MS,
  DIRECT_WEBRTC_NEGOTIATE_TIMEOUT_MS,
  iceServersForAttempt,
  preferredTransportsForAttempt,
  shortId,
  transportPreferenceForMode,
  webrtcDiagnosticsLogFields,
  websocketUrl,
} from './client-runtime-contract.js'
import { ClientSecureTransport } from './client-secure-transport.js'
import { LanTransport } from './lan-transport.js'
import { lanHostEndpoint, resolveLanHost } from './lan-discovery.js'
import type { ResolvedConfig } from './config.js'
import type { HostIdentity, IdentityStore, TrustedPeer } from './identity-store.js'
import { fingerprint, identityFingerprint } from './identity-store.js'
import type { SafeLogger } from './logging.js'
import type { ServerHostDevice } from './server-api.js'
import { ClientServerApi } from './server-api.js'
import type { WeriftFactoryOptions } from './werift-rtc.js'

/** Collaborates with one ClientModeRuntime; never creates a second session or connection state. */
export interface ClientConnectionContext {
  connectionProgressRun: number
  connectionProgress: ConnectionProgressState | undefined
  readonly requireIdentity: () => HostIdentity
  readonly server: ClientServerApi
  readonly config: ResolvedConfig
  readonly rtcFactoryProvider: (options?: WeriftFactoryOptions) => Promise<RtcPeerConnectionFactory | undefined>
  readonly logger: SafeLogger
  readonly identities: IdentityStore
}

export class ClientConnection {
  constructor(private readonly context: ClientConnectionContext) {}

  async connect(targetDeviceId: string, signal?: AbortSignal, options: { background?: boolean } = {}): Promise<ConnectedRemote> {
    if (this.context.config.lan !== undefined) return this.connectLan(targetDeviceId, signal, options)
    signal?.throwIfAborted()
    const progressRunId = options.background ? -1 : this.context.connectionProgressRun + 1
    if (!options.background) {
      this.context.connectionProgressRun = progressRunId
      this.context.connectionProgress = { runId: progressRunId, targetDeviceId, phase: 'checking-host' }
    }
    const identity = this.context.requireIdentity()
    let client: RemoteClientCore | undefined
    let closed = false
    let closeError: Error | undefined
    // Keep cancellation attached through capability discovery as well as the
    // handshake: the candidate is not yet owned by context.connected there.
    const onAbort = () => { void client?.close().catch(() => undefined) }
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const serverDevice = (await this.context.server.listDevices(signal)).find(device => device.deviceId === targetDeviceId)
      signal?.throwIfAborted()
      if (serverDevice === undefined) {
        throw new ClientModeError('MEMBERSHIP_REQUIRED', 'The selected Host is not authorized for this account.')
      }
      this.updateConnectionProgress(progressRunId, 'authorizing-peer')
      const target = await this.authorizeHostPeer(serverDevice, signal)
      signal?.throwIfAborted()
      const presence = await this.context.server.presenceFor(targetDeviceId, signal)
      signal?.throwIfAborted()
      if (!presence.online) throw new ClientModeError('HOST_OFFLINE', 'The selected Host is offline.', true)
      const credentials = await this.context.server.authenticate(identity)
      signal?.throwIfAborted()
      const rtcFactory = this.context.config.forceRelay
        ? undefined
        : await this.context.rtcFactoryProvider({ routeTargets: [this.context.server.baseUrl] }).catch(() => undefined)
      if (!this.context.config.forceRelay && rtcFactory === undefined) {
        this.context.logger.warn('remote Harness WebRTC backend unavailable; using relay', {
          targetDeviceId: shortId(target.deviceId),
        })
      }
      let webRtcFallback = false
      const createTransport = (attempt: TransportAttempt): AdaptiveTransport => new AdaptiveTransport(
        websocketUrl(this.context.server.baseUrl),
        {
          role: 'client',
          deviceId: identity.deviceId,
          accessToken: credentials.accessToken,
          targetDeviceId,
          forceRelay: this.context.config.forceRelay || attempt === 'relay',
          preferredTransports: preferredTransportsForAttempt(attempt),
          negotiateTimeoutMs: attempt === 'direct' ? DIRECT_WEBRTC_NEGOTIATE_TIMEOUT_MS : undefined,
          ...(rtcFactory === undefined || attempt === 'relay' ? {} : { rtcFactory }),
          fetchIceServers: async connectionId => iceServersForAttempt(attempt, await this.context.server.turnCredentials(connectionId)),
          onWebRtcFallback: (error, diagnostics) => {
            webRtcFallback = true
            this.context.logger.warn(attempt === 'direct'
              ? 'remote Harness direct WebRTC failed; trying TURN'
              : 'remote Harness TURN WebRTC failed; using relay', {
              targetDeviceId: shortId(target.deviceId),
              attempt,
              reason: diagnosticReason(error),
            })
            if (diagnostics !== undefined) {
              this.context.logger.debug('remote Harness WebRTC fallback diagnostics', {
                targetDeviceId: shortId(target.deviceId),
                attempt,
                ...webrtcDiagnosticsLogFields(diagnostics),
              })
            }
          },
        },
      )
      const attempts: TransportAttempt[] = this.context.config.forceRelay || rtcFactory === undefined
        ? ['relay']
        : ['direct', 'turn', 'relay']
      let transport: AdaptiveTransport | undefined
      for (const attempt of attempts) {
        webRtcFallback = false
        const stopProgressTimer = options.background ? () => undefined : this.beginAttemptProgress(progressRunId, attempt)
        try {
          transport = createTransport(attempt)
          client = new RemoteClientCore(new ClientSecureTransport(transport, identity, target), 60_000)
          closed = false
          closeError = undefined
          client.onClose(error => { closed = true; closeError = error })
          const attemptClient = client
          signal?.throwIfAborted()
          await attemptClient.connect()
          signal?.throwIfAborted()
        } finally {
          stopProgressTimer()
        }
        if (attempt === 'relay' || !webRtcFallback) break
        await client.close()
        client = undefined
        transport = undefined
        if (attempt === 'turn') {
          this.context.logger.info('remote Harness relay fallback re-established', {
            targetDeviceId: shortId(target.deviceId),
          })
        }
      }
      if (client === undefined || transport === undefined) {
        throw new ClientModeError('CONNECTION_FAILED', 'Unable to establish a remote transport.', true)
      }
      const connectedClient = client
      const connectedTransport = transport
      const connectedPreference = transportPreferenceForMode(connectedClient.getStats().mode)
      this.updateConnectionProgress(
        progressRunId,
        'connected',
        connectedPreference === undefined ? undefined : [connectedPreference],
      )
      const connectionDetails = await connectedTransport.connectionDetails().catch(() => undefined)
      this.context.logger.info('remote Harness transport ready', {
        targetDeviceId: shortId(target.deviceId),
        transport: connectedClient.getStats().mode,
        ...(connectionDetails === undefined ? {} : {
          preferredTransports: connectionDetails.preferredTransports,
          negotiatedCapabilities: connectionDetails.negotiatedCapabilities,
          webRtcEnabled: connectionDetails.webRtcEnabled,
        }),
      })
      if (connectionDetails?.webRtc?.diagnostics !== undefined) {
        this.context.logger.debug('remote Harness transport diagnostics', {
          targetDeviceId: shortId(target.deviceId),
          ...webrtcDiagnosticsLogFields(connectionDetails.webRtc.diagnostics),
        })
      }
      const features = await probeRemoteHostFeatures(connectedClient, serverDevice.clientVersion)
      signal?.throwIfAborted()
      if (closed) throw closeError ?? new ClientModeError('TRANSPORT_CLOSED', 'The Remote connection closed during discovery.', true)
      return {
        client: connectedClient,
        target,
        transport: connectedTransport,
        features,
        progressRunId,
        ...(serverDevice.clientVersion === undefined ? {} : { clientVersion: serverDevice.clientVersion }),
        ...(serverDevice.harnessVersion === undefined ? {} : { harnessVersion: serverDevice.harnessVersion }),
      }
    } catch (error) {
      this.clearConnectionProgress(progressRunId)
      const failure = closed && closeError !== undefined ? closeError : error
      await client?.close().catch(() => undefined)
      throw failure
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
  }

  private async connectLan(targetDeviceId: string, signal?: AbortSignal, options: { background?: boolean } = {}): Promise<ConnectedRemote> {
    signal?.throwIfAborted()
    const progressRunId = options.background ? -1 : ++this.context.connectionProgressRun
    if (!options.background) this.context.connectionProgress = { runId: progressRunId, targetDeviceId, phase: 'checking-host' }
    const identity = this.context.requireIdentity()
    let client: RemoteClientCore | undefined
    const onAbort = () => { void client?.close().catch(() => undefined) }
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const config = this.context.config.lan
      const { host, facts } = await resolveLanHost(config, targetDeviceId, signal)
      // A URL imported from a trusted channel can anchor the Host key. Verify
      // discovery against it before the client reveals the shared-token proof.
      if (host.identityFingerprint !== undefined
        && identityFingerprint(facts.identityPublicKey) !== host.identityFingerprint) {
        throw new ClientModeError('PEER_IDENTITY_MISMATCH', 'The LAN Host identity does not match the connection URL fingerprint.')
      }
      this.updateConnectionProgress(progressRunId, 'authorizing-peer')
      // Discovery is unauthenticated Host metadata, not Server membership or
      // proof of identity. Pin the real Host key separately from the configured
      // navigation/selection key, and only after the encrypted connection.
      const existing = this.context.identities.trustedPeer(facts.deviceId)
      if (existing !== undefined && existing.publicKey !== facts.identityPublicKey) {
        throw new ClientModeError('PEER_IDENTITY_MISMATCH', 'The configured LAN Host identity key changed unexpectedly.')
      }
      const peer: TrustedPeer = existing ?? {
        deviceId: facts.deviceId, name: facts.name, platform: facts.platform, publicKey: facts.identityPublicKey,
        fingerprint: fingerprint(facts.identityPublicKey), trustedAt: Date.now(),
      }
      signal?.throwIfAborted()
      const transport = new LanTransport({
        ...lanHostEndpoint(config, host), localDeviceId: identity.deviceId, targetDeviceId: facts.deviceId,
        identityPublicKey: identity.publicKey, connectTimeoutMs: config.connectTimeoutMs,
        handshakeTimeoutMs: config.handshakeTimeoutMs, heartbeatIntervalMs: config.heartbeatIntervalMs,
      })
      this.updateConnectionProgress(progressRunId, 'probing', ['lan'])
      client = new RemoteClientCore(new ClientSecureTransport(transport, identity, peer), 60_000)
      let closed = false
      let closeError: Error | undefined
      client.onClose(error => { closed = true; closeError = error })
      signal?.throwIfAborted()
      await client.connect()
      signal?.throwIfAborted()
      const features = await probeRemoteHostFeatures(client, facts.clientVersion)
      signal?.throwIfAborted()
      if (closed) throw closeError ?? new ClientModeError('TRANSPORT_CLOSED', 'The LAN connection closed during discovery.', true)
      // Commit a new local pin only after the Host proved possession of its
      // private key and encrypted capability discovery succeeded.
      const pinned = this.context.identities.trustedPeer(facts.deviceId)
      if (pinned !== undefined && pinned.publicKey !== peer.publicKey) {
        throw new ClientModeError('PEER_IDENTITY_MISMATCH', 'The LAN Host identity pin changed during connection.')
      }
      if (pinned === undefined) await this.context.identities.trustPeer({
        deviceId: peer.deviceId, name: facts.name, platform: facts.platform, publicKey: peer.publicKey,
      })
      signal?.throwIfAborted()
      if (closed) throw closeError ?? new ClientModeError('TRANSPORT_CLOSED', 'The LAN connection closed during authorization.', true)
      this.updateConnectionProgress(progressRunId, 'connected', ['lan'])
      return {
        client, target: { ...peer, deviceId: host.id, name: host.name }, hostDeviceId: facts.deviceId,
        transport, features, progressRunId,
        ...(facts.clientVersion === undefined ? {} : { clientVersion: facts.clientVersion }),
        ...(facts.harnessVersion === undefined ? {} : { harnessVersion: facts.harnessVersion }),
      }
    } catch (error) {
      this.clearConnectionProgress(progressRunId)
      await client?.close().catch(() => undefined)
      throw error
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
  }

  beginAttemptProgress(runId: number, attempt: TransportAttempt): () => void {
    if (attempt !== 'direct') {
      this.updateConnectionProgress(runId, 'probing', [attempt])
      return () => undefined
    }
    this.updateConnectionProgress(runId, 'probing', ['lan'])
    // LAN and P2P candidates are gathered inside one ICE attempt. The
    // linear Remote UI still needs a single active route, so advance the
    // visible cue if direct negotiation takes longer than a local probe.
    const timer = setTimeout(() => {
      if (this.context.connectionProgress?.runId === runId && this.context.connectionProgress.phase === 'probing') {
        this.updateConnectionProgress(runId, 'probing', ['p2p'])
      }
    }, DIRECT_LAN_PROGRESS_DISPLAY_MS)
    return () => clearTimeout(timer)
  }

  updateConnectionProgress(
    runId: number,
    phase: ConnectionProgressState['phase'],
    activeTransports?: ConnectionProgressState['activeTransports'],
  ): void {
    if (this.context.connectionProgress?.runId !== runId) return
    this.context.connectionProgress = {
      runId,
      targetDeviceId: this.context.connectionProgress.targetDeviceId,
      phase,
      ...(activeTransports === undefined ? {} : { activeTransports }),
    }
  }

  clearConnectionProgress(runId: number): void {
    if (this.context.connectionProgress?.runId === runId) this.context.connectionProgress = undefined
  }

  async authorizeHostPeer(serverDevice: ServerHostDevice, signal?: AbortSignal): Promise<TrustedPeer> {
    const descriptor = await this.context.server.deviceFor(serverDevice.deviceId, signal)
    signal?.throwIfAborted()
    assertAuthorizedHost(serverDevice, descriptor)
    const existing = this.context.identities.trustedPeer(descriptor.deviceId)
    if (existing !== undefined && existing.publicKey !== descriptor.identityKey) {
      throw new ClientModeError('PEER_IDENTITY_MISMATCH', 'The authorized Host identity key changed unexpectedly.')
    }
    if (existing !== undefined
      && existing.membershipId === descriptor.membershipId
      && existing.name === descriptor.name
      && existing.platform === descriptor.platform) {
      return existing
    }
    return this.context.identities.trustPeer({
      deviceId: descriptor.deviceId,
      name: descriptor.name,
      platform: descriptor.platform,
      publicKey: descriptor.identityKey,
      membershipId: descriptor.membershipId,
    })
  }
}
