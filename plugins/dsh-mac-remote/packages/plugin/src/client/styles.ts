export const lanStyles = `
.dshDesktopRemoteConnectionTabs { display: flex; gap: 4px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.dshDesktopRemoteLanSettings .dshDesktopRemoteConnectionTabs button { border: 0; border-radius: 6px 6px 0 0; padding: 8px 12px; color: var(--dsw-alias-label-secondary); border-bottom: 2px solid transparent; }
.dshDesktopRemoteLanSettings .dshDesktopRemoteConnectionTabs button[aria-selected=true] { color: var(--dsw-alias-brand-primary); border-bottom-color: var(--dsw-alias-brand-primary); }
.dshDesktopRemoteConnectionCard [role=tabpanel] { min-width: 0; }
.dshDesktopRemoteLanSettings { display: grid; gap: 16px; min-width: 0; }
.dshDesktopRemoteConnectionGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; align-items: start; }
.dshDesktopRemoteConnectionGrid.isSingle { grid-template-columns: minmax(0, 1fr); }
.dshDesktopRemoteConnectionCard { display: grid; gap: 20px; min-width: 0; padding: 22px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 16px; background: var(--dsw-alias-bg-layer-2); }
.dshDesktopRemoteConnectionCard header { display: grid; gap: 8px; }
.dshDesktopRemoteConnectionCard h3, .dshDesktopRemoteConnectionCard h4 { margin: 0; font-weight: 600; line-height: 1.4; }
.dshDesktopRemoteConnectionCard h3 { font-size: 19px; }
.dshDesktopRemoteConnectionCard h4 { font-size: 14px; }
.dshDesktopRemoteCardEyebrow { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteLanSettings form, .dshDesktopRemoteListener, .dshDesktopRemoteSavedConnections, .dshDesktopRemoteShare { display: grid; gap: 12px; min-width: 0; }
.dshDesktopRemoteFields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(80px, .4fr); gap: 12px; }
.dshDesktopRemoteLanSettings label { display: grid; gap: 6px; min-width: 0; font-size: 13px; }
.dshDesktopRemoteLanSettings input, .dshDesktopRemoteLanSettings select { box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%; padding: 9px 11px; color: inherit; background: var(--dsw-alias-bg-layer-3); border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; font: inherit; }
.dshDesktopRemoteLanSettings input[type=checkbox] { width: auto; accent-color: var(--dsw-alias-brand-primary); }
.dshDesktopRemoteLanSettings button { font: inherit; font-weight: 500; color: inherit; border: 1px solid var(--dsw-alias-border-l2); background: transparent; border-radius: 8px; padding: 8px 12px; }
.dshDesktopRemoteLanSettings button.dshDesktopRemotePrimary { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); font-weight: 600; }
.dshDesktopRemoteLanSettings button:disabled, .dshDesktopRemoteLanSettings input:disabled, .dshDesktopRemoteLanSettings select:disabled { opacity: .5; }
.dshDesktopRemoteActions, .dshDesktopRemoteRow { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dshDesktopRemoteRow { justify-content: space-between; }
.dshDesktopRemoteRow > span, .dshDesktopRemoteLanSettings code { min-width: 0; overflow-wrap: anywhere; }
.dshDesktopRemoteLanSettings strong { font-weight: 600; }
.dshDesktopRemoteLanSettings button:focus-visible, .dshDesktopRemoteLanSettings input:focus-visible, .dshDesktopRemoteLanSettings select:focus-visible, .dshDesktopRemoteLanSettings summary:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 3px; }
.dshDesktopRemoteLanSettings button:not(:disabled):hover { background: var(--dsw-alias-interactive-bg-hover); cursor: pointer; }
.dshDesktopRemoteLanSettings [role=progressbar] { display: block; width: 20px; height: 20px; margin: 20px auto; border: 2px solid var(--dsw-alias-border-l2); border-top-color: var(--dsw-alias-brand-primary); border-radius: 50%; animation: dshDesktopRemoteSpin 1s linear infinite; }
@keyframes dshDesktopRemoteSpin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .dshDesktopRemoteLanSettings [role=progressbar] { animation: none; } }
.dshDesktopRemoteLanSettings p { margin: 0; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
.dshDesktopRemoteLanSettings ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 10px; }
.dshDesktopRemoteSavedHost { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; }
.dshDesktopRemoteSavedHostIdentity { display: flex; align-items: baseline; gap: 8px; flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; }
.dshDesktopRemoteSavedHostIdentity strong, .dshDesktopRemoteSavedHostIdentity span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.dshDesktopRemoteSavedHostIdentity span { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dshDesktopRemoteSavedHost > .dshDesktopRemoteActions { flex: 0 0 auto; gap: 4px; }
.dshDesktopRemoteSavedHost .dshDesktopRemoteIconButton { display: inline-grid; place-items: center; width: 32px; height: 32px; padding: 6px; border-color: transparent; }
.dshDesktopRemoteSavedHost:has(.dshDesktopRemoteActions > span) { flex-wrap: wrap; }
.dshDesktopRemoteSavedHost:has(.dshDesktopRemoteActions > span) > .dshDesktopRemoteActions { flex: 1 1 100%; min-width: 0; }
.dshDesktopRemoteSavedHost .dshDesktopRemoteActions > span { overflow-wrap: anywhere; max-width: 100%; }
.dshDesktopRemoteHostIdentity { display: grid; gap: 4px; overflow-wrap: anywhere; }
.dshDesktopRemoteHostIdentity > span { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteListenerStatus { display: grid; gap: 6px; padding: 14px; background: var(--dsw-alias-bg-layer-3); border-radius: 10px; font-size: 13px; }
.dshDesktopRemoteLanSettings label.dshDesktopRemoteListenerSwitch, .dshDesktopRemoteLanSettings label.dshDesktopRemoteAuthorizationSetting { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
.dshDesktopRemoteLanSettings label.dshDesktopRemoteListenerSwitch { justify-content: flex-start; gap: 12px; }
.dshDesktopRemoteLocalPermissions > p, .dshDesktopRemoteAuthorizationSetting p, .dshDesktopRemoteListener > p { color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteLanSettings .dshDesktopRemoteListenerSwitch input[role=switch] { appearance: none; -webkit-appearance: none; flex: 0 0 36px; width: 36px; height: 22px; padding: 2px; margin: 0; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-3); cursor: pointer; transition: background .15s; }
.dshDesktopRemoteListenerSwitch input[role=switch]::before { content: ''; display: block; width: 16px; height: 16px; border-radius: 50%; background: var(--dsw-alias-label-secondary); transition: transform .15s; }
.dshDesktopRemoteLanSettings .dshDesktopRemoteListenerSwitch input[role=switch]:checked { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.dshDesktopRemoteListenerSwitch input[role=switch]:checked::before { transform: translateX(14px); background: var(--dsw-alias-bg-layer-1); }
.dshDesktopRemoteListenerSwitch input[role=switch]:disabled { cursor: not-allowed; }
.dshDesktopRemoteLocalListener { gap: 14px; padding: 18px; }
.dshDesktopRemoteLocalListener header { gap: 5px; }
.dshDesktopRemoteListenerState { display: block; margin-block-start: 3px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteLocalListener .dshDesktopRemoteListener, .dshDesktopRemoteLocalListener .dshDesktopRemoteShare { gap: 9px; }
.dshDesktopRemoteLocalListener .dshDesktopRemoteShare { padding: 12px; border: 1px solid var(--dsw-alias-brand-primary); border-radius: 10px; background: var(--dsw-alias-bg-layer-3); }
.dshDesktopRemoteShareEntry, .dshDesktopRemoteTokenRow { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 8px; min-width: 0; }
.dshDesktopRemoteSecretRow { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 8px; min-width: 0; }
.dshDesktopRemoteTokenRow { grid-template-columns: minmax(0, 1fr) auto auto; }
.dshDesktopRemoteSecretRow .dshDesktopRemoteIconButton, .dshDesktopRemoteTokenRow .dshDesktopRemoteIconButton { display: inline-grid; place-items: center; width: 38px; height: 38px; padding: 8px; border-color: transparent; color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteLocalListener .dshDesktopRemoteShare input { font-family: monospace; }
.dshDesktopRemoteLocalListener .dshDesktopRemoteShare p { color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteLocalListener .dshDesktopRemoteListenerFields { grid-template-columns: minmax(0, 1fr) minmax(70px, .3fr); gap: 8px; }
@media (prefers-reduced-motion: reduce) { .dshDesktopRemoteListenerSwitch input[role=switch], .dshDesktopRemoteListenerSwitch input[role=switch]::before { transition: none; } }
@media (forced-colors: active) { .dshDesktopRemoteLanSettings .dshDesktopRemoteListenerSwitch input[role=switch]:checked { background: Highlight; } .dshDesktopRemoteListenerSwitch input[role=switch]::before { background: ButtonText; } .dshDesktopRemoteListenerSwitch input[role=switch]:checked::before { background: HighlightText; } }
.dshDesktopRemoteLanSettings details { min-width: 0; border-block-start: 1px solid var(--dsw-alias-border-l2); padding-block-start: 14px; }
.dshDesktopRemoteLanSettings summary { cursor: pointer; font-size: 13px; font-weight: 500; }
.dshDesktopRemoteLanSettings details[open] > summary { margin-block-end: 16px; }
.dshDesktopRemoteManager { margin-block: 12px; }
.dshDesktopRemoteManager summary { cursor: pointer; margin-bottom: 12px; font-weight: 500; }
.dshDesktopRemoteCuaGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; min-width: 0; }
.dshDesktopRemoteCuaGroup { display: grid; gap: 10px; align-content: start; min-width: 0; }
.dshDesktopRemoteCuaGroup h4 { margin: 0; font-size: 14px; font-weight: 600; }
.dshDesktopRemoteCuaRows { display: grid; grid-template-columns: minmax(0, max-content) minmax(0, 1fr); gap: 6px 12px; margin: 0; font-size: 13px; }
.dshDesktopRemoteCuaRows dt { color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteCuaRows dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.dshDesktopRemoteCuaLogs pre { margin: 6px 0 10px; padding: 8px 10px; max-height: 160px; overflow: auto; font-size: 12px; line-height: 1.5; background: var(--dsw-alias-bg-layer-3); border-radius: 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
.dshDesktopRemoteCuaLogs strong { display: block; margin-top: 8px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
@media (max-width: 800px) { .dshDesktopRemoteConnectionGrid, .dshDesktopRemoteCuaGrid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 520px) { .dshDesktopRemoteTokenRow { grid-template-columns: minmax(0, 1fr) auto; } .dshDesktopRemoteTokenRow > label { grid-column: 1 / -1; } .dshDesktopRemoteFields { grid-template-columns: minmax(0, 1fr); } .dshDesktopRemoteConnectionCard { padding: 16px; } }
`
