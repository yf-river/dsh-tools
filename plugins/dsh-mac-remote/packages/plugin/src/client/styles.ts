// Layout styles for the plugin settings and the Remote DSH dialog. Official
// DSH primitives own control surfaces; these rules only arrange cards, rows
// and the workspace picker using DSH design tokens.
export const lanStyles = `
.dshDesktopRemoteLanSettings { display: grid; gap: 20px; min-width: 0; }
.dshDesktopRemoteConnectionGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; align-items: stretch; }
.dshDesktopRemoteConnectionGrid.isSingle { grid-template-columns: minmax(0, 1fr); }
.dshDesktopRemoteConnectionCard { box-sizing: border-box; display: flex; flex-direction: column; gap: 16px; min-width: 0; padding: 20px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg, 12px); background: var(--dsw-alias-bg-layer-2); }
.dshDesktopRemoteConnectionCard > header { display: grid; gap: 4px; min-width: 0; }
.dshDesktopRemoteConnectionCard h3, .dshDesktopRemoteConnectionCard h4 { margin: 0; font-weight: 600; line-height: 1.4; }
.dshDesktopRemoteConnectionCard h3 { font-size: 15px; }
.dshDesktopRemoteConnectionCard h4 { font-size: 13px; }
.dshDesktopRemoteConnectionCard p { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.55; overflow-wrap: anywhere; }
.dshDesktopRemoteConnectionCard small { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteCardDevice { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteLanSettings form { display: grid; gap: 12px; min-width: 0; }
.dshDesktopRemoteFields { display: grid; grid-template-columns: minmax(0, 1fr) 110px; gap: 10px; align-items: end; }
.dshDesktopRemoteField { display: grid; gap: 6px; min-width: 0; font-size: 13px; }
.dshDesktopRemoteFieldLabel { font-size: 12px; font-weight: 500; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteInput { display: flex; width: 100%; height: 36px; box-sizing: border-box; }
.dshDesktopRemoteInput input { font-size: 13px; }
.dshDesktopRemoteMono input { font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 12px; }
.dshDesktopRemoteSecretRow { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: end; min-width: 0; }
.dshDesktopRemoteTokenRow { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 8px; align-items: end; min-width: 0; }
.dshDesktopRemoteIconButton { width: 36px; min-width: 36px; padding: 0; flex: 0 0 36px; }
.dshDesktopRemoteLanSettings .dshDesktopRemoteTabs { display: grid; width: 100%; }
.dshDesktopRemoteSelect { display: flex; width: 100%; min-width: 0; }
.dshDesktopRemoteSelect > .dshDesktopRemoteSelectTrigger { display: inline-flex; flex: 1 1 auto; width: 100%; min-width: 0; justify-content: space-between; gap: 8px; }
.dshDesktopRemoteSelectTrigger > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshDesktopRemoteSelectChevron { flex: 0 0 auto; color: var(--dsw-alias-label-secondary); }
.dshDesktopRemotePrimaryAction { width: 100%; }
.dshDesktopRemoteActions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dshDesktopRemoteSavedConnections { display: grid; gap: 10px; min-width: 0; }
.dshDesktopRemoteSavedConnections h4 { margin: 0; font-size: 13px; font-weight: 600; }
.dshDesktopRemoteSavedConnections ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.dshDesktopRemoteSavedHost { box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; padding: 6px 8px 6px 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-1); }
.dshDesktopRemoteSavedHostIdentity { display: grid; gap: 1px; min-width: 0; flex: 1 1 auto; }
.dshDesktopRemoteSavedHostIdentity strong, .dshDesktopRemoteSavedHostIdentity span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshDesktopRemoteSavedHostIdentity strong { font-size: 13px; font-weight: 500; line-height: 18px; }
.dshDesktopRemoteSavedHostIdentity span { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.dshDesktopRemoteSavedHostActions { flex: 0 0 auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 4px; min-width: 0; }
.dshDesktopRemoteSavedHostActions > span { font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dshDesktopRemoteSavedHost.isConfirming { flex-wrap: wrap; }
.dshDesktopRemoteSavedHost.isConfirming .dshDesktopRemoteSavedHostActions { flex: 1 1 100%; }
.dshDesktopRemoteSavedHost .dshDesktopRemoteRowIcon { width: 28px; min-width: 28px; flex-basis: 28px; padding: 0; }
.dshDesktopRemoteSettingRow { display: flex; align-items: center; justify-content: space-between; gap: 20px; padding: 11px 0; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dshDesktopRemoteSettingText { display: grid; gap: 2px; min-width: 0; }
.dshDesktopRemoteSettingText strong { font-size: 13px; font-weight: 500; line-height: 1.45; }
.dshDesktopRemoteSettingText p { margin: 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 1.5; }
.dshDesktopRemoteSettingRow > button { flex: 0 0 auto; }
.dshDesktopRemoteAcpSetting { border: 0; padding: 0; display: block; }
.dshDesktopRemoteAcpSetting > summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; cursor: pointer; list-style: none; padding: 11px 0; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dshDesktopRemoteAcpSetting > summary::-webkit-details-marker { display: none; }
.dshDesktopRemoteAcpSetting > summary::after { content: ''; flex: 0 0 auto; width: 6px; height: 6px; margin-inline-end: 4px; border-right: 1.5px solid var(--dsw-alias-label-secondary); border-bottom: 1.5px solid var(--dsw-alias-label-secondary); transform: rotate(45deg); transition: transform 0.15s ease-out; }
.dshDesktopRemoteAcpSetting[open] > summary::after { transform: rotate(-135deg); }
.dshDesktopRemoteAcpSummaryText { display: grid; gap: 2px; min-width: 0; }
.dshDesktopRemoteAcpSummaryText p { color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteAcpList { display: grid; min-width: 0; padding-bottom: 2px; }
.dshDesktopRemoteAcpRow { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 8px; padding: 7px 0; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dshDesktopRemoteAcpRow > strong { min-width: 0; font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshDesktopRemoteAcpActions { display: flex; align-items: center; gap: 2px; flex-wrap: wrap; }
.dshDesktopRemoteLanSettings .dshDesktopRemoteAcpCheckLink.isPassed { color: var(--dsw-alias-state-success-primary); }
.dshDesktopRemoteLanSettings .dshDesktopRemoteAcpCheckLink.isFailed { color: var(--dsw-alias-state-danger-primary); }
.dshDesktopRemoteCuaGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; min-width: 0; }
.dshDesktopRemoteCuaGroup { display: grid; gap: 8px; min-width: 0; padding: 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-1); }
.dshDesktopRemoteCuaGroup h4 { margin: 0; font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteCuaRows { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 12px; margin: 0; font-size: 12px; line-height: 1.5; }
.dshDesktopRemoteCuaRows dt { color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteCuaRows dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.dshDesktopRemoteCuaLogs { grid-column: 1 / -1; min-width: 0; padding-top: 4px; }
.dshDesktopRemoteCuaLogs > summary { cursor: pointer; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dshDesktopRemoteCuaLogs pre { margin: 8px 0 0; max-height: 180px; overflow: auto; padding: 10px; border-radius: var(--dsw-radius-sm, 6px); background: var(--dsw-alias-bg-layer-1); font-size: 11px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
.dshDesktopRemoteCuaLogs strong { display: block; margin-top: 8px; font-size: 12px; }
.dshDesktopRemotePairingGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; min-width: 0; }
.dshDesktopRemotePairingSide { display: grid; gap: 10px; align-content: start; min-width: 0; padding: 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-1); }
.dshDesktopRemotePairingSide h4 { margin: 0; font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.dshDesktopRemotePairingSide p { color: var(--dsw-alias-label-secondary); }
.dshDesktopRemotePairingField { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; }
.dshDesktopRemoteShare { display: grid; gap: 8px; min-width: 0; padding: 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-1); }
.dshDesktopRemoteShare h4 { margin: 0; font-size: 12px; font-weight: 600; }
.dshDesktopRemoteShareEntry { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: end; min-width: 0; }
.dshDesktopRemoteShareEntry > label { display: grid; gap: 6px; min-width: 0; }
.dshDesktopRemoteShareEntry small { display: block; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.5; }
.dshDesktopRemoteListenerState { display: block; font-size: 12px; color: var(--dsw-alias-label-secondary); line-height: 1.5; }
.dshDesktopRemoteLoading { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 24px; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.dshDesktopRemoteSpinner { width: 16px; height: 16px; border: 2px solid var(--dsw-alias-border-l2); border-top-color: var(--dsw-alias-brand-primary); border-radius: 50%; animation: dshDesktopRemoteSpin 1s linear infinite; }
@keyframes dshDesktopRemoteSpin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .dshDesktopRemoteSpinner { animation: none; } }
.dshDesktopRemoteNotice { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; }
.dshDesktopRemoteError { margin: 0; color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 1.5; }
.dshDesktopRemoteHint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; }
@media (max-width: 860px) { .dshDesktopRemoteConnectionGrid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 700px) { .dshDesktopRemoteCuaGrid, .dshDesktopRemotePairingGrid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 520px) { .dshDesktopRemoteFields { grid-template-columns: minmax(0, 1fr); } .dshDesktopRemoteTokenRow { grid-template-columns: minmax(0, 1fr) auto; } .dshDesktopRemoteTokenRow > .dshDesktopRemoteRandomToken { grid-column: 1 / -1; width: 100%; } .dshDesktopRemoteConnectionCard { padding: 16px; } }
/* Remote DSH dialog */
.dshDesktopRemotePage .dshDesktopRemotePageActions > button { height: 28px; min-height: 28px; min-width: 28px; padding: 0 8px; border-radius: var(--dsw-radius-sm, 6px); font-size: 12px; line-height: 18px; }
.dshDesktopRemotePage .dshDesktopRemotePageActions > button.dshDesktopRemoteHeaderIconButton { width: 28px; padding: 0; }
.dshDesktopRemotePage .dshDesktopRemoteOpenBar > button { min-height: 36px; height: 36px; padding: 0 16px; border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); font-size: 13px; font-weight: 500; }
.dshDesktopRemotePage .dshDesktopRemoteOpenBar > button:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); }
.dshDesktopRemotePage .dshDesktopRemoteCancelWorkspace { min-height: 28px; height: 28px; padding: 0 8px; border-radius: var(--dsw-radius-sm, 6px); font-size: 12px; }
.dshDesktopRemotePage .dshDesktopRemoteLocalLink { min-height: 28px; height: 28px; padding: 0 8px; border-radius: var(--dsw-radius-sm, 6px); font-size: 12px; }
.dshDesktopRemoteDirectoryList > button { min-height: 52px; padding: 8px 8px; align-items: center; }
.dshDesktopRemoteDirectoryList > button > span { font-size: 13px; font-weight: 500; line-height: 18px; }
.dshDesktopRemoteDirectoryList > button > small { font-size: 11px; line-height: 16px; }
.dshDesktopRemoteDirectoryList > button.isSelected { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); box-shadow: inset 2px 0 0 var(--dsw-alias-brand-primary); }
.dshDesktopRemoteDirectoryList > button.isSelected:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent); }
.dshDesktopRemoteDirectoryList > button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.dshDesktopRemoteFolderIcon { width: 16px; height: 16px; flex: 0 0 16px; color: var(--dsw-alias-label-secondary); align-self: center; }
.dshDesktopRemoteWorkspaceMore { gap: 6px; }
.dshDesktopRemoteWorkspaceMoreChevron { width: 16px; height: 16px; }
.dshDesktopRemotePage .dshDesktopRemoteAddWorkspace { width: 28px; height: 28px; border-radius: var(--dsw-radius-sm, 6px); }
.dshDesktopRemotePage .dshDesktopRemoteAddWorkspaceIcon { width: 16px; height: 16px; }
.dshDesktopRemotePage .dshDesktopRemoteDirectoryList > .dshDesktopRemoteWorkspaceMore { min-height: 40px; }
`
