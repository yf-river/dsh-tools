import type { LocalizedMessage, Translate } from '../client-locale.js'
import { lanStyles } from './styles.js'
import { DEFAULT_LAN_PORT, formatLanConnectionUrl, parseLanConnectionUrl } from '../lan-url.js'
import type { StatusFeed } from '../status-stream.js'
import { messageOf } from './presentation.js'
import type { ClientReact, CuaStatus, PluginSettingsView, RemoteStatus } from './types.js'
import type { UiPrimitives } from './ui.js'

const VISIBILITY_ICON = {
  show: [
    'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z',
    'M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z',
  ],
  hide: [
    'M10.6 5.7A10.9 10.9 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17.6 17.6 0 0 1-3.5 4.2M6.3 7.6A17 17 0 0 0 2 12s3.6 6.5 10 6.5c1.5 0 2.9-.4 4.1-1',
    'm3 3 18 18',
    'M9.8 9.8a3 3 0 0 0 4.4 4.4',
  ],
} as const

const EDIT_ICON = 'm16 3 5 5L9 20l-6 1 1-6L16 3Z M14 5l5 5'
const DELETE_ICON = 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7'

export function createRemotePluginOptions(React: ClientReact, ui: UiPrimitives) {
  const { Button, Input, Switch, Menu } = ui
  const make = (type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]): unknown =>
    React.createElement(type, props ?? null, ...children)

  function SettingRow(props: { title: string; hint: string; control: unknown }): unknown {
    return make('div', { className: 'dshDesktopRemoteSettingRow' },
      make('div', { className: 'dshDesktopRemoteSettingText' },
        make('strong', null, props.title), make('p', null, props.hint)),
      props.control)
  }

  function RemotePluginOptions(props: {
    control: <T>(endpoint: string, payload?: unknown) => Promise<T>
    statusFeed: StatusFeed<RemoteStatus>
    onSignIn: () => void
    t: Translate
    view?: 'summary' | 'page'
  }): unknown {
    const { t } = props
    const [localDeviceName, setLocalDeviceName] = React.useState<string | undefined>(undefined)
    const [loaded, setLoaded] = React.useState(false)
    const [writable, setWritable] = React.useState(false)
    const [terminalEnabled, setTerminalEnabled] = React.useState(false)
    const [remoteToolsEnabled, setRemoteToolsEnabled] = React.useState(true)
    const [keepAwakeEnabled, setKeepAwakeEnabled] = React.useState(true)
    const [remotePluginsEnabled, setRemotePluginsEnabled] = React.useState(true)
    const [acpBackends, setAcpBackends] = React.useState<Array<{ id: string; enabled: boolean }>>([])
    const [acpAvailability, setAcpAvailability] = React.useState<Record<string, boolean>>({})
    const [acpChecking, setAcpChecking] = React.useState<Record<string, boolean>>({})
    const [acpCheckResults, setAcpCheckResults] = React.useState<Record<string, boolean | undefined>>({})
    const [settingsView, setSettingsView] = React.useState<PluginSettingsView | undefined>(undefined)
    const [busy, setBusy] = React.useState(false)
    const [notice, setNotice] = React.useState<LocalizedMessage | undefined>(undefined)
    const [error, setError] = React.useState<string | undefined>(undefined)
    const alive = React.useRef(false)
    const pending = React.useRef(false)
    const applyView = (view: PluginSettingsView): void => {
      setTerminalEnabled(view.config.terminal?.enabled ?? true)
      setRemoteToolsEnabled(view.config.remoteTools?.enabled ?? true)
      setKeepAwakeEnabled(view.config.keepAwake ?? true)
      setRemotePluginsEnabled(view.config.remotePlugins ?? true)
      setSettingsView(view)
      setAcpBackends((view.config.acp?.backends ?? []).map(item => ({ id: item.id, enabled: item.enabled !== false })))
      setAcpAvailability(view.acpAvailability ?? {})
      setWritable(view.writable)
      setLocalDeviceName(view.deviceName)
      setLoaded(true)
    }
    React.useEffect(() => {
      alive.current = true
      let active = true
      if (props.view !== 'summary') void props.control<PluginSettingsView>('settings.get')
        .then(view => { if (active) applyView(view) })
        .catch(reason => { if (active) setError(messageOf(reason)) })
      return () => { active = false; alive.current = false }
    }, [])
    const savePermission = async (kind: 'terminal' | 'tools' | 'awake' | 'plugins', enabled: boolean): Promise<void> => {
      if (pending.current) return
      pending.current = true
      setBusy(true); setError(undefined); setNotice(undefined)
      try {
        // Keep the existing control plane and older Hosts' terminal field requirement.
        const view = await props.control<PluginSettingsView>('settings.development.set', kind === 'terminal'
          ? { terminalEnabled: enabled } : kind === 'awake' ? { keepAwakeEnabled: enabled }
            : kind === 'plugins' ? { remotePluginsEnabled: enabled } : { remoteToolsEnabled: enabled, terminalEnabled })
        if (!alive.current) return
        applyView(view)
        setNotice({ key: kind === 'terminal' ? 'terminalSaved' : kind === 'awake' ? 'keepAwakeSaved' : kind === 'plugins' ? 'remotePluginsSaved' : 'remoteToolsSaved' })
      } catch (reason) { if (alive.current) setError(messageOf(reason)) }
      finally { pending.current = false; if (alive.current) setBusy(false) }
    }

    const checkAcp = async (backend: string): Promise<void> => {
      if (acpChecking[backend]) return
      setAcpChecking(current => ({ ...current, [backend]: true }))
      setAcpCheckResults(current => ({ ...current, [backend]: undefined }))
      setError(undefined)
      try {
        const view = await props.control<PluginSettingsView>('settings.get')
        applyView(view)
        const available = view.acpAvailability?.[backend] === true
        if (!available && view.writable && view.config.acp?.backends?.some(item => item.id === backend && item.enabled !== false)) {
          applyView(await props.control<PluginSettingsView>('settings.acp.set', { backend, enabled: false }))
        }
        setAcpCheckResults(current => ({ ...current, [backend]: available }))
        setNotice({ key: available ? 'acpAvailable' : 'acpUnavailable' })
        window.setTimeout(() => setAcpCheckResults(current => ({ ...current, [backend]: undefined })), 5_000)
      } catch (reason) {
        setError(messageOf(reason))
      } finally {
        setAcpChecking(current => ({ ...current, [backend]: false }))
      }
    }

    const removeAcp = async (backend: string): Promise<void> => {
      setBusy(true)
      setError(undefined)
      try {
        const view = await props.control<PluginSettingsView>('settings.acp.remove', { id: backend })
        applyView(view)
      } catch (reason) {
        setError(messageOf(reason))
      } finally {
        setBusy(false)
      }
    }

    const acpSetting = make('details', { className: 'dshDesktopRemoteAcpSetting' },
      make('summary', null,
        make('div', { className: 'dshDesktopRemoteAcpSummaryText' },
          make('strong', null, t('agentBackends')),
          make('p', null, t('acpHint')))),
      make('div', { className: 'dshDesktopRemoteAcpList' }, acpBackends.map(item => make('div', { key: item.id, className: 'dshDesktopRemoteAcpRow' },
        make('strong', null, item.id === 'codex' ? 'CodeX' : item.id === 'cursor' ? 'Cursor' : item.id === 'antigravity' ? 'AGY' : item.id === 'claude' ? 'Claude' : item.id === 'pi' ? 'Pi' : item.id === 'opencode' ? 'OpenCode' : item.id),
        make('div', { className: 'dshDesktopRemoteAcpActions' },
          make(Button, {
            size: 'sm', variant: 'ghost', className: 'dshDesktopRemoteAcpCheckLink', 'aria-label': `${t('checkAcp')} · ${item.id}`, disabled: busy || acpChecking[item.id] === true,
            onClick: () => void checkAcp(item.id),
          }, acpChecking[item.id] ? t('checkingAcp') : acpCheckResults[item.id] === undefined ? t('checkAcp') : t(acpCheckResults[item.id] ? 'acpCheckPassed' : 'acpCheckFailed')),
          ['codex', 'cursor', 'antigravity', 'pi', 'claude', 'opencode'].includes(item.id) ? null : make(Button, {
            size: 'sm', variant: 'ghost', 'aria-label': `${t('removeAcp')} · ${item.id}`, disabled: busy || !writable,
            onClick: () => void removeAcp(item.id),
          }, t('removeAcp'))),
        make(Switch, {
          checked: settingsView?.config.acp?.enabled === true && item.enabled && acpAvailability[item.id] === true,
          label: item.id, disabled: busy || !writable || acpChecking[item.id] === true || acpAvailability[item.id] !== true,
          onChange: (next: boolean) => void props.control<PluginSettingsView>('settings.acp.set', { backend: item.id, enabled: next }).then(view => { applyView(view); setAcpBackends((view.config.acp?.backends ?? []).map(v => ({ id: v.id, enabled: v.enabled !== false }))) }).catch(reason => setError(messageOf(reason))),
        })))))

    if (props.view === 'summary') return make('span', null, t('pluginDescription'))
    const feedback = error === undefined && notice === undefined ? null : make('p', { className: error === undefined ? 'dshDesktopRemoteNotice' : 'dshDesktopRemoteError', role: error === undefined ? 'status' : 'alert' }, error ?? t(notice!.key, notice!.params))
    const permissionRows = ([
      ['awake', keepAwakeEnabled, 'keepAwake', 'keepAwakeHint'],
      ['terminal', terminalEnabled, 'terminalRemote', 'terminalRemoteHint'],
      ['tools', remoteToolsEnabled, 'remoteTools', 'remoteToolsHint'],
      ['plugins', remotePluginsEnabled, 'remotePlugins', 'remotePluginsHint'],
    ] as const).map(([kind, checked, titleKey, hintKey]) => make(SettingRow, {
      key: kind, title: t(titleKey), hint: t(hintKey),
      control: make(Switch, {
        checked, label: t(titleKey), disabled: busy || !loaded || !writable,
        onChange: (next: boolean) => void savePermission(kind, next),
      }),
    }))
    const permissions = make('section', { className: 'dshDesktopRemoteConnectionCard dshDesktopRemoteLocalPermissions' },
      make('header', null,
        make('h3', null, t('lanLocalPermissions')),
        make('p', null, t('lanLocalPermissionsHint'))),
      make('div', null, ...permissionRows, loaded ? acpSetting : null),
      feedback)
    return make('div', { className: 'dshDesktopRemotePluginCard dshDesktopRemotePluginModern isOpen' },
      make('div', { className: 'dshDesktopRemotePluginCardHeader' }, make('strong', null, t('pluginTitle'))),
      make('div', { className: 'dshDesktopRemotePluginCardBody dshDesktopRemoteLanSettings' },
        make(LanSettingsPanel, { control: props.control, t, localDeviceName }),
        permissions,
        make(CuaSettingsPanel, { statusFeed: props.statusFeed, control: props.control, t }),
        make(PairingPanel, { control: props.control, t })))
  }

  function PairingPanel(props: { control: <T>(endpoint: string, payload?: unknown) => Promise<T>; t: Translate }): unknown {
    const { t } = props
    const [code, setCode] = React.useState<string | undefined>(undefined)
    const [joinCode, setJoinCode] = React.useState('')
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState<string | undefined>(undefined)
    const [notice, setNotice] = React.useState<string | undefined>(undefined)
    const generate = async (): Promise<void> => {
      if (busy) return
      setBusy(true); setError(undefined); setNotice(undefined)
      try {
        const result = await props.control<{ code: string }>('pairing.code')
        setCode(result.code)
      } catch (reason) { setError(messageOf(reason)) }
      finally { setBusy(false) }
    }
    const copy = (): void => {
      if (code === undefined || !navigator.clipboard?.writeText) { setError(t('pairingCopyFailed')); return }
      void navigator.clipboard.writeText(code).then(() => setNotice(t('pairingCopied')), () => setError(t('pairingCopyFailed')))
    }
    const join = async (): Promise<void> => {
      if (busy || joinCode.trim() === '') return
      setBusy(true); setError(undefined); setNotice(undefined)
      try {
        await props.control('pairing.join', { code: joinCode.trim() })
        setJoinCode('')
        setNotice(t('pairingJoined'))
      } catch (reason) { setError(messageOf(reason)) }
      finally { setBusy(false) }
    }
    return make('section', { className: 'dshDesktopRemoteConnectionCard dshDesktopRemotePairing' },
      make('header', null,
        make('h3', null, t('pairingTitle')),
        make('p', null, t('pairingHint'))),
      make('div', { className: 'dshDesktopRemotePairingGrid' },
        make('div', { className: 'dshDesktopRemotePairingSide' },
          make('h4', null, t('pairingHostTitle')),
          make(Button, { variant: 'primary', disabled: busy, onClick: () => void generate() }, t('pairingGenerate')),
          code === undefined ? null : make('div', { className: 'dshDesktopRemotePairingField' },
            make(Input, { readOnly: true, value: code, autoComplete: 'off', spellCheck: false, 'aria-label': t('pairingCode'), className: 'dshDesktopRemoteInput dshDesktopRemoteMono', onFocus: (event: Event) => (event.target as HTMLInputElement).select() }),
            make(Button, { variant: 'outline', disabled: busy, onClick: copy }, t('pairingCopy')))),
        make('div', { className: 'dshDesktopRemotePairingSide' },
          make('h4', null, t('pairingClientTitle')),
          make('div', { className: 'dshDesktopRemotePairingField' },
            make(Input, { value: joinCode, autoComplete: 'off', spellCheck: false, placeholder: 'dsmr1.…', 'aria-label': t('pairingCode'), className: 'dshDesktopRemoteInput dshDesktopRemoteMono', onChange: (event: Event) => setJoinCode((event.target as HTMLInputElement).value) }),
            make(Button, { variant: 'primary', disabled: busy || joinCode.trim() === '', onClick: () => void join() }, t('pairingJoin'))))),
      error === undefined && notice === undefined ? null : make('p', { className: error === undefined ? 'dshDesktopRemoteNotice' : 'dshDesktopRemoteError', role: error === undefined ? 'status' : 'alert' }, error ?? notice))
  }

  function CuaSettingsPanel(props: { statusFeed: StatusFeed<RemoteStatus>; control: <T>(endpoint: string, payload?: unknown) => Promise<T>; t: Translate }): unknown {
    const { t } = props
    const status = React.useSyncExternalStore(props.statusFeed.subscribe, props.statusFeed.getSnapshot, props.statusFeed.getSnapshot)
    const cua: CuaStatus | undefined = status?.cua
    const stateText = (running: boolean): string => t(running ? 'cuaRunning' : 'cuaStopped')
    const logs = make('details', { className: 'dshDesktopRemoteCuaLogs' },
      make('summary', null, t('cuaLogs')),
      ...(['gateway', 'tunnel'] as const).map(kind => cua?.client?.logs?.[kind]?.length
        ? make('div', { key: kind }, make('strong', null, t(kind === 'gateway' ? 'cuaGateway' : 'cuaTunnel')),
          make('pre', null, cua.client!.logs![kind]!.join('\n')))
        : null))
    const rows = (items: Array<[string, string]>): unknown => make('dl', { className: 'dshDesktopRemoteCuaRows' },
      ...items.flatMap(([label, value]) => [make('dt', { key: `${label}-k` }, label), make('dd', { key: `${label}-v` }, value)]))
    return make('section', { className: 'dshDesktopRemoteConnectionCard dshDesktopRemoteCua' },
      make('header', null,
        make('h3', null, t('cuaTitle')),
        make('p', null, t('cuaHint'))),
      cua === undefined || !cua.enabled ? make('p', { className: 'dshDesktopRemoteNotice' }, t('cuaNotEnabled')) : make('div', { className: 'dshDesktopRemoteCuaGrid' },
        cua.host === undefined ? null : make('div', { className: 'dshDesktopRemoteCuaGroup' },
          make('h4', null, t('cuaHostTitle')),
          rows([
            [t('cuaServer'), cua.host.serverName],
            [t('cuaEndpoint'), cua.host.endpoint],
            [t('cuaState'), cua.host.registered ? (cua.host.state ?? t('cuaUnregistered')) : t('cuaUnregistered')],
            ...(cua.host.toolCount === undefined ? [] : [[t('cuaTools'), String(cua.host.toolCount)] as [string, string]]),
            ...(cua.host.error === undefined ? [] : [['Error', cua.host.error] as [string, string]]),
            ...(cua.host.lastError === undefined ? [] : [['Last error', cua.host.lastError] as [string, string]]),
          ])),
        cua.client === undefined ? null : make('div', { className: 'dshDesktopRemoteCuaGroup' },
          make('h4', null, t('cuaClientTitle')),
          rows([
            [t('cuaState'), cua.client.phase === 'waiting-config' ? t('cuaWaitingConfig') : cua.client.phase],
            [t('cuaEndpoint'), cua.client.endpoint],
            ...(cua.client.tunnelTarget === undefined ? [] : [[t('cuaTunnelTarget'), cua.client.tunnelTarget] as [string, string]]),
            [t('cuaGateway'), `${stateText(cua.client.gateway.running)} · ${t(cua.client.gateway.healthy ? 'cuaHealthy' : 'cuaUnhealthy')}`],
            [t('cuaTunnel'), stateText(cua.client.tunnel.running)],
            ...(cua.client.error === undefined ? [] : [['Error', cua.client.error] as [string, string]]),
            ...(cua.client.gateway.lastError === undefined ? [] : [['Gateway error', cua.client.gateway.lastError] as [string, string]]),
            ...(cua.client.tunnel.lastError === undefined ? [] : [['Tunnel error', cua.client.tunnel.lastError] as [string, string]]),
          ])),
        cua.client === undefined ? null : logs))
  }
  const LanSettingsPanel = createLanSettingsPanel(React, ui)
  return RemotePluginOptions
}

interface LanHost { id: string; name: string; host: string; port: number; accessToken?: string; identityFingerprint?: string }
interface LanSettingsView {
  interfaces?: Array<{ name: string; address: string; family: string; internal: boolean }>
  config: { enabled: boolean; bindAddress: string; port: number; accessToken: string; hosts: LanHost[] }
  identityFingerprint?: string
  writable: boolean
  error?: string
  listener?: { configured: boolean; listening: boolean; address?: string; port?: number }
}
interface ListenerDraft { bindAddress: string; port: string; accessToken: string }
const listenerDraft = (config: LanSettingsView['config']): ListenerDraft => ({
  bindAddress: config.bindAddress, port: String(config.port), accessToken: config.accessToken,
})
type Feedback = { error?: string; notice?: LocalizedMessage }

export function createLanSettingsPanel(React: ClientReact, ui: UiPrimitives) {
  const { Button, Input, Switch, SegmentedControl, Menu } = ui
  const icon = (path: string): unknown => React.createElement('svg', {
    viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  }, React.createElement('path', { d: path }))
  return function LanSettingsPanel(props: {
    control: <T>(endpoint: string, payload?: unknown) => Promise<T>
    t: Translate
    onChanged?: () => Promise<void>
    onConnect?: (id: string) => Promise<void>
    section?: 'remote' | 'local' | 'all'
    localFooter?: unknown
    localDeviceName?: string
    refreshKey?: number
    externalBusy?: boolean
    onBusyChange?: (busy: boolean) => void
  }): unknown {
    const { t } = props
    const make = (type: unknown, p?: Record<string, unknown> | null, ...children: unknown[]): unknown =>
      React.createElement(type, p ?? null, ...children)
    const [view, setView] = React.useState<LanSettingsView | undefined>(undefined)
    const [draft, setDraft] = React.useState<ListenerDraft | undefined>(undefined)
    const draftDirty = React.useRef(false)
    const [internalBusy, setBusy] = React.useState(false)
    const busy = internalBusy || props.externalBusy === true
    const [loadError, setLoadError] = React.useState(false)
    const [remoteFeedback, setRemoteFeedback] = React.useState<Feedback>({})
    const [localFeedback, setLocalFeedback] = React.useState<Feedback>({})
    const [editing, setEditing] = React.useState<LanHost | undefined>(undefined)
    const [connectionMode, setConnectionMode] = React.useState<'url' | 'manual'>('url')
    const [bindMenuOpen, setBindMenuOpen] = React.useState(false)
    const tabsId = React.useRef(`remote-connect-${crypto.randomUUID()}`).current
    const [deleting, setDeleting] = React.useState<string | undefined>(undefined)
    const [host, setHost] = React.useState('')
    const [port, setPort] = React.useState(String(DEFAULT_LAN_PORT))
    const [token, setToken] = React.useState('')
    const [fingerprint, setFingerprint] = React.useState('')
    const [connectionUrlVisible, setConnectionUrlVisible] = React.useState(false)
    const [hostTokenVisible, setHostTokenVisible] = React.useState(false)
    const [listenerTokenVisible, setListenerTokenVisible] = React.useState(false)
    const [connectionUrl, setConnectionUrl] = React.useState('')
    const alive = React.useRef(false)
    const pending = React.useRef(false)
    const queuedLoad = React.useRef(false)
    const [loadRetry, setLoadRetry] = React.useState(0)
    const loadVersion = React.useRef(0)
    const load = async (): Promise<void> => {
      if (pending.current) { queuedLoad.current = true; return }
      if (!begin()) return
      queuedLoad.current = false
      setLoadError(false)
      const version = ++loadVersion.current
      try {
        let saved = await props.control<LanSettingsView>('lan.settings.get')
        if (!alive.current || version !== loadVersion.current) return
        if (!saved.config.accessToken && saved.writable) {
          saved = await props.control<LanSettingsView>('lan.settings.set', { accessToken: '' })
          if (!saved.config.accessToken || saved.error || saved.listener?.listening !== saved.config.enabled) throw new Error(t('lanApplyFailed'))
        }
        if (!alive.current || version !== loadVersion.current) return
        setView(saved); if (!draftDirty.current) setDraft(listenerDraft(saved.config)); setLoadError(false)
      } catch (reason) {
        if (alive.current && version === loadVersion.current) { setLoadError(true); setLocalFeedback({ error: messageOf(reason) }) }
      } finally { finish() }
    }
    React.useEffect(() => {
      alive.current = true
      return () => { alive.current = false; loadVersion.current++ }
    }, [])
    React.useEffect(() => {
      if (props.externalBusy) return
      setLocalFeedback({})
      void load()
    }, [props.refreshKey, props.externalBusy, loadRetry])
    const validPort = (value: string): boolean => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535
    const feedback = (area: 'remote' | 'local', value: Feedback): void => {
      if (alive.current) (area === 'remote' ? setRemoteFeedback : setLocalFeedback)(value)
    }
    const begin = (): boolean => {
      if (pending.current || props.externalBusy) return false
      loadVersion.current++
      pending.current = true; setBusy(true); props.onBusyChange?.(true); return true
    }
    const finish = (): void => {
      pending.current = false
      if (alive.current) {
        setBusy(false)
        if (queuedLoad.current) { queuedLoad.current = false; setLoadRetry(value => value + 1) }
      }
      props.onBusyChange?.(false)
    }
    const save = async (patch: Partial<LanSettingsView['config']>, area: 'remote' | 'local', preserveDraft = false): Promise<boolean> => {
      feedback(area, {})
      try {
        await props.control('lan.settings.set', patch)
        const saved = await props.control<LanSettingsView>('lan.settings.get')
        if (!alive.current) return false
        setView(saved)
        if (area === 'local') {
          if (saved.error || saved.config.enabled !== patch.enabled || saved.config.port !== patch.port
            || saved.config.bindAddress !== patch.bindAddress || !saved.config.accessToken
            || (patch.accessToken !== '' && saved.config.accessToken !== patch.accessToken)
            || saved.listener?.listening !== patch.enabled
            || (patch.enabled && (saved.listener.address !== patch.bindAddress || saved.listener.port !== patch.port))) throw new Error(t('lanApplyFailed'))
          if (!preserveDraft) { draftDirty.current = false; setDraft(listenerDraft(saved.config)) }
        }
        feedback(area, { notice: { key: area === 'local' ? 'lanLocalSaved' : 'lanRemoteSaved' } })
        await props.onChanged?.()
        return alive.current
      } catch (reason) {
        try {
          const actual = await props.control<LanSettingsView>('lan.settings.get')
          if (alive.current) setView(actual)
        } catch { if (alive.current) setView(previous => previous ? { ...previous, listener: undefined } : previous) }
        feedback(area, { error: messageOf(reason) }); return false
      }
    }
    const saveListener = async (next: ListenerDraft, enabled: boolean): Promise<void> => {
      if (!view || !view.writable) return
      const stopping = enabled === false
      if (!stopping) {
        if (!validPort(next.port)) { feedback('local', { error: t('lanInvalidPort') }); return }
        if (next.accessToken !== '' && next.accessToken.trim().length < 16) { feedback('local', { error: t('lanTokenTooShort') }); return }
      }
      if (!begin()) return
      try {
        await save(stopping ? {
          enabled: false, bindAddress: view.config.bindAddress, port: view.config.port, accessToken: view.config.accessToken,
        } : {
          enabled: true, bindAddress: next.bindAddress,
          port: Number(next.port), accessToken: next.accessToken,
        }, 'local', stopping)
      } finally { finish() }
    }
    const connect = async (id: string): Promise<void> => {
      if (!props.onConnect || !alive.current) return
      feedback('remote', {})
      try { await props.onConnect(id) }
      catch (reason) { feedback('remote', { error: messageOf(reason) }) }
    }
    const editHost = (entry?: LanHost): void => {
      setEditing(entry); setHost(entry?.host ?? '')
      setPort(entry === undefined ? String(DEFAULT_LAN_PORT) : String(entry.port))
      setToken(entry?.accessToken ?? ''); setFingerprint(entry?.identityFingerprint ?? '')
      setRemoteFeedback({}); if (entry) setConnectionMode('manual')
    }
    const submitHost = async (shouldConnect = false): Promise<void> => {
      if (!view || !begin()) return
      try {
        const address = host.trim()
        if (!address || /[\s/?#@]/.test(address) || address.includes('://')) { feedback('remote', { error: t('lanInvalidAddress') }); return }
        if (!validPort(port)) { feedback('remote', { error: t('lanInvalidPort') }); return }
        if (token !== '' && token.trim().length < 16) { feedback('remote', { error: t('lanTokenTooShort') }); return }
        const anchor = fingerprint.trim().toLowerCase()
        if (anchor !== '' && !/^[0-9a-f]{64}$/.test(anchor)) { feedback('remote', { error: t('lanInvalidFingerprint') }); return }
        const entry: LanHost = {
          id: editing?.id ?? crypto.randomUUID(), name: `${address}:${Number(port)}`, host: address, port: Number(port),
          ...(token === '' ? {} : { accessToken: token }),
          ...(anchor === '' ? {} : { identityFingerprint: anchor }),
        }
        if (await save({ hosts: editing === undefined ? [...view.config.hosts, entry] : view.config.hosts.map(item => item.id === entry.id ? entry : item) }, 'remote')) {
          editHost()
          if (shouldConnect) await connect(entry.id)
          else feedback('remote', { notice: { key: 'lanRemoteSaved' } })
        }
      } finally { finish() }
    }
    const importUrl = async (): Promise<void> => {
      if (!view || !begin()) return
      try {
        let endpoint
        try { endpoint = parseLanConnectionUrl(connectionUrl) }
        catch { feedback('remote', { error: t('lanInvalidUrl') }); return }
        const existing = view.config.hosts.find(item => item.host === endpoint.host && item.port === endpoint.port)
        const entry: LanHost = {
          ...endpoint,
          ...(endpoint.identityFingerprint === undefined && existing?.identityFingerprint !== undefined
            ? { identityFingerprint: existing.identityFingerprint } : {}),
          id: existing?.id ?? crypto.randomUUID(), name: `${endpoint.host}:${endpoint.port}`,
        }
        if (await save({ hosts: existing ? view.config.hosts.map(item => item.id === existing.id ? entry : item) : [...view.config.hosts, entry] }, 'remote')) {
          setConnectionUrl(''); if (props.onConnect) await connect(entry.id)
        }
      } finally { finish() }
    }
    const field = (label: string, value: string, change: (value: string) => void, type = 'text', disabled = false, mono = false): unknown => make('label', { className: 'dshDesktopRemoteField' },
      make('span', { className: 'dshDesktopRemoteFieldLabel' }, label),
      make(Input, {
        className: `dshDesktopRemoteInput${mono ? ' dshDesktopRemoteMono' : ''}`, type, value, disabled: bus(disabled), autoComplete: 'off', spellCheck: false,
        ...(type === 'number' ? { min: 1, max: 65535, step: 1 } : {}),
        onChange: (event: Event) => change((event.target as HTMLInputElement).value),
      }))
    const bus = (disabled: boolean): boolean => busy || view?.writable !== true || disabled
    const visibilityToggle = (visible: boolean, change: () => void): unknown => {
      const label = t(visible ? 'lanHideToken' : 'lanShowToken')
      return make(Button, {
        variant: 'ghost', className: 'dshDesktopRemoteIconButton', disabled: busy,
        title: label, 'aria-label': label, 'aria-pressed': visible, onClick: change,
        icon: make('svg', {
          viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor',
          strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
        }, ...(visible ? VISIBILITY_ICON.hide : VISIBILITY_ICON.show).map(d => make('path', { key: d, d }))),
      })
    }
    const renderFeedback = (value: Feedback): unknown => !value.error && !value.notice ? null : make('p', {
      className: value.error ? 'dshDesktopRemoteError' : 'dshDesktopRemoteNotice', role: value.error ? 'alert' : 'status', 'aria-live': 'polite',
    }, value.error ?? t(value.notice!.key, value.notice!.params))
    if (!view || !draft) return make('div', { className: 'dshDesktopRemoteLanSettings' },
      loadError ? make('div', { className: 'dshDesktopRemoteConnectionCard' },
        make('p', { role: 'alert', className: 'dshDesktopRemoteError' }, localFeedback.error ?? t('lanLoadFailed')),
        make(Button, { variant: 'outline', disabled: busy, onClick: () => void load() }, t('refreshRemoteShort')))
        : make('div', { className: 'dshDesktopRemoteLoading' },
          make('span', { className: 'dshDesktopRemoteSpinner', role: 'progressbar', 'aria-label': t('loadingSettings') }),
          make('span', null, t('loadingSettings'))))
    const listening = view.listener?.listening === true
    const config = listening ? listenerDraft(view.config) : draft
    const update = (patch: Partial<ListenerDraft>): void => {
      const next = { ...config, ...patch }
      draftDirty.current = next.bindAddress !== view.config.bindAddress
        || next.port !== String(view.config.port) || next.accessToken !== view.config.accessToken
      setLocalFeedback({}); setDraft(next)
    }
    const bindOptions: { address: string; label: string; disabled?: boolean }[] = [
      { address: '0.0.0.0', label: t('lanAllIpv4') },
      ...(view.interfaces ?? []).filter(item => item.family === 'IPv4' && !item.internal && !item.address.startsWith('127.'))
        .map(item => ({ address: item.address, label: `${item.name} · ${item.address} · ${item.family}` })),
    ]
    if (!bindOptions.some(item => item.address === config.bindAddress)) bindOptions.push({ address: config.bindAddress, label: `${config.bindAddress} · ${t('lanUnavailableAddress')}`, disabled: true })
    const localDirty = config.bindAddress !== view.config.bindAddress || config.port !== String(view.config.port) || config.accessToken !== view.config.accessToken
    const bindMenu = make(Menu, {
      open: bindMenuOpen, className: 'dshDesktopRemoteSelect',
      anchor: make(Button, {
        variant: 'outline', className: 'dshDesktopRemoteSelectTrigger', disabled: bus(listening), 'aria-haspopup': 'listbox', 'aria-expanded': bindMenuOpen,
        onClick: () => setBindMenuOpen(current => !current),
      },
        make('span', null, bindOptions.find(item => item.address === config.bindAddress)?.label ?? config.bindAddress),
        make('svg', { className: 'dshDesktopRemoteSelectChevron', viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, make('path', { d: 'm4 6 4 4 4-4' }))),
      items: bindOptions.map(item => ({ id: item.address, label: item.label, disabled: item.disabled === true })),
      selectedId: config.bindAddress,
      onSelect: (id: string) => { update({ bindAddress: id }); setBindMenuOpen(false) },
      onClose: () => setBindMenuOpen(false),
      portal: true, align: 'start',
    })
    const remoteCard = make('section', { className: 'dshDesktopRemoteConnectionCard' },
      make('header', null, make('h3', null, t('lanRemoteTitle')), make('p', null, t('remoteDescription'))),
      make(SegmentedControl, {
        id: tabsId, value: connectionMode, className: 'dshDesktopRemoteTabs', label: t('lanConnectionMethod'), disabled: busy,
        options: [
          { value: 'url', label: t('lanConnectionUrl') },
          { value: 'manual', label: t('lanManualTab') },
        ],
        onChange: (mode: 'url' | 'manual') => { setConnectionMode(mode); setRemoteFeedback({}) },
      }),
      connectionMode === 'url'
        ? make('div', { role: 'tabpanel', id: `${tabsId}-url-panel`, 'aria-labelledby': `${tabsId}-url` },
          make('form', { onSubmit: (event: Event) => { event.preventDefault(); void importUrl() } },
            make('div', { className: 'dshDesktopRemoteSecretRow' },
              field(t('lanConnectionUrl'), connectionUrl, value => { setConnectionUrl(value); setRemoteFeedback({}) }, connectionUrlVisible ? 'text' : 'password', false, true),
              visibilityToggle(connectionUrlVisible, () => setConnectionUrlVisible(current => !current))),
            make('p', { className: 'dshDesktopRemoteHint' }, t('lanUrlHint')),
            make(Button, { variant: 'primary', type: 'submit', className: 'dshDesktopRemotePrimaryAction', disabled: busy || !view.writable || !connectionUrl.trim() }, t(props.onConnect ? 'lanConnectUrl' : 'lanImportUrl'))))
        : make('div', { role: 'tabpanel', id: `${tabsId}-manual-panel`, 'aria-labelledby': `${tabsId}-manual` },
          make('form', { onSubmit: (event: Event) => { event.preventDefault(); void submitHost() } },
            make('div', { className: 'dshDesktopRemoteFields' }, field(t('lanHostAddress'), host, setHost), field(t('lanPort'), port, setPort, 'number')),
            make('div', { className: 'dshDesktopRemoteSecretRow' },
              field(t('lanOptionalToken'), token, setToken, hostTokenVisible ? 'text' : 'password', false, true),
              visibilityToggle(hostTokenVisible, () => setHostTokenVisible(current => !current))),
            field(t('lanFingerprint'), fingerprint, setFingerprint, 'text', false, true),
            make('p', { className: 'dshDesktopRemoteHint' }, t('lanFingerprintHint')),
            make('div', { className: 'dshDesktopRemoteActions' },
              make(Button, { variant: 'primary', type: 'submit', disabled: busy || !view.writable || !host.trim() }, t('save')),
              props.onConnect ? make(Button, { variant: 'outline', disabled: busy || !view.writable || !host.trim(), onClick: () => void submitHost(true) }, t('lanConnect')) : null,
              make(Button, { variant: 'ghost', disabled: busy, onClick: () => editHost() }, t('lanCancel'))))),
      make('div', { className: 'dshDesktopRemoteSavedConnections' }, make('h4', null, t('lanSavedConnections')),
        !view.config.hosts.length ? make('p', { className: 'dshDesktopRemoteHint' }, t('lanNoSavedConnections')) : make('ul', null, view.config.hosts.map(entry => make('li', { className: `dshDesktopRemoteSavedHost${deleting === entry.id ? ' isConfirming' : ''}`, key: entry.id },
          make('div', { className: 'dshDesktopRemoteSavedHostIdentity', title: `${entry.name} · ${entry.host}:${entry.port}` },
            make('strong', null, entry.name === entry.host || entry.name === `${entry.host}:${entry.port}` ? `${entry.host}:${entry.port}` : entry.name),
            entry.name === entry.host || entry.name === `${entry.host}:${entry.port}` ? null : make('span', null, `${entry.host}:${entry.port}`)),
          deleting === entry.id ? make('div', { className: 'dshDesktopRemoteSavedHostActions' },
            make('span', null, t('lanDeleteConfirm', { name: entry.name })),
            make(Button, { variant: 'outline', size: 'sm', disabled: busy || !view.writable, onClick: async () => { if (!begin()) return; try { if (await save({ hosts: view.config.hosts.filter(item => item.id !== entry.id) }, 'remote')) { setDeleting(undefined); if (editing?.id === entry.id) editHost() } } finally { finish() } } }, t('lanDeleteHost')),
            make(Button, { variant: 'ghost', size: 'sm', disabled: busy, onClick: () => setDeleting(undefined) }, t('lanCancel')))
            : make('div', { className: 'dshDesktopRemoteSavedHostActions' },
              props.onConnect ? make(Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: async () => { if (!begin()) return; try { await connect(entry.id) } finally { finish() } } }, t('lanConnectSaved')) : null,
              make(Button, {
                variant: 'ghost', size: 'sm', className: 'dshDesktopRemoteIconButton dshDesktopRemoteRowIcon', title: t('lanEditHost'), 'aria-label': `${t('lanEditHost')} · ${entry.name}`, disabled: busy || !view.writable, onClick: () => editHost(entry),
                icon: icon(EDIT_ICON),
              }),
              make(Button, {
                variant: 'ghost', size: 'sm', className: 'dshDesktopRemoteIconButton dshDesktopRemoteRowIcon', title: t('lanDeleteHost'), 'aria-label': `${t('lanDeleteHost')} · ${entry.name}`, disabled: busy || !view.writable, onClick: () => setDeleting(entry.id),
                icon: icon(DELETE_ICON),
              })))))),
      renderFeedback(remoteFeedback), internalBusy ? make('p', { role: 'status', 'aria-live': 'polite', className: 'dshDesktopRemoteNotice' }, t('working')) : null)
    const shareUrls: Array<{ address: string; name?: string; url: string }> = []
    if (listening && view.config.enabled && !view.error && !loadError && view.config.accessToken
      && view.listener?.address === view.config.bindAddress && view.listener.port === view.config.port) {
      const addresses = view.config.bindAddress === '0.0.0.0' || view.config.bindAddress === '::'
        ? (view.interfaces ?? []).filter(item => !item.internal && item.family === 'IPv4' && !item.address.startsWith('127.'))
        : [{ address: view.config.bindAddress, name: undefined }]
      for (const item of addresses) {
        if (shareUrls.some(entry => entry.address === item.address)) continue
        try {
          shareUrls.push({ ...item, url: formatLanConnectionUrl({
            host: item.address, port: view.config.port, accessToken: view.config.accessToken,
            ...(view.identityFingerprint === undefined ? {} : { identityFingerprint: view.identityFingerprint }),
          }) })
        } catch { /* Invalid/unavailable addresses and secrets are never shared. */ }
      }
    }
    const localCard = make('section', { className: 'dshDesktopRemoteConnectionCard dshDesktopRemoteLocalListener' },
      make('header', null,
        make('h3', null, t('lanLocalTitle')),
        props.localDeviceName ? make('span', { className: 'dshDesktopRemoteCardDevice', title: props.localDeviceName }, props.localDeviceName) : null),
      make('div', { className: 'dshDesktopRemoteSettingRow' },
        make('div', { className: 'dshDesktopRemoteSettingText' },
          make('strong', null, t('lanListener')),
          make('span', { className: 'dshDesktopRemoteListenerState', role: 'status' },
            t(view.listener === undefined ? 'lanListenerUnknown' : listening ? 'lanListenerRunning' : 'lanListenerStopped'))),
        make(Switch, { checked: listening, label: t('lanListener'), disabled: busy || !view.writable, onChange: (next: boolean) => void saveListener(config, next) })),
      view.error ? make('p', { className: 'dshDesktopRemoteError', role: 'alert' }, t('lanApplyFailed')) : null,
      shareUrls.length ? make('div', { className: 'dshDesktopRemoteShare' },
        make('h4', null, t('lanShareThisDsh')),
        ...shareUrls.map(entry => make('div', { className: 'dshDesktopRemoteShareEntry', key: entry.address },
          make('label', { className: 'dshDesktopRemoteField' },
            make('span', { className: 'dshDesktopRemoteFieldLabel' }, entry.name ? `${entry.name} · ${entry.address}` : t('lanConnectionUrl')),
            make(Input, { readOnly: true, value: entry.url, autoComplete: 'off', spellCheck: false, className: 'dshDesktopRemoteInput dshDesktopRemoteMono', onFocus: (event: Event) => (event.target as HTMLInputElement).select() })),
          make(Button, { variant: 'outline', onClick: () => {
            if (!navigator.clipboard?.writeText) { feedback('local', { error: t('lanCopyUrlFailed') }); return }
            void navigator.clipboard.writeText(entry.url).then(
              () => feedback('local', { notice: { key: 'lanUrlCopied' } }),
              () => feedback('local', { error: t('lanCopyUrlFailed') }))
          } }, t('lanCopyUrl')))),
        make('p', { className: 'dshDesktopRemoteHint' }, t('lanShareUrlWarning')))
        : listening && !view.error && !loadError ? make('p', { className: 'dshDesktopRemoteHint' }, t('lanNoShareAddress')) : null,
      make('div', { className: 'dshDesktopRemoteListener', 'aria-busy': busy },
        make('div', { className: 'dshDesktopRemoteFields dshDesktopRemoteListenerFields' },
          make('div', { className: 'dshDesktopRemoteField' },
            make('span', { className: 'dshDesktopRemoteFieldLabel' }, t('lanBindAddress')),
            bindMenu),
          field(t('lanPort'), config.port, value => { update({ port: value }) }, 'number', listening)),
        make('div', { className: 'dshDesktopRemoteTokenRow' },
          field(t('lanAccessToken'), config.accessToken, value => { update({ accessToken: value }) }, listenerTokenVisible ? 'text' : 'password', listening, true),
          visibilityToggle(listenerTokenVisible, () => setListenerTokenVisible(current => !current)),
          make(Button, { variant: 'outline', className: 'dshDesktopRemoteRandomToken', disabled: busy || !view.writable || listening, onClick: () => {
            try {
              const bytes = crypto.getRandomValues(new Uint8Array(32))
              const randomToken = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
              update({ accessToken: randomToken })
            } catch { feedback('local', { error: t('lanRandomTokenFailed') }) }
          } }, t('lanRandomToken'))),
        internalBusy ? make('span', { role: 'status', className: 'dshDesktopRemoteNotice' }, t('working')) : localDirty ? make('span', { className: 'dshDesktopRemoteNotice' }, t('unsaved')) : null),
      renderFeedback(localFeedback), props.localFooter)
    return make('div', { className: 'dshDesktopRemoteLanSettings' }, make('style', null, lanStyles),
      make('div', { className: `dshDesktopRemoteConnectionGrid${!props.section || props.section === 'all' ? '' : ' isSingle'}` },
        props.section !== 'local' ? remoteCard : null, props.section !== 'remote' ? localCard : null),
      !view.writable ? make('p', { className: 'dshDesktopRemoteHint' }, t('readOnly')) : null)
  }
}
