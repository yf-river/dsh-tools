/**
 * dsh-personal-agent browser half: the 秘书 workbench, rendered as one React
 * panel inside the host's main slot. All state lives on the host; this file
 * only renders it and forwards user actions over the plugin's own HTTP route.
 */
window.__ModuleLoader__.load({
  id: '@yf-river/dsh-personal-agent',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React
    const NS = 'dsh-personal-agent'
    const PANEL_ID = 'dsh-personal-agent'
    const ROUTE = '/plugin/dsh-personal-agent'

    const zh = { panel: '人生搭子' }
    const en = { panel: 'Life Copilot' }

    const CSS = [
      '.dspa-root{--p-bg:#f5f1e8;--p-surface:#fffdf8;--p-surface2:#f7f3e8;--p-ink:#1b2821;--p-ink2:#33443a;--p-muted:#46544b;--p-line:#d9d2c1;--p-line2:#b8b09b;--p-accent:#a83a21;--p-accent-soft:#f7e4db;--p-green:#1d6047;--p-green-soft:#dcebe2;--p-amber:#6b4a0e;--p-amber-soft:#f3e7cc;--p-dark:#16241c;--p-dark-text:#f2efe3;--p-serif:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong",Georgia,serif;--p-sans:-apple-system,BlinkMacSystemFont,"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",system-ui,sans-serif}',
      '.dspa-root{background:var(--p-bg);color:var(--p-ink);font:14px/1.65 var(--p-sans);height:100%;overflow-y:auto;box-sizing:border-box;-webkit-font-smoothing:antialiased}',
      '.dspa-root *,.dspa-root *::before,.dspa-root *::after{box-sizing:border-box}',
      '.dspa-root button{font-family:inherit}',
      '.dspa-root input,.dspa-root select{font-family:inherit}',
      '.dspa-brand{display:flex;align-items:center;gap:12px;min-width:0}',
      '.dspa-mark{width:38px;height:38px;border-radius:11px;background:var(--p-dark);display:grid;place-items:center;flex:none}',
      '.dspa-brand h1{margin:0;font:700 20px/1.2 var(--p-serif);letter-spacing:-.01em}',
      '.dspa-brand p{margin:3px 0 0;font-size:12px;color:var(--p-muted)}',
      '.dspa-top-right{display:flex;align-items:center;gap:10px}',
      '.dspa-pill{display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:6px 10px;border-radius:999px;background:var(--p-green-soft);color:var(--p-green);border:1px solid #bcd6c6;min-height:28px;white-space:nowrap}',
      '.dspa-pill i{width:7px;height:7px;border-radius:50%;background:var(--p-green);display:block}',
      '.dspa-pill.quiet{background:var(--p-surface2);color:var(--p-muted);border-color:var(--p-line)}',
      '.dspa-pill.quiet i{background:var(--p-muted)}',
      '.dspa-pill.alert{background:#fff4ef;color:#7a2a17;border-color:#e8a08a}',
      '.dspa-pill.alert i{background:#c0452a}',
      '.dspa-avatar{width:32px;height:32px;border-radius:50%;background:var(--p-accent-soft);color:var(--p-accent);display:grid;place-items:center;font-size:14px;font-weight:600;border:1px solid var(--p-line);flex:none}',
      '.dspa-tab{appearance:none;background:none;border:0;border-bottom:2px solid transparent;padding:10px 14px;min-height:42px;font-size:14px;color:var(--p-muted);cursor:pointer;white-space:nowrap}',
      '.dspa-tab:hover{color:var(--p-ink)}',
      '.dspa-tab[aria-selected="true"]{color:var(--p-accent);border-bottom-color:var(--p-accent);font-weight:600}',
      '.dspa-panel{background:var(--p-surface);border:1px solid var(--p-line);border-radius:16px;box-shadow:0 1px 2px rgb(27 40 33 / .05),0 10px 24px -14px rgb(27 40 33 / .16)}',
      '.dspa-park-note{font-size:12px;color:var(--p-muted);margin:4px 0 0;line-height:1.6}',
      '.dspa-rail{padding:16px;overflow-y:auto;display:flex;flex-direction:column;gap:10px}',
      '.dspa-rail-head h2{margin:0;font:700 16px/1.4 var(--p-serif)}',
      '.dspa-rail-head p{margin:3px 0 4px;font-size:12px;color:var(--p-muted)}',
      '.dspa-rail-card{border:1px solid var(--p-line);background:var(--p-surface2);border-radius:11px;padding:10px 12px}',
      '.dspa-rail-card.ask{border-color:var(--p-accent);background:var(--p-accent-soft)}',
      '.dspa-rail-card.parked{border-style:dashed;background:var(--p-surface)}',
      '.dspa-rail-card.verify{background:var(--p-surface);border-style:solid}',
      '.dspa-rail-card.stalled{border-color:#e8a08a;background:#fff4ef}',
      '.dspa-today-human{display:flex;flex-direction:column;gap:10px}',
      '.dspa-today-human-card{border:1px solid var(--p-line);background:var(--p-surface);border-radius:14px;padding:12px 14px}',
      '.dspa-today-human-card h3{margin:0 0 4px;font-size:14px;font-weight:600;line-height:1.5}',
      '.dspa-today-human-card .rec-line{font-size:12px;color:var(--p-muted);margin:0 0 8px;line-height:1.65}',
      '.dspa-rail-sec-title{font-size:12px;font-weight:600;color:var(--p-ink2);letter-spacing:.03em}',
      '.dspa-rail-row{display:flex;justify-content:space-between;align-items:baseline;gap:8px}',
      '.dspa-rail-card h3{margin:0;font-size:14px;font-weight:600;line-height:1.45}',
      '.dspa-rail-card p{margin:3px 0 0;font-size:12px;color:var(--p-muted);line-height:1.6}',
      '.dspa-rail-card p.due{color:var(--p-ink2)}',
      '.dspa-rail-card p.rec{background:var(--p-surface2);border-left:2px solid var(--p-accent);padding:4px 8px;border-radius:0 6px 6px 0;margin:6px 0;color:var(--p-ink2)}',
      '.dspa-rail-card .rec-line{font-size:12px;color:var(--p-ink2);margin:4px 0 0}',
      '.dspa-badge{font-size:12px;padding:2px 7px;border-radius:999px;white-space:nowrap}',
      '.dspa-badge.run{background:var(--p-green-soft);color:var(--p-green)}',
      '.dspa-badge.wait{background:var(--p-accent-soft);color:#7a2a17}',
      '.dspa-badge.done{background:var(--p-amber-soft);color:#5c3f0a}',
      '.dspa-link-btn{appearance:none;border:0;background:none;color:var(--p-accent);font-size:12px;padding:6px 0;min-height:28px;cursor:pointer;text-align:left}',
      '.dspa-link-btn:hover{text-decoration:underline}',
      '.dspa-rail-empty{font-size:12px;color:var(--p-muted);padding:6px 2px;margin:0}',
      '.dspa-hold-note{background:var(--p-surface2);border:1px dashed var(--p-line2);border-radius:11px;padding:10px 12px;font-size:13px;color:var(--p-ink2);line-height:1.65}',
      '.dspa-hold-note p{margin:0 0 8px}',
      '.dspa-cooldown-note{font-size:12px;color:var(--p-amber);background:var(--p-amber-soft);border-radius:9px;padding:6px 10px;margin:0;line-height:1.6}',
      '.dspa-btn{appearance:none;border:1px solid var(--p-line2);background:var(--p-surface);color:var(--p-ink);border-radius:9px;padding:6px 12px;min-height:32px;font-size:13px;font-weight:500;letter-spacing:.01em;cursor:pointer;transition:background .12s,border-color .12s}',
      '.dspa-btn:hover{border-color:var(--p-accent);color:var(--p-accent);background:#fff}',
      '.dspa-btn:focus-visible{outline:2px solid var(--p-accent);outline-offset:2px}',
      '.dspa-btn.primary{background:var(--p-accent);border-color:var(--p-accent);color:#fff;box-shadow:0 1px 2px rgb(122 42 23 / .22)}',
      '.dspa-btn.primary:hover{background:#8f2f19;border-color:#8f2f19;color:#fff}',
      '.dspa-btn.small{padding:4px 10px;min-height:28px;font-size:12px}',
      '.dspa-btn:disabled{opacity:.55;cursor:default}',
      '.dspa-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}',
      '.dspa-rail-card .actions .dspa-btn.small{padding:4px 9px}',
      '.dspa-rail-sec{display:flex;justify-content:space-between;align-items:baseline;margin:6px 0 2px;padding-top:8px;border-top:1px solid var(--p-line)}',
      '.dspa-rail-sec:first-child{margin-top:0;padding-top:0;border-top:none}',
      '.dspa-rail-sec-title{font-size:12px;font-weight:600;letter-spacing:.06em;color:var(--p-muted)}',
      '.dspa-rail-sec-count{font-size:12px;color:var(--p-muted)}',
      '.dspa-rail-rowitem{display:flex;align-items:flex-start;gap:9px;width:100%;text-align:left;background:var(--p-surface2);border:1px solid var(--p-line);border-radius:11px;padding:9px 11px;cursor:pointer;font:inherit;color:var(--p-ink)}',
      '.dspa-rail-rowitem:hover{border-color:var(--p-line2)}',
      '.dspa-ri-text{display:flex;flex-direction:column;gap:1px;min-width:0}',
      '.dspa-ri-text strong{font-size:13px;font-weight:600;line-height:1.45}',
      '.dspa-ri-text small{font-size:12px;color:var(--p-muted);line-height:1.5}',
      '.dspa-dot{width:8px;height:8px;border-radius:50%;flex:none;margin-top:6px;display:block;background:var(--p-green);box-shadow:0 0 0 3px var(--p-green-soft)}',
      '.dspa-page-head{display:flex;align-items:baseline;justify-content:space-between;gap:6px 16px;margin-bottom:14px;flex-wrap:wrap}',
      '.dspa-page-head h2{margin:0;font:700 20px/1.3 var(--p-serif);white-space:nowrap}',
      '.dspa-page-head p{margin:0;font-size:12px;color:var(--p-muted);flex:1 1 180px;text-align:right}',
      '.dspa-today-single{max-width:760px}',
      '.dspa-stack{display:flex;flex-direction:column;gap:12px}',
      '.dspa-card{background:var(--p-surface);border:1px solid var(--p-line);border-radius:14px;padding:16px 18px;box-shadow:0 1px 2px rgb(27 40 33 / .04)}',
      '.dspa-card h3{margin:0 0 6px;font-size:16px;line-height:1.45}',
      '.dspa-card p{margin:0 0 8px;font-size:14px;color:var(--p-ink2)}',
      '.dspa-card.compact{padding:14px 16px}',
      '.dspa-card .rec-line{font-size:13px;color:var(--p-ink2);margin:0 0 10px;line-height:1.65}',
      '.dspa-eyebrow{display:inline-block;font-size:12px;color:var(--p-accent);font-weight:600;margin-bottom:6px}',
      '.dspa-brief-lead{background:var(--p-dark);color:var(--p-dark-text);border-radius:16px;padding:20px 22px}',
      '.dspa-brief-lead .dspa-eyebrow{color:#e8a58f;margin-bottom:6px}',
      '.dspa-brief-lead h3{margin:0 0 6px;font-size:20px;font-weight:700;line-height:1.45;font-family:var(--p-serif);color:#fffaf0}',
      '.dspa-brief-lead p{margin:0;font-size:13px;color:#c9d3c9;line-height:1.7}',
      '.dspa-lead-btn{margin-top:12px;background:var(--p-dark-text);color:var(--p-dark);border-color:var(--p-dark-text)}',
      '.dspa-lead-btn:hover{background:#fff;color:var(--p-dark);border-color:#fff}',
      '.dspa-ask-top{display:flex;justify-content:space-between;align-items:baseline;gap:10px;margin-bottom:4px}',
      '.dspa-ask-top .dspa-eyebrow{margin-bottom:0}',
      '.dspa-ask-due{font-size:12px;color:var(--p-muted);white-space:nowrap}',
      '.dspa-card.ask{border-color:var(--p-accent);background:var(--p-surface)}',
      '.dspa-card.parked{border-style:dashed;background:var(--p-surface2)}',
      '.dspa-ask-more{margin-top:10px;font-size:12px;color:var(--p-muted)}',
      '.dspa-ask-more summary{cursor:pointer;min-height:26px;display:flex;align-items:center;font-size:12px}',
      '.dspa-ask-more-body{padding:6px 0 0;border-top:1px dashed var(--p-line);margin-top:4px;font-size:12px;line-height:1.7}',
      '.dspa-ask-more-body p{margin:0 0 4px;font-size:12px}',
      '.dspa-handled-fold{background:var(--p-surface2);border:1px dashed var(--p-line2);border-radius:14px;padding:10px 14px}',
      '.dspa-handled-fold summary{cursor:pointer;font-size:13px;color:var(--p-ink2);min-height:26px;display:flex;align-items:center;font-weight:600}',
      '.dspa-handled-row{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:6px 0;border-bottom:1px solid var(--p-line);font-size:14px;color:var(--p-ink2);line-height:1.6}',
      '.dspa-handled-row:last-child{border-bottom:none}',
      '.dspa-today-running{background:var(--p-surface);border:1px solid var(--p-line);border-radius:14px;padding:12px 16px}',
      '.dspa-today-running .dspa-eyebrow{color:var(--p-muted);margin-bottom:4px}',
      '.dspa-running-line{display:flex;align-items:center;gap:8px;font-size:13px;padding:5px 0;color:var(--p-ink2)}',
      '.dspa-running-line .dspa-dot{margin-top:0}',
      '.dspa-running-line small{color:var(--p-muted);font-size:12px;margin-left:auto;text-align:right}',
      '.dspa-board{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,340px);gap:16px;align-items:start}',
      '.dspa-col{background:var(--p-surface2);border:1px solid var(--p-line);border-radius:16px;padding:14px}',
      '.dspa-col-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;padding:0 2px}',
      '.dspa-col-head h3{margin:0;font-size:13px;font-weight:600;letter-spacing:.04em;color:var(--p-ink2)}',
      '.dspa-col-head span{font-size:12px;color:var(--p-muted)}',
      '.dspa-task{width:100%;text-align:left;background:var(--p-surface);border:1px solid var(--p-line);border-radius:12px;padding:11px 12px;margin-bottom:8px;cursor:pointer;display:flex;flex-direction:column;gap:8px;min-height:56px;font:inherit;color:var(--p-ink)}',
      '.dspa-task:last-child{margin-bottom:0}',
      '.dspa-task:hover{border-color:var(--p-line2)}',
      '.dspa-task[aria-pressed="true"]{border-color:var(--p-accent);box-shadow:0 0 0 2px var(--p-accent-soft)}',
      '.dspa-task h4{margin:0;font-size:14px;font-weight:600;line-height:1.45}',
      '.dspa-task-meta{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;color:var(--p-muted);min-height:22px}',
      '.dspa-task-meta .dspa-task-state{font-size:12px;color:var(--p-muted);letter-spacing:.02em}',
      '.dspa-fold{margin-top:16px;background:var(--p-surface2);border:1px dashed var(--p-line2);border-radius:16px;padding:12px 14px}',
      '.dspa-fold summary{cursor:pointer;font-size:13px;color:var(--p-ink2);min-height:24px;display:flex;align-items:center;font-weight:600}',
      '.dspa-fold .dspa-task{margin-top:8px}',
      '.dspa-detail{position:sticky;top:0;padding:20px;border-radius:16px}',
      '.dspa-detail-head{display:flex;align-items:center;gap:8px;margin-bottom:8px}',
      '.dspa-detail-state{font-size:12px;color:var(--p-muted)}',
      '.dspa-detail h3{margin:0 0 8px;font-size:19px;font-weight:700;line-height:1.4;letter-spacing:-.01em}',
      '.dspa-detail .detail-desc{margin:0 0 16px;font-size:14px;line-height:1.75;color:var(--p-ink2)}',
      '.dspa-evidence{display:flex;gap:10px;align-items:flex-start;background:var(--p-surface2);border:1px solid var(--p-line);border-radius:10px;padding:10px 12px;font-size:12px;color:var(--p-ink2);margin-bottom:16px;line-height:1.7}',
      '.dspa-evidence-label{flex:none;color:var(--p-muted);font-weight:600;letter-spacing:.04em}',
      '.dspa-detail .acts{display:flex;flex-wrap:wrap;gap:8px;padding-top:14px;border-top:1px solid var(--p-line)}',
      '.dspa-hint{font-size:12px;color:var(--p-muted);margin:0 0 10px}',
      '.dspa-mem-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}',
      '.dspa-mem-card{background:var(--p-surface);border:1px solid var(--p-line);border-radius:14px;padding:14px 16px}',
      '.dspa-mem-top{display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:6px}',
      '.dspa-kind{font-size:12px;font-weight:600;padding:2px 7px;border-radius:6px;background:var(--p-surface2);color:var(--p-ink2);border:1px solid var(--p-line)}',
      '.dspa-mem-card p{margin:0 0 10px;font-size:14px;line-height:1.65}',
      '.dspa-mem-card .src{font-size:12px;color:var(--p-muted);margin-bottom:8px}',
      '.dspa-mem-card.expired{border-style:dashed;background:var(--p-surface2)}',
      '.dspa-mem-card.expired p{color:var(--p-muted);text-decoration:line-through}',
      '.dspa-mem-card.pending{border-color:var(--p-amber);background:#fffaf0}',
      '.dspa-mem-ask{margin:8px 0 4px;font-size:13px;color:var(--p-ink2);line-height:1.65}',
      '.dspa-basis-tag{font-size:12px;padding:1px 7px;border-radius:6px;background:var(--p-surface2);border:1px solid var(--p-line);color:var(--p-ink2);margin-right:8px;white-space:nowrap}',
      '.dspa-basis-tag.high{background:var(--p-green-soft);border-color:#bcd6c6;color:var(--p-green)}',
      '.dspa-basis-tag.low{background:var(--p-amber-soft);border-color:#e2d2a8;color:var(--p-amber)}',
      '.dspa-mem-edit{display:flex;gap:6px;margin-bottom:8px}',
      '.dspa-mem-edit input{flex:1;min-width:0;border:1px solid var(--p-line2);border-radius:8px;padding:6px 8px;font:14px var(--p-sans);min-height:32px;background:#fff}',
      '.dspa-add-mem{display:flex;gap:8px;margin-top:14px;max-width:760px}',
      '.dspa-add-mem input{flex:1;min-width:0;border:1px solid var(--p-line2);border-radius:9px;padding:8px 10px;font:14px var(--p-sans);min-height:36px;background:#fff}',
      '.dspa-routine{display:flex;align-items:center;justify-content:space-between;gap:16px;background:var(--p-surface);border:1px solid var(--p-line);border-radius:16px;padding:16px 20px;margin-bottom:12px;box-shadow:0 1px 2px rgb(27 40 33 / .04);flex-wrap:wrap}',
      '.dspa-routine h3{margin:0 0 3px;font-size:15px;font-weight:600;line-height:1.45}',
      '.dspa-routine p{margin:0;font-size:13px;color:var(--p-muted);line-height:1.6}',
      '.dspa-routine-side{display:flex;align-items:center;gap:10px;flex:none}',
      '.dspa-switch{position:relative;display:inline-flex;width:38px;height:22px;flex:none}',
      '.dspa-switch input{position:absolute;inset:0;opacity:0;margin:0;cursor:pointer;width:100%;height:100%;z-index:2}',
      '.dspa-switch i{position:absolute;inset:0;border-radius:999px;background:var(--p-line2);transition:background .18s;pointer-events:none}',
      '.dspa-switch i::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .18s}',
      '.dspa-switch input:checked + i{background:var(--p-green)}',
      '.dspa-switch input:checked + i::after{transform:translateX(16px)}',
      '.dspa-switch input:focus-visible + i{outline:2px solid var(--p-accent);outline-offset:2px}',
      '.dspa-approval{background:var(--p-surface);border:1px solid var(--p-line);border-radius:16px;padding:16px 20px;margin-bottom:12px;box-shadow:0 1px 2px rgb(27 40 33 / .04)}',
      '.dspa-approval-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:4px}',
      '.dspa-approval h3{margin:0;font-size:15px;line-height:1.5}',
      '.dspa-approval p{margin:0 0 12px;font-size:13px;color:var(--p-muted);line-height:1.65}',
      '.dspa-approval-bound{font-size:12px !important;color:var(--p-muted);margin:0 0 8px !important}',
      '.dspa-approval details{margin:0 0 12px;border:1px solid var(--p-line);border-radius:10px;background:var(--p-surface2);padding:8px 12px}',
      '.dspa-approval details summary{cursor:pointer;font-size:13px;font-weight:600;color:var(--p-ink2);min-height:26px;display:flex;align-items:center}',
      '.dspa-payload{margin:8px 0 2px;display:grid;grid-template-columns:76px minmax(0,1fr);gap:6px 10px;font-size:13px;line-height:1.65}',
      '.dspa-payload dt{color:var(--p-muted)}',
      '.dspa-payload dd{margin:0;color:var(--p-ink2);white-space:pre-wrap;word-break:break-word}',
      '.dspa-lock-note{font-size:12px !important;color:var(--p-green);background:var(--p-green-soft);border-radius:8px;padding:6px 10px;margin:8px 0 10px !important;line-height:1.6}',
      '.dspa-approval.expired{opacity:.78}',
      '.dspa-gate-grid{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,.65fr);gap:16px;align-items:start}',
      '.dspa-clock-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;margin:0 0 10px;font-size:13px;color:var(--p-ink2)}',
      '.dspa-gate-filters{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}',
      '.dspa-gate-filter{appearance:none;border:1px solid var(--p-line2);background:var(--p-surface);color:var(--p-ink2);border-radius:999px;padding:5px 12px;min-height:30px;font-size:12px;cursor:pointer}',
      '.dspa-gate-filter[aria-pressed="true"]{background:var(--p-dark);border-color:var(--p-dark);color:var(--p-dark-text)}',
      '.dspa-gate-card{background:var(--p-surface);border:1px solid var(--p-line);border-radius:14px;padding:13px 16px;box-shadow:0 1px 2px rgb(27 40 33 / .04)}',
      '.dspa-gate-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px}',
      '.dspa-gate-time{font-size:12px;color:var(--p-muted);margin-left:auto;white-space:nowrap}',
      '.dspa-gate-card h3{margin:0 0 3px;font-size:14px;font-weight:600;line-height:1.5}',
      '.dspa-gate-source{font-size:12px;color:var(--p-muted);margin:0 0 6px}',
      '.dspa-gate-ev{font-size:12px;color:var(--p-muted);margin:4px 0 0}',
      '.dspa-gate-card.suppressed{background:var(--p-surface2);border-style:dashed}',
      '.dspa-gate-card.suppressed h3{color:var(--p-ink2)}',
      '.dspa-tier{display:inline-block;font-size:12px;padding:1px 8px;border-radius:999px;white-space:nowrap;font-weight:600}',
      '.dspa-tier.now{background:var(--p-accent);color:#fff}',
      '.dspa-tier.inapp{background:var(--p-green-soft);color:var(--p-green)}',
      '.dspa-tier.digest{background:var(--p-amber-soft);color:#5c3f0a}',
      '.dspa-tier.suppress{background:var(--p-line);color:var(--p-ink2)}',
      '.dspa-gate-more{margin-top:4px;font-size:12px;color:var(--p-ink2);line-height:1.65}',
      '.dspa-gate-more summary{cursor:pointer;min-height:24px;display:block;list-style:none;color:var(--p-ink2);font-size:13px}',
      '.dspa-gate-more summary::-webkit-details-marker{display:none}',
      '.dspa-gate-more-body{padding:6px 0 0;margin-top:2px;border-top:1px dashed var(--p-line)}',
      '.dspa-gate-more-body p{margin:0 0 3px;font-size:12px}',
      '.dspa-gate-legend{font-size:13px;color:var(--p-ink2);line-height:1.7;margin:0 0 8px}',
      '.dspa-gate-legend .dspa-tier{margin-right:6px}',
      '.dspa-gate-field{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--p-ink2);margin:0 0 8px}',
      '.dspa-ws-row{flex-wrap:wrap;max-width:100%}', '.dspa-ws-row input{min-width:0!important;flex:1 1 160px;width:auto;max-width:100%}', '.dspa-gate-field input{width:64px;border:1px solid var(--p-line2);border-radius:8px;padding:4px 8px;font:13px var(--p-sans);min-height:30px;background:#fff;color:var(--p-ink)}',
      '.dspa-gate-note{font-size:12px;color:var(--p-muted);margin:4px 0 0;line-height:1.6}',
      '.dspa-gate-empty{font-size:13px;color:var(--p-muted);padding:16px 2px}',
      '.dspa-toast{position:fixed;left:50%;bottom:26px;transform:translate(-50%,12px);background:var(--p-dark);color:var(--p-dark-text);font-size:14px;padding:10px 16px;border-radius:10px;opacity:0;pointer-events:none;transition:opacity .18s,transform .18s;z-index:60}',
      '.dspa-toast.show{opacity:1;transform:translate(-50%,0)}',
      '.dspa-loading{padding:40px;text-align:center;color:var(--p-muted)}',
      '@media (max-width:980px){.dspa-split{grid-template-columns:1fr;height:auto}.dspa-chat-pane{height:62vh}.dspa-board{grid-template-columns:1fr}.dspa-detail{position:static}.dspa-mem-grid{grid-template-columns:1fr}.dspa-gate-grid{grid-template-columns:1fr}.dspa-topbar,.dspa-tabs,.dspa-stage{padding-left:16px;padding-right:16px}}',
      '@media (max-width:640px){.dspa-brief-lead{padding:16px 18px}.dspa-brief-lead h3{font-size:18px}.dspa-brand p{font-size:11px}}',
      '.dspa-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}',
      '.dspa-stat{background:var(--p-surface);border:1px solid var(--p-line);border-radius:14px;padding:12px 14px;display:flex;flex-direction:column;gap:2px}',
      '.dspa-stat-num{font:700 22px/1.2 var(--p-serif);color:var(--p-ink)}',
      '.dspa-stat-label{font-size:12px;color:var(--p-muted)}',
      '.dspa-active-row{display:flex;width:100%;align-items:center;justify-content:space-between;gap:10px;text-align:left;background:var(--p-surface2);border:1px solid var(--p-line);border-radius:11px;padding:9px 11px;margin-top:6px;cursor:pointer;font:inherit;color:var(--p-ink)}',
      '.dspa-active-row:hover{border-color:var(--p-accent)}',
      '.dspa-active-main{display:flex;flex-direction:column;gap:1px;min-width:0}',
      '.dspa-active-main strong{font-size:13px;font-weight:600;line-height:1.45;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dspa-active-main small{font-size:12px;color:var(--p-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dspa-active-ago{font-size:12px;color:var(--p-muted);white-space:nowrap;flex:none}',
      '.dspa-cost-row{display:flex;align-items:center;gap:8px;font-size:12px;padding:4px 0;color:var(--p-ink2)}',
      '.dspa-cost-day{width:40px;flex:none;color:var(--p-muted)}',
      '.dspa-cost-bar{flex:1;min-width:40px}',
      '.dspa-cost-num{flex:none;white-space:nowrap;color:var(--p-muted)}',
      '.dspa-ov-about{background:var(--p-surface);border:1px solid var(--p-line);border-radius:16px;padding:16px 18px;margin-bottom:12px;box-shadow:0 1px 2px rgb(27 40 33 / .04)}',
      '.dspa-ov-about-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 10px;margin-bottom:12px}',
      '.dspa-ov-eyebrow{font-size:11px;font-weight:600;letter-spacing:.08em;color:var(--p-accent);text-transform:uppercase}',
      '.dspa-ov-name{margin:0;font:700 22px/1.3 var(--p-serif);color:var(--p-ink)}',
      '.dspa-ov-sub{font-size:12px;color:var(--p-muted)}',
      '.dspa-ov-profile{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}',
      '.dspa-ov-item{display:flex;flex-direction:column;gap:4px;background:var(--p-surface2);border:1px solid var(--p-line);border-radius:11px;padding:10px 12px;min-width:0}',
      '.dspa-ov-item-top{display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.dspa-ov-label{font-size:12px;font-weight:600;color:var(--p-ink2)}',
      '.dspa-ov-asof{font-size:11px;color:var(--p-muted);white-space:nowrap}',
      '.dspa-ov-text{margin:0;font-size:13px;line-height:1.65;color:var(--p-ink2)}',
      '.dspa-ov-fold{margin-top:10px;border-top:1px dashed var(--p-line);padding-top:8px}',
      '.dspa-ov-fold summary{cursor:pointer;font-size:12px;font-weight:600;color:var(--p-ink2);min-height:26px;display:flex;align-items:center}',
      '.dspa-ov-fold-body{margin-top:6px}',
      '.dspa-ov-soul{white-space:pre-wrap;font:12px/1.7 var(--p-sans);color:var(--p-muted);margin:0}',
      '.dspa-ov-tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-bottom:12px}',
      '.dspa-ov-tile{appearance:none;text-align:left;background:var(--p-surface);border:1px solid var(--p-line);border-radius:14px;padding:14px 16px;cursor:pointer;display:flex;flex-direction:column;gap:4px;font-family:inherit;color:var(--p-ink);transition:border-color .12s,background .12s;min-height:96px}',
      '.dspa-ov-tile:hover{border-color:var(--p-accent);background:var(--p-surface)}',
      '.dspa-ov-tile-top{display:flex;align-items:baseline;justify-content:space-between;gap:8px;width:100%}',
      '.dspa-ov-tile-name{font:700 17px/1.35 var(--p-serif);color:var(--p-ink)}',
      '.dspa-ov-tile-count{font-size:12px;color:var(--p-muted);white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.dspa-ov-tile-desc{font-size:12px;color:var(--p-muted);line-height:1.6}',
      '.dspa-ov-quiet{margin:4px 0 14px;font-size:12px;color:var(--p-muted)}',
      '.dspa-ov-quiet summary{cursor:pointer;min-height:24px;display:inline-flex;align-items:center;gap:4px}',
      '.dspa-ov-quiet-row{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}',
      '.dspa-ov-group{display:inline-flex;align-items:center;font-size:11px;color:var(--p-muted);background:var(--p-surface2);border:1px solid var(--p-line);border-radius:999px;padding:2px 9px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dspa-ov-title{font-size:14px;font-weight:600;line-height:1.5;margin:0 0 4px;color:var(--p-ink);overflow-wrap:anywhere}',
      '.dspa-ov-card-head{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:6px}',
      '.dspa-ov-meta{font-size:11px;color:var(--p-muted);margin:0 0 8px}',
      '.dspa-ov-top{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin-bottom:8px}',
      '.dspa-ov-search{display:flex;gap:8px;flex:1 1 300px;max-width:520px}',
      '.dspa-ov-search input{flex:1;min-width:0;border:1px solid var(--p-line2);border-radius:9px;padding:8px 10px;font:14px var(--p-sans);min-height:36px;background:#fff}',
      '.dspa-ov-stats{display:flex;flex-wrap:wrap;gap:6px;font-size:12px;color:var(--p-muted)}',
      '.dspa-ov-stat{background:var(--p-surface2);border:1px solid var(--p-line);border-radius:999px;padding:2px 8px}',
      '.dspa-ov-abs{font-size:13px;color:var(--p-muted);line-height:1.65;white-space:pre-wrap;margin:0 0 8px}',
      '.dspa-ov-full{white-space:pre-wrap;word-break:break-word;font:13px/1.7 var(--p-sans);background:var(--p-surface2);border:1px solid var(--p-line);border-radius:10px;padding:10px 12px;margin:8px 0 0;max-height:320px;overflow:auto}',
      '.dspa-feedback{display:flex;gap:8px;margin-top:12px}', '.dspa-feedback input{flex:1;min-width:0;border:1px solid var(--p-line2);border-radius:9px;padding:6px 9px;font:13px var(--p-sans);min-height:34px;background:#fff}', '@media (max-width:640px){.dspa-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}',
'.dspa-root .dspa-app{max-width:100%;width:100%;margin:0;min-height:100%;display:flex;flex-direction:column}',
'.dspa-topbar{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 22px 6px;flex-wrap:wrap}',
'.dspa-tabs{display:flex;flex-wrap:wrap;gap:2px;padding:0 22px;border-bottom:1px solid var(--p-line);align-items:center}',
'.dspa-stage{flex:1;padding:14px 22px 20px;min-height:0}',
'.dspa-split{display:flex;align-items:stretch;gap:0;height:calc(100vh - 172px);min-height:460px;width:100%;--dspa-read:1040px}',
// 对话页：像原生会话一样撑满面板，输入框贴在底部
'.dspa-app-chat{height:100%;min-height:0}',
'.dspa-app-chat .dspa-stage{display:flex;flex-direction:column;min-height:0;overflow:hidden;padding-bottom:0;flex:1 1 auto}',
'.dspa-app-chat .dspa-split{flex:1 1 auto;height:auto;min-height:0}',
'.dspa-chat-pane{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;min-height:0;overflow:hidden}',
'.dspa-rail{flex:1 1 auto;width:100%;min-width:0;height:100%;overflow-y:auto;border-radius:16px}',
'.dspa-rail-wrap{flex:0 0 auto}',
'.dspa-resizer{flex:0 0 16px;display:flex;align-items:center;justify-content:center;cursor:col-resize;touch-action:none;user-select:none;position:relative}',
'.dspa-resizer::after{content:"";position:absolute;top:10px;bottom:10px;left:50%;width:1px;transform:translateX(-50%);background:var(--p-line)}',
'.dspa-resizer::before{content:"";position:relative;z-index:1;width:4px;height:36px;border-radius:2px;background:var(--p-accent);opacity:0;transition:opacity .12s}',
'.dspa-resizer:hover::before,.dspa-resizer.active::before{opacity:.85}',
'.dspa-resizer:focus-visible{outline:2px solid var(--p-accent);outline-offset:-4px;border-radius:6px}',
'.dspa-chat-scroll{flex:1;min-height:0;overflow-y:auto;padding:24px 16px 12px;display:flex;flex-direction:column;scrollbar-gutter:stable}',
'.dspa-chat-col{width:100%;max-width:var(--dspa-read);margin:0 auto;display:flex;flex-direction:column;min-height:0;flex:1 1 auto}',
'.dspa-model-wrap{position:relative;display:inline-flex;min-width:0}',
'.dspa-model-chip-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
'.dspa-model-chip-effort{color:var(--p-muted);font-size:12px;flex:none}',
'.dspa-model-chip[aria-expanded="true"] .dspa-model-chev{transform:rotate(180deg)}',
'.dspa-model-chip{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--p-muted);background:transparent;border:0;border-radius:8px;padding:4px 8px;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;font-family:inherit;line-height:20px}',
'.dspa-model-chip:hover,.dspa-model-chip[aria-expanded="true"]{background:var(--p-surface2);color:var(--p-ink2)}',
'.dspa-model-pop{position:absolute;left:0;bottom:calc(100% + 8px);max-width:min(340px,calc(100vw - 48px));z-index:30;background:var(--p-surface);border:1px solid var(--p-line2);border-radius:12px;box-shadow:0 10px 30px -10px rgb(27 40 33 / .3);padding:10px;min-width:260px;display:flex;flex-direction:column;gap:8px}',
'.dspa-model-pop .dspa-model-group{font-size:11px;color:var(--p-muted);padding:2px 4px 0}',
'.dspa-model-pop .dspa-model-opt{appearance:none;border:0;background:transparent;border-radius:8px;padding:6px 8px;font:13px var(--p-sans);color:var(--p-ink);text-align:left;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:32px}',
'.dspa-model-pop .dspa-model-opt:hover{background:var(--p-surface2)}',
'.dspa-model-pop .dspa-model-opt.active{background:var(--p-accent-soft);color:var(--p-ink);font-weight:600}',
'.dspa-model-pop .dspa-model-opt small{font-size:11px;color:var(--p-muted);font-weight:400}',
'.dspa-model-pop .dspa-efforts{display:flex;flex-wrap:wrap;gap:6px}',
'.dspa-model-pop .dspa-effort{appearance:none;border:1px solid var(--p-line2);background:transparent;border-radius:999px;padding:3px 10px;font:12px var(--p-sans);color:var(--p-ink2);cursor:pointer}',
'.dspa-model-pop .dspa-effort.active{background:var(--p-accent);border-color:var(--p-accent);color:#fff}',
'.dspa-model-pop .dspa-model-hint{font-size:11px;color:var(--p-muted);margin:0}',
'.dspa-model-menu{position:absolute;right:0;bottom:calc(100% + 8px);z-index:40;min-width:min(250px,calc(100vw - 32px));max-width:min(320px,calc(100vw - 32px));background:var(--p-surface);border:1px solid var(--p-line);border-radius:14px;box-shadow:0 12px 32px -12px rgb(27 40 33 / .35);padding:5px;display:flex;flex-direction:column;gap:1px}',
'.dspa-model-menu .dspa-menu-cell{appearance:none;border:0;background:transparent;border-radius:9px;padding:8px 10px;min-height:40px;font:13px var(--p-sans);color:var(--p-ink);cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:12px;text-align:left;width:100%}',
'.dspa-model-menu .dspa-menu-cell:hover{background:var(--p-surface2)}',
'.dspa-model-menu .dspa-menu-cell-label{font-weight:500;flex:none}',
'.dspa-model-menu .dspa-menu-cell-val{color:var(--p-muted);font-size:12px;display:inline-flex;align-items:center;gap:4px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
'.dspa-model-menu .dspa-menu-chev{font-size:10px;color:var(--p-muted);flex:none}',
'.dspa-model-menu-head{display:flex;align-items:center;gap:6px;padding:4px 6px 6px;border-bottom:1px solid var(--p-line);margin-bottom:2px}',
'.dspa-model-menu-back{appearance:none;border:0;background:transparent;border-radius:7px;width:26px;height:26px;font-size:14px;color:var(--p-ink2);cursor:pointer;flex:none}',
'.dspa-model-menu-back:hover{background:var(--p-surface2)}',
'.dspa-model-menu-title{font-size:12px;font-weight:600;color:var(--p-ink2)}',
'.dspa-model-menu .dspa-menu-opt{appearance:none;border:0;background:transparent;border-radius:9px;padding:8px 10px;min-height:38px;font:13px var(--p-sans);color:var(--p-ink);cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px;text-align:left;width:100%}',
'.dspa-model-menu .dspa-menu-opt:hover{background:var(--p-surface2)}',
'.dspa-model-menu .dspa-menu-opt.active{background:var(--p-accent-soft);font-weight:600}',
'.dspa-model-menu .dspa-menu-opt small{font-size:11px;color:var(--p-accent);font-weight:600}',
'.dspa-model-menu .dspa-menu-empty{font-size:12px;color:var(--p-muted);padding:10px;margin:0}',
'.dspa-composer-wrap{width:100%;max-width:calc(var(--dspa-read) + 260px);display:flex;flex-direction:column;align-items:stretch;align-self:center}',
'.dspa-voice-btn{appearance:none;border:0;background:transparent;width:32px;height:32px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;color:var(--p-ink2);cursor:pointer;flex:none;padding:0}',
'.dspa-voice-btn:hover,.dspa-voice-btn[aria-pressed="true"]{background:var(--p-accent-soft);color:var(--p-accent)}',
'.dspa-voice-btn.recording{background:var(--p-accent);color:#fff}',
'.dspa-voice-status{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--p-accent);white-space:nowrap}',
'.dspa-voice-status i{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--p-accent)}',
'.dspa-composer-bar .right{display:flex;align-items:center;gap:8px;margin-left:auto}',

'.dspa-prov-row{display:flex;flex-wrap:wrap;gap:6px;padding:0 2px 2px}',
'.dspa-prov{appearance:none;border:1px solid var(--p-line2);background:transparent;border-radius:999px;padding:4px 12px;min-height:28px;font:12px var(--p-sans);color:var(--p-ink2);cursor:pointer}',
'.dspa-prov:hover{border-color:var(--p-ink2)}',
'.dspa-prov.active{background:var(--p-accent);border-color:var(--p-accent);color:#fff}',
'.dspa-dd{position:relative;display:inline-flex;min-width:0;max-width:100%}',
'.dspa-dd-trigger{display:inline-flex;align-items:center;justify-content:space-between;gap:8px;min-height:32px;max-width:100%;border:1px solid var(--p-line2);background:var(--p-surface);color:var(--p-ink);border-radius:9px;padding:4px 10px;font:13px var(--p-sans);cursor:pointer;text-align:left}',
'.dspa-dd-trigger:hover,.dspa-dd-trigger[aria-expanded="true"]{border-color:var(--p-accent);color:var(--p-accent)}',
'.dspa-dd-trigger:disabled{opacity:.5;cursor:default}',
'.dspa-dd-trigger span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
'.dspa-dd-caret{font-size:10px;color:var(--p-muted);flex:none}',
'.dspa-dd-menu{position:absolute;left:0;top:calc(100% + 6px);min-width:160px;max-width:min(300px,calc(100vw - 48px));max-height:260px;overflow-y:auto;z-index:45;background:var(--p-surface);border:1px solid var(--p-line2);border-radius:10px;box-shadow:0 12px 28px -12px rgb(27 40 33 / .35);padding:5px;display:flex;flex-direction:column;gap:2px}',
'.dspa-dd-opt{appearance:none;border:0;background:transparent;border-radius:7px;padding:6px 9px;min-height:30px;font:13px var(--p-sans);color:var(--p-ink);text-align:left;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px;white-space:nowrap}',
'.dspa-dd-opt:hover{background:var(--p-surface2)}',
'.dspa-dd-opt.active{background:var(--p-accent-soft);color:var(--p-ink);font-weight:600}',
'.dspa-dd-opt:disabled{opacity:.45;cursor:default}',
'.dspa-dd-check{font-size:12px;color:var(--p-accent)}',
'.dspa-stepper{display:inline-flex;align-items:center;border:1px solid var(--p-line2);border-radius:9px;background:#fff;overflow:hidden;flex:none}',
'.dspa-stepper button{appearance:none;border:0;background:transparent;width:28px;height:30px;font-size:16px;line-height:1;color:var(--p-ink2);cursor:pointer}',
'.dspa-stepper button:hover{background:var(--p-surface2);color:var(--p-accent)}',
'.dspa-stepper button:disabled{opacity:.35;cursor:default}',
'.dspa-stepper-val{min-width:44px;text-align:center;font:13px var(--p-sans);color:var(--p-ink);font-variant-numeric:tabular-nums}',
'.dspa-switchbtn{appearance:none;border:0;padding:0;position:relative;display:inline-flex;width:38px;height:22px;flex:none;border-radius:999px;background:var(--p-line2);cursor:pointer;transition:background .18s}',
'.dspa-switchbtn i{position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .18s;pointer-events:none}',
'.dspa-switchbtn[aria-checked="true"]{background:var(--p-green)}',
'.dspa-switchbtn[aria-checked="true"] i{transform:translateX(16px)}',
'.dspa-switchbtn:focus-visible{outline:2px solid var(--p-accent);outline-offset:2px}',
'.dspa-dt{position:relative;display:inline-flex}',
'.dspa-dt-pop{position:absolute;right:0;top:calc(100% + 6px);z-index:45;background:var(--p-surface);border:1px solid var(--p-line2);border-radius:12px;box-shadow:0 12px 30px -12px rgb(27 40 33 / .35);padding:10px;width:min(288px,calc(100vw - 48px));display:flex;flex-direction:column;gap:8px}',
'.dspa-dt-sec{font-size:11px;color:var(--p-muted);margin:0 0 4px}',
'.dspa-dt-chips{display:flex;flex-wrap:wrap;gap:5px}',
'.dspa-dt-chip{appearance:none;border:1px solid var(--p-line2);background:transparent;border-radius:999px;padding:3px 9px;min-height:26px;font:12px var(--p-sans);color:var(--p-ink2);cursor:pointer}',
'.dspa-dt-chip.active{background:var(--p-accent);border-color:var(--p-accent);color:#fff}',
'.dspa-dt-grid{display:grid;grid-template-columns:repeat(6,1fr);gap:4px;max-height:122px;overflow-y:auto;padding-right:2px}',
'.dspa-dt-cell{appearance:none;border:1px solid transparent;background:var(--p-surface2);border-radius:6px;min-height:26px;font:12px var(--p-sans);color:var(--p-ink2);cursor:pointer;font-variant-numeric:tabular-nums}',
'.dspa-dt-cell:hover{border-color:var(--p-line2)}',
'.dspa-dt-cell.active{background:var(--p-accent);color:#fff}',
'.dspa-dt-foot{display:flex;justify-content:space-between;align-items:center;gap:8px}',
'.dspa-dt-foot .dspa-dt-val{font-size:12px;color:var(--p-muted)}',
'.dspa-gate-defaults{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
'.dspa-gate-defaults .dspa-dd-trigger{min-width:110px}',
'.dspa-stream-row .dspa-dd{flex:none}',
'.dspa-flow{display:flex;flex-direction:column;gap:22px;padding:0 0 8px}',
'.dspa-turn{display:flex;flex-direction:column;gap:16px}',
'.dspa-turn-user{display:flex;flex-direction:column;align-items:flex-end;gap:5px}',
'.dspa-turn-user .bubble{max-width:min(calc(var(--dspa-read) * .702),82%);background:#e9e0cd;color:var(--p-ink);border-radius:18px;padding:10px 16px;font-size:14px;line-height:22px;white-space:pre-wrap;word-break:break-word}',
'.dspa-turn-time{font-size:11px;color:var(--p-muted)}',
'.dspa-turn-assistant{display:flex;flex-direction:column;gap:5px}',
'.dspa-answer{font-size:14px;line-height:26px;color:var(--p-ink);white-space:pre-wrap;word-break:break-word}',
'.dspa-answer p{margin:0 0 8px}',
'.dspa-turn-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;font-size:12px;color:var(--p-muted)}',
'.dspa-turn-meta .chip{display:inline-flex;align-items:center;gap:4px}',
'.dspa-turn-note{font-size:12px;color:var(--p-amber);background:var(--p-amber-soft);border-radius:8px;padding:5px 9px;align-self:flex-start}',
'.dspa-thinking{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--p-muted);padding:6px 2px}',
'.dspa-thinking .dots span{display:inline-block;width:5px;height:5px;border-radius:50%;background:var(--p-accent);margin-right:3px;animation:dspa-blink 1.2s infinite both}',
'.dspa-thinking .dots span:nth-child(2){animation-delay:.2s}.dspa-thinking .dots span:nth-child(3){animation-delay:.4s}',
'@keyframes dspa-blink{0%,80%,100%{opacity:.25}40%{opacity:1}}',
'.dspa-focus-form input{flex:1;min-width:0;border:1px solid var(--p-line2);background:#fff;border-radius:9px;padding:8px 10px;font:13px var(--p-sans);color:var(--p-ink);min-height:34px;outline:none}',
      '.dspa-focus-form input:focus{border-color:var(--p-accent);box-shadow:0 0 0 3px var(--p-accent-soft)}',
      '.dspa-composer{flex:none;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:8px 16px 10px;background:linear-gradient(180deg,rgba(245,241,232,0),var(--p-bg) 30%)}',
'.dspa-composer-inner{width:100%;max-width:calc(var(--dspa-read) + 260px);border:1px solid var(--p-line);background:var(--p-surface);border-radius:20px;padding:12px 14px 10px;display:flex;flex-direction:column;gap:8px;box-shadow:0 8px 24px -18px rgb(27 40 33 / .35)}',
'.dspa-composer-inner:focus-within{border-color:var(--p-line2)}',
'.dspa-composer-inner textarea{width:100%;border:0;outline:none;resize:none;background:transparent;font:15px/26px var(--p-sans);color:var(--p-ink);min-height:66px;max-height:220px;padding:4px 6px 0}',
'.dspa-composer-inner textarea::placeholder{color:var(--p-muted);opacity:.75}',
'.dspa-composer-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 2px}',
'.dspa-composer-bar .left,.dspa-composer-bar .right{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--p-muted);min-width:0}',
'.dspa-send{appearance:none;border:0;border-radius:999px;background:var(--p-accent);color:#fff;width:32px;height:32px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:none}',
'.dspa-send:disabled{opacity:.35;cursor:default}',
'.dspa-send.stop{background:var(--p-dark);color:var(--p-dark-text);width:auto;padding:0 12px;font-size:12px}',
'.dspa-empty-chat{flex:1 1 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px 0;text-align:center}',
'.dspa-empty-chat h2{margin:0;font:500 26px/1.35 var(--p-sans);color:var(--p-ink);letter-spacing:-.01em}',
'.dspa-empty-chat p{margin:0;font-size:13px;color:var(--p-muted)}',
'.dspa-quick{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:6px}',
'.dspa-quick button{appearance:none;border:1px solid var(--p-line);background:var(--p-surface);color:var(--p-ink2);border-radius:999px;padding:6px 14px;font-size:13px;cursor:pointer;min-height:32px}',
'.dspa-quick button:hover{border-color:var(--p-line2);background:var(--p-surface2)}',
'.dspa-quick button:disabled{opacity:.5;cursor:default}',
'.dspa-composer-dock{width:100%;max-width:calc(var(--dspa-read) + 260px);display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 6px 0;font-size:12px;color:var(--p-muted);min-width:0}',
'.dspa-dock-stats{display:flex;align-items:center;gap:12px;min-width:0;flex-wrap:wrap}',
'.dspa-dock-stat{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;font-variant-numeric:tabular-nums}',
'.dspa-context{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}',
'.dspa-context-track{display:inline-block;width:76px;height:5px;border-radius:999px;background:var(--p-line);overflow:hidden;flex:none}',
'.dspa-context-fill{display:block;height:100%;border-radius:999px;background:var(--p-accent);transition:width .2s ease}',
'.dspa-context-fill.warn{background:var(--p-amber)}',
      '.dspa-steps{display:flex;flex-direction:column;gap:4px;margin-bottom:2px}',
      '.dspa-step{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--p-muted);background:var(--p-surface2);border:1px solid var(--p-line);border-radius:8px;padding:4px 8px;min-width:0}',
      '.dspa-step-dot{width:6px;height:6px;border-radius:50%;background:var(--p-line2);flex:none}',
      '.dspa-step.done .dspa-step-dot{background:var(--p-green)}',
      '.dspa-step.err .dspa-step-dot{background:var(--p-accent)}',
      '.dspa-step-name{color:var(--p-ink2);flex:none;font-weight:600}',
      '.dspa-step-flag{flex:none}',
      '.dspa-step-args{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.8;min-width:0}',
      '.dspa-live .dspa-answer{opacity:.95}',
      '@media (max-width:640px){.dspa-composer-dock{gap:6px;flex-wrap:wrap}.dspa-dock-stats{gap:8px}.dspa-context-track{width:52px}.dspa-empty-chat h2{font-size:22px}.dspa-composer-bar{flex-wrap:wrap;row-gap:4px}.dspa-composer-bar .left{flex:1 1 100%;min-height:0}.dspa-composer-bar .left:empty{display:none}.dspa-composer-bar .right{margin-left:auto}.dspa-voice-status{white-space:normal;font-size:11px;line-height:1.4}.dspa-model-menu{min-width:min(240px,calc(100vw - 24px))}}',
      '@media (max-width:640px){.dspa-ov-profile,.dspa-ov-tiles{grid-template-columns:1fr}}',
'@media (max-width:980px){.dspa-app-chat{height:auto;min-height:100%}.dspa-app-chat .dspa-stage{overflow:visible}.dspa-split{flex-direction:column;height:auto;min-height:0}.dspa-chat-pane{height:64vh}.dspa-rail-wrap{width:auto!important;flex:1 1 auto!important;height:auto!important}.dspa-rail{width:auto!important;height:auto;max-height:none}.dspa-resizer{display:none}}',
      '.dspa-thinking .dots span{animation:none;opacity:.55}',
      '.dspa-thinking .dots span:nth-child(2){opacity:.8}',
      '.dspa-thinking .dots span:nth-child(3){opacity:1}',
      '@media (prefers-reduced-motion:reduce){.dspa-root *{transition:none!important;animation:none!important}}'
    ].join('')

    function pad2(n) { return (n < 10 ? '0' : '') + n }
    function nowMinutesOf(s) { const d = new Date(); return d.getHours() * 60 + d.getMinutes() }
    function inQuietOf(s) {
      const g = s.gateSettings, cur = nowMinutesOf(s), qs = g.quietStart * 60, qe = g.quietEnd * 60
      if (qs === qe) return false
      if (qs < qe) return cur >= qs && cur < qe
      return cur >= qs || cur < qe
    }
    function cooldownLeftOf(s) { if (!s.lastNowAt) return 0; return Math.max(0, Math.ceil(s.gateSettings.cooldownMin - Math.floor((Date.now() - s.lastNowAt) / 60000))) }
    function isExpiredOf(s, a) {
      if (a.state !== 'pending' || !a.expiresAt) return false
      const ts = Date.parse(a.expiresAt)
      return Number.isFinite(ts) && Date.now() >= ts
    }
    function pendingDecisionsOf(s) { return s.decisions.filter(d => d.status === 'open' || d.status === 'parked') }
    function memoryAsksOf(s) { return s.decisions.filter(d => d.status === 'gate') }
    function pendingApprovalsOf(s) { return s.approvals.filter(a => a.state === 'pending' && !isExpiredOf(s, a)) }
    function runningOf(s) { return s.tasks.filter(t => t.state === 'doing' && t.flag === 'run') }
    function humanOpenOf(s) { return s.tasks.filter(t => t.owner === 'human' && (t.status === 'open' || t.status === undefined) && t.state !== 'done') }
    function aiRunningOf(s) { return s.tasks.filter(t => t.owner !== 'human' && t.state === 'doing' && t.flag === 'run') }
    function aiVerifyOf(s) { return s.tasks.filter(t => t.owner !== 'human' && t.state === 'doing' && t.flag === 'done') }
    function verifyingOf(s) { return s.tasks.filter(t => t.state === 'doing' && t.flag === 'done') }
    function stalledOf(s) { return s.tasks.filter(t => t.state === 'doing' && t.flag === 'wait' && t.flagText !== '等你' && t.flagText !== '等外部' && t.flagText !== '到点复查') }
    function streamsOf(s) { return s.streams || [] }
    function streamNameOf(s, id) { const st = (s.streams || []).find(x => x.id === id); return st ? st.title : '' }
    function focusOf(s) { const now = new Date(); const today = now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()); if (!s.focus || s.focus.date !== today) return []; return s.focus.items || [] }
    function dueWaitOf(s) { return s.tasks.filter(t => t.state === 'doing' && t.flagText === '到点复查') }
    function recOptionOf(d) { return d.options.find(o => o.value === d.recommend) || d.options[0] }
    function badgeClass(flag) { return flag === 'wait' ? 'wait' : flag === 'done' ? 'done' : 'run' }

    const TIER_LABEL = { now: '立刻告知', inapp: '只放应用内', digest: '攒进摘要', suppress: '压掉' }
    const STATUS_LABEL = { delivered: '已告知', suppressed: '压掉了', deferred: '延后中', merged: '已合并' }
    const FILTERS = [['all', '全部'], ['delivered', '已告知'], ['suppressed', '已压掉'], ['deferred', '延后中'], ['merged', '已合并']]

    function PanelIcon({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M5 19V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v12' }),
        h('path', { d: 'M3 19h18M9 19v-5h6v5M9.5 9.5h5' }))
    }

    function Dropdown({ label, value, options, onChange, disabled, placeholder }) {
      const [open, setOpen] = useState(false)
      const ref = useRef(null)
      useEffect(() => {
        if (!open) return
        const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
        const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
        document.addEventListener('pointerdown', onDown, true)
        document.addEventListener('keydown', onKey)
        return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey) }
      }, [open])
      const opts = options || []
      const current = opts.find(o => o.value === value)
      return h('div', { ref, className: 'dspa-dd' },
        h('button', { type: 'button', className: 'dspa-dd-trigger', 'aria-haspopup': 'listbox', 'aria-expanded': open ? 'true' : 'false', 'aria-label': label, disabled: !!disabled, onClick: () => setOpen(v => !v) },
          h('span', null, current ? current.label : (placeholder || '请选择')),
          h('span', { className: 'dspa-dd-caret', 'aria-hidden': 'true' }, '▾')),
        open ? h('div', { className: 'dspa-dd-menu', role: 'listbox', 'aria-label': label },
          opts.map(o => h('button', { key: o.value, type: 'button', role: 'option', 'aria-selected': o.value === value ? 'true' : 'false', className: 'dspa-dd-opt' + (o.value === value ? ' active' : ''), disabled: !!o.disabled, onClick: () => { setOpen(false); if (o.value !== value) onChange(o.value) } },
            h('span', null, o.label),
            o.value === value ? h('span', { className: 'dspa-dd-check', 'aria-hidden': 'true' }, '✓') : null))) : null)
    }

    function NumberStepper({ label, value, min, max, onChange }) {
      const v = Number(value) || 0
      const set = (n) => { const x = Math.max(min, Math.min(max, n)); if (x !== v) onChange(x) }
      return h('span', { className: 'dspa-stepper', role: 'group', 'aria-label': label },
        h('button', { type: 'button', 'aria-label': (label || '') + '减一', disabled: v <= min, onClick: () => set(v - 1) }, '−'),
        h('span', { className: 'dspa-stepper-val', 'aria-live': 'polite' }, String(v)),
        h('button', { type: 'button', 'aria-label': (label || '') + '加一', disabled: v >= max, onClick: () => set(v + 1) }, '+'))
    }

    function DateTimeField({ label, value, onChange }) {
      const [open, setOpen] = useState(false)
      const ref = useRef(null)
      const parse = (raw) => {
        if (!raw) return null
        const d = new Date(raw)
        return Number.isFinite(d.getTime()) ? d : null
      }
      const cur = parse(value)
      const [day, setDay] = useState(() => { const d = cur || new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() })
      const [hour, setHour] = useState(() => (cur || new Date()).getHours())
      const [minute, setMinute] = useState(() => { const m = (cur || new Date()).getMinutes(); return Math.min(55, Math.floor(m / 5) * 5) })
      useEffect(() => {
        if (!open) return
        const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
        const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
        document.addEventListener('pointerdown', onDown, true)
        document.addEventListener('keydown', onKey)
        return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey) }
      }, [open])
      const fmt = (d) => (d.getMonth() + 1) + '\u6708' + d.getDate() + '\u65e5 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
      const openIt = () => {
        const basis = parse(value) || new Date(Date.now() + 3600 * 1000)
        setDay(new Date(basis.getFullYear(), basis.getMonth(), basis.getDate()).getTime())
        setHour(basis.getHours())
        setMinute(Math.min(55, Math.floor(basis.getMinutes() / 5) * 5))
        setOpen(v => !v)
      }
      const now = new Date()
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
      const dayList = []
      for (let i = 0; i < 7; i++) dayList.push(today + i * 86400000)
      const dayLabel = (t) => {
        const diff = Math.round((t - today) / 86400000)
        if (diff === 0) return '\u4eca\u5929'
        if (diff === 1) return '\u660e\u5929'
        if (diff === 2) return '\u540e\u5929'
        const d = new Date(t)
        return (d.getMonth() + 1) + '/' + d.getDate()
      }
      const commit = () => {
        const d = new Date(day); d.setHours(hour, minute, 0, 0)
        onChange(d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()))
        setOpen(false)
      }
      const sel = new Date(day); sel.setHours(hour, minute, 0, 0)
      return h('div', { ref, className: 'dspa-dt' },
        h('button', { type: 'button', className: 'dspa-dd-trigger', 'aria-haspopup': 'dialog', 'aria-expanded': open ? 'true' : 'false', 'aria-label': label, onClick: openIt },
          h('span', null, cur ? fmt(cur) : '\u9009\u62e9\u65f6\u95f4'),
          h('span', { className: 'dspa-dd-caret', 'aria-hidden': 'true' }, '\u25be')),
        open ? h('div', { className: 'dspa-dt-pop', role: 'dialog', 'aria-label': label },
          h('div', null, h('div', { className: 'dspa-dt-sec' }, '\u65e5\u671f'),
            h('div', { className: 'dspa-dt-chips' }, dayList.map(t => h('button', { key: t, type: 'button', className: 'dspa-dt-chip' + (t === day ? ' active' : ''), 'aria-pressed': t === day ? 'true' : 'false', onClick: () => setDay(t) }, dayLabel(t))))),
          h('div', null, h('div', { className: 'dspa-dt-sec' }, '\u5c0f\u65f6'),
            h('div', { className: 'dspa-dt-grid' }, Array.from({ length: 24 }, (_, i) => h('button', { key: i, type: 'button', className: 'dspa-dt-cell' + (i === hour ? ' active' : ''), 'aria-pressed': i === hour ? 'true' : 'false', onClick: () => setHour(i) }, pad2(i))))),
          h('div', null, h('div', { className: 'dspa-dt-sec' }, '\u5206\u949f'),
            h('div', { className: 'dspa-dt-chips' }, [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map(m => h('button', { key: m, type: 'button', className: 'dspa-dt-chip' + (m === minute ? ' active' : ''), 'aria-pressed': m === minute ? 'true' : 'false', onClick: () => setMinute(m) }, pad2(m))))),
          h('div', { className: 'dspa-dt-foot' },
            h('span', { className: 'dspa-dt-val' }, '\u9009\uff1a' + fmt(sel)),
            h('span', { style: { display: 'inline-flex', gap: '6px' } },
              h('button', { type: 'button', className: 'dspa-btn small', onClick: () => { onChange(''); setOpen(false) } }, '\u6e05\u9664'),
              h('button', { type: 'button', className: 'dspa-btn primary small', onClick: commit }, '\u786e\u5b9a')))) : null)
    }

    const ctxRef = { current: null }

    const STATUS_TAB_ID = 'dsh-personal-agent-status'
    const STATUS_KIND = 'personal-agent-status'
    function SecretaryStatusTab(props) {
      const [st, setSt] = useState(null)
      const [err, setErr] = useState('')
      const [busy, setBusy] = useState('')
      const load = async () => {
        try {
          const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'state' }) })
          const body = await res.json()
          if (body && body.state) { setSt(body.state); setErr('') } else { setErr('读不到任务状态') }
        } catch (error) { setErr(String((error && error.message) || error)) }
      }
      useEffect(() => { let alive = true; const tick = async () => { if (alive) await load() }; tick(); const t = setInterval(tick, 4000); return () => { alive = false; clearInterval(t) } }, [])
      const act = async (action, payload) => {
        setBusy(payload.id || 'x')
        try {
          const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...payload }) })
          const body = await res.json()
          if (body && body.state) setSt(body.state)
          if (!body || body.ok === false) setErr((body && body.error) || '操作没成功')
        } catch (error) { setErr(String((error && error.message) || error)) } finally { setBusy('') }
      }
      const box = { padding: '12px', font: '13px/1.5 var(--p-sans, sans-serif)', color: 'var(--p-ink, #1b2821)' }
      const sec = { marginTop: '14px' }
      const title = { margin: '0 0 6px', fontSize: '12px', fontWeight: 600, color: 'var(--p-muted, #46544b)' }
      const card = { border: '1px solid var(--p-line, #d9d2c1)', borderRadius: '10px', padding: '8px 10px', marginBottom: '8px', background: 'var(--p-surface, #fffdf8)' }
      const sub = { color: 'var(--p-muted, #46544b)', marginTop: '2px' }
      const empty = { margin: 0, color: 'var(--p-muted, #46544b)' }
      const btn = { border: '1px solid var(--p-line2, #b8b09b)', background: 'transparent', borderRadius: '7px', padding: '4px 9px', marginRight: '6px', marginTop: '4px', cursor: 'pointer', font: '12px var(--p-sans, sans-serif)', color: 'inherit' }
      const btnP = { ...btn, background: 'var(--p-accent, #a83a21)', color: '#fff', borderColor: 'transparent' }
      if (!st) return h('div', { style: box, 'aria-label': '秘书任务状态' }, h('div', { style: { ...title, fontSize: '13px' } }, '任务状态'), err ? h('p', { style: { color: '#a83a21' } }, err) : h('p', { style: empty }, '正在读取…'))
      const tasks = st.tasks || []
      const humans = tasks.filter(t => t.owner === 'human' && t.status === 'open')
      const approvals = (st.approvals || []).filter(a => a.state === 'pending')
      const aiRun = tasks.filter(t => t.owner !== 'human' && t.state === 'doing' && t.flag === 'run')
      const aiVer = tasks.filter(t => t.owner !== 'human' && t.state === 'doing' && t.flag === 'done')
      const optBtn = (t, o) => h('button', { key: o.value, type: 'button', disabled: !!busy, style: o.value === t.recommend ? btnP : btn, onClick: () => act('humanAnswer', { id: t.id, value: o.value }) }, o.label)
      const humanCard = (t) => {
        const opts = (t.options && t.options.length) ? t.options : [{ value: 'ok', label: '知道了' }]
        return h('div', { key: t.id, style: card },
          h('div', { style: { fontWeight: 600 } }, t.title),
          t.detail ? h('div', { style: sub }, t.detail) : null,
          t.reason && t.reason !== t.detail ? h('div', { style: sub }, '理由：' + t.reason) : null,
          h('div', null, opts.map(o => optBtn(t, o))))
      }
      const approvalCard = (a) => h('div', { key: a.id, style: card },
        h('div', { style: { fontWeight: 600 } }, a.title),
        h('div', { style: sub }, '会改变外部或他人可见状态，需要你点头'),
        h('div', null, h('button', { type: 'button', disabled: !!busy, style: btn, onClick: () => act('reject', { id: a.id }) }, '驳回')))
      const runCard = (t) => h('div', { key: t.id, style: card }, h('div', { style: { fontWeight: 600 } }, t.title), h('div', { style: sub }, t.currentActivity || t.sub || ''))
      const verifyCard = (t) => h('div', { key: t.id, style: card },
        h('div', { style: { fontWeight: 600 } }, t.title),
        h('div', { style: sub }, t.sub || '做完了，等你点头'),
        h('div', null, h('button', { type: 'button', disabled: !!busy, style: btnP, onClick: () => act('acceptTask', { id: t.id }) }, '验收通过')))
      return h('div', { style: box, 'aria-label': '秘书任务状态' },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, h('strong', { style: { fontSize: '13px' } }, '任务状态'), h('button', { type: 'button', style: btn, onClick: load }, '刷新')),
        err ? h('p', { style: { color: '#a83a21' } }, err) : null,
        h('section', { style: sec }, h('h3', { style: title }, '等你处理（' + (humans.length + approvals.length) + '）'), (humans.length + approvals.length) === 0 ? h('p', { style: empty }, '现在没有要你决定的事。') : null, humans.map(humanCard), approvals.map(approvalCard)),
        h('section', { style: sec }, h('h3', { style: title }, 'AI 正在做（' + aiRun.length + '）'), aiRun.length === 0 ? h('p', { style: empty }, '现在没有在跑的事。') : null, aiRun.map(runCard)),
        h('section', { style: sec }, h('h3', { style: title }, '等你验收（' + aiVer.length + '）'), aiVer.length === 0 ? h('p', { style: empty }, '没有等你验收的东西。') : null, aiVer.map(verifyCard)))
    }
    function App() {
      const [state, setState] = useState(null)
      const [loadError, setLoadError] = useState(null)
      const [tab, setTab] = useState('chat')
      const [toast, setToast] = useState('')
      const [secretarySid, setSecretarySid] = useState('')
      const [chatData, setChatData] = useState({ messages: [], running: false, usage: null, model: null, streamText: '', title: '' })
      const [sending, setSending] = useState(false)
      const toastTimer = useRef(null)
      const [input, setInput] = useState('')
      const [busy, setBusy] = useState(false)
      const [selectedTask, setSelectedTask] = useState('')
      const [editingMemId, setEditingMemId] = useState(null)
      const [railOpen, setRailOpen] = useState({})
      const [gateFilter, setGateFilter] = useState('all')
      const [override, setOverride] = useState(false)
      const [newMem, setNewMem] = useState('')
      const [schedules, setSchedules] = useState({ loading: false, items: [], error: null })
      const [wsInput, setWsInput] = useState('')
      const [modelOpts, setModelOpts] = useState(null)
      const [msForm, setMsForm] = useState({ provider: '', model: '', reasoningEffort: '', preset: '' })
      const [nowTick, setNowTick] = useState(Date.now())
      const [ovState, setOvState] = useState({ loading: false, items: [], summary: null, error: null, category: '', query: '', readUri: '', readText: '', hasMore: false })
      const [insight, setInsight] = useState(null)
      const [insightErr, setInsightErr] = useState(null)
      const [focusInput, setFocusInput] = useState('')
      const [streamEdit, setStreamEdit] = useState(null) // { id, title, goal, next }
      const [taskFilter, setTaskFilter] = useState('all')
      const [waitForm, setWaitForm] = useState({ id: '', text: '', at: '' })
      const [showModelPop, setShowModelPop] = useState(false)
      const [modelPane, setModelPane] = useState('root')
      const [voiceState, setVoiceState] = useState('idle')
      const [voiceError, setVoiceError] = useState('')
      const voiceRecRef = useRef(null)
      const modelHoldUntil = useRef(0)
      const modelPopRef = useRef(null)
      const chatEnd = useRef(null)
      const splitRef = useRef(null)
      const [railW, setRailW] = useState(() => { try { const v = Number(localStorage.getItem('dspa-rail-w')); return v >= 300 && v <= 1200 ? v : 420 } catch { return 420 } })
      const railWRef = useRef(railW); railWRef.current = railW
      const [drag, setDrag] = useState(false)

      const showToast = (text) => {
        setToast(text)
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast(''), 2400)
      }
      const api = async (action, payload) => {
        const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...(payload || {}) }) })
        const body = await res.json().catch(() => null)
        if (!res.ok || !body || body.ok === false) throw new Error(body && body.error ? body.error : 'HTTP ' + res.status)
        if (body.state) setState(body.state)
        return body
      }
      const refreshChat = async () => { try { const r = await api('chatHistory'); if (r && r.ok) setChatData((prev) => ({ messages: r.messages || [], running: !!r.running, usage: r.usage || null, metrics: r.metrics || null, model: Date.now() < modelHoldUntil.current && prev.model ? prev.model : (r.model || null), streamText: r.streamText || '', title: r.title || '' })) } catch (error) { /* transient poll errors are ignored */ } }
      const run = async (action, payload, okText) => {
        try { const r = await api(action, payload); if (okText) showToast(okText); return r } catch (error) { showToast('没成功：' + (error.message || String(error))); return null }
      }

      useEffect(() => {
        let alive = true
        api('state').then((body) => { if (alive) { setState(body.state); setSecretarySid(body.secretarySessionId || (body.state && body.state.secretarySessionId) || ''); setTab(body.state.activeTab || 'chat') } })
          .catch((error) => { if (alive) setLoadError(error.message || String(error)) })
        refreshChat()
        try { const right = ctxRef.current && typeof ctxRef.current.get === 'function' ? ctxRef.current.get('sidebarRight') : null; if (right && typeof right.openTab === 'function') right.openTab(STATUS_KIND) } catch (error) { /* sidebar optional */ }
        return () => { alive = false }
      }, [])
      useEffect(() => {
        if (!showModelPop) return
        const onDown = (e) => { const root = modelPopRef.current; if (root && !root.contains(e.target)) setShowModelPop(false) }
        const onKey = (e) => { if (e.key === 'Escape') setShowModelPop(false) }
        document.addEventListener('pointerdown', onDown, true)
        document.addEventListener('keydown', onKey)
        return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey) }
      }, [showModelPop])
      useEffect(() => { if (tab !== 'chat') return; const ta = document.querySelector('.dspa-composer-inner textarea'); if (ta && !ta.value) ta.style.height = '66px'; }, [tab])
      useEffect(() => { if (tab !== 'chat') return; const scroll = () => { const sc = document.querySelector('.dspa-chat-scroll'); if (sc) sc.scrollTop = sc.scrollHeight; else if (chatEnd.current) chatEnd.current.scrollIntoView({ block: 'end' }) }; scroll(); const raf = requestAnimationFrame(scroll); return () => cancelAnimationFrame(raf) }, [tab, chatData.messages && chatData.messages.length, chatData.running, chatData.streamText, sending])
      useEffect(() => { if (state && !insight && !insightErr) loadInsight() }, [state !== null])
      useEffect(() => { const t = setInterval(() => setNowTick(Date.now()), 30000); return () => clearInterval(t) }, [])
      const hasRunning = !!(state && state.tasks && state.tasks.some(t => t.state === 'doing' && (t.flag === 'run' || t.flagText === '等外部' || t.waitAt)))
      useEffect(() => {
        if (!hasRunning) return
        const timer = setInterval(() => { api('state').catch(() => {}) }, 3000)
        return () => clearInterval(timer)
      }, [hasRunning])
      useEffect(() => {
        const interval = chatData.running || sending || tab === 'chat' ? 1200 : 4000
        const timer = setInterval(() => { if (tab === 'chat' || chatData.running) refreshChat() }, interval)
        return () => clearInterval(timer)
      }, [tab, chatData.running, sending])

      if (loadError) return h('div', { className: 'dspa-root' }, h('style', null, CSS), h('div', { className: 'dspa-loading' }, '加载失败：' + loadError + '。刷新页面再试一次。'))
      if (!state) return h('div', { className: 'dspa-root' }, h('style', null, CSS), h('div', { className: 'dspa-loading' }, '正在打开…'))

      const g = state.gateSettings
      const quiet = inQuietOf(state)
      const overDaily = (state.nowDelivered || 0) >= g.dailyLimit
      const heldByGate = (quiet || overDaily) && !override
      const cooldownLeft = cooldownLeftOf(state)
      const pend = pendingDecisionsOf(state)
      const memAsks = memoryAsksOf(state)
      const activeAppr = pendingApprovalsOf(state)
      const verifying = verifyingOf(state)
      const running = runningOf(state)
      const stalled = stalledOf(state)
      const streams = streamsOf(state)
      const focusList = focusOf(state)
      const dueWait = dueWaitOf(state)
      const deciding = pend.length + memAsks.length + activeAppr.length
      const nowD = new Date(nowTick)
      const nowLabel = '今天 ' + pad2(nowD.getHours()) + ':' + pad2(nowD.getMinutes())

      const loadInsight = async () => {
        try { const r = await api('insight', {}); setInsight(r.insight); setInsightErr(r.error || null) } catch (error) { setInsightErr(error.message || String(error)) }
      }
      const loadOv = async ({ query = ovState.query, category = ovState.category, offset = 0 } = {}) => {
        setOvState((s) => ({ ...s, loading: true, error: null, query, category, readUri: '', readText: '' }))
        try {
          const body = await api(query ? 'ovSearch' : 'ovMemories', query ? { query } : { category, offset, limit: 60 })
          const summary = ovState.summary || (await api('ovSummary').catch(() => null))?.summary || null
          if (!body.ok) setOvState((s) => ({ ...s, loading: false, items: [], error: body.error || '读不到 OpenViking', summary }))
          else setOvState((s) => ({ ...s, loading: false, items: offset ? (s.items || []).concat(body.items.map(x => ({ ...x, category }))) : body.items.map(x => ({ ...x, category })), hasMore: !!body.hasMore, error: null, summary }))
        } catch (error) { setOvState((s) => ({ ...s, loading: false, items: [], error: error.message || String(error) })) }
      }
      const loadOvRead = async (uri) => {
        if (ovState.readUri === uri) { setOvState((s) => ({ ...s, readUri: '', readText: '' })); return }
        try { const body = await api('ovRead', { uri }); if (body.ok) setOvState((s) => ({ ...s, readUri: uri, readText: body.text })); else showToast('读不到全文：' + (body.error || '')) } catch (error) { showToast('读不到全文：' + (error.message || String(error))) }
      }
      const loadSchedules = async () => {
        setSchedules((s) => ({ ...s, loading: true, error: null }))
        try { const r = await api('scheduleList'); setSchedules({ loading: false, items: r.ok ? r.items : [], error: r.ok ? null : (r.error || '读不到 DSH 日程') }) } catch (error) { setSchedules({ loading: false, items: [], error: error.message || String(error) }) }
      }
      const loadModelOpts = async () => {
        try { const r = await api('modelOptions'); setModelOpts(r); setMsForm({ provider: r.current.provider, model: r.current.model, reasoningEffort: r.current.reasoningEffort || '', preset: r.current.preset }) } catch (error) { setModelOpts({ ok: false, error: error.message || String(error), providers: [], models: [], efforts: [], presets: [], current: {} }) }
      }
      const saveModelSettings = async () => {
        const provider = msForm.provider || (modelOpts && modelOpts.current && modelOpts.current.provider) || 'codebuddy'; const r = await api('settings', { modelSettings: { ...msForm, provider } })
        if (r.ok) { showToast('助理默认模型设置已保存：' + msForm.provider + ' / ' + msForm.model + ' / ' + (msForm.reasoningEffort || '默认') + ' / ' + msForm.preset + '；下一条消息和新 Worker 生效'); setModelOpts(null) } else showToast('没保存成功：' + (r.error || ''))
      }
      const saveWorkspace = async () => { const w = wsInput.trim(); if (!w) return; const r = await api('settings', { workspace: w }); if (r.ok) { showToast('工作区已保存：' + w); setWsInput('') } else showToast('没保存成功：' + (r.error || '')) }
      const openStatusTab = () => {
        try { const right = ctxRef.current && typeof ctxRef.current.get === 'function' ? ctxRef.current.get('sidebarRight') : null; if (right && typeof right.openTab === 'function') right.openTab(STATUS_KIND) } catch (error) { /* sidebar optional */ }
      }
      const switchTab = (next) => { setTab(next); api('tab', { tab: next }).catch(() => {}); if (next === 'chat') { openStatusTab(); refreshChat() }  if (next === 'activity') loadInsight(); if (next === 'memory' && !ovState.items.length && !ovState.loading && !ovState.error) loadOv({ query: '', category: '', offset: 0 }); if (next === 'routines') loadSchedules(); if (next === 'gate') loadModelOpts() }

      const decide = async (d, value) => {
        const label = (d.options.find(o => o.value === value) || { label: value }).label
        setRailOpen((m) => { const n = { ...m }; delete n[d.id]; return n })
        await run('decide', { id: d.id, value }, '已按「' + label + '」办了')
      }
      const accept = async (t) => { await run('acceptTask', { id: t.id }, '已验收：' + t.title) }
      const openSession = (sessionId) => {
        try {
          const ui = ctxRef.current
          let ws = null
          try { ws = ui && typeof ui.get === 'function' ? ui.get('uiWorkspace') : null } catch {}
          if (ws && typeof ws.openSession === 'function') { ws.openSession(sessionId); return }
        } catch (error) { /* fall through to toast */ }
        showToast('暂时无法直接跳转，可在左侧会话列表里找到这个任务')
      }

      const railCard = (d) => {
        const opened = !!railOpen[d.id]
        const ro = recOptionOf(d)
        const acts = []
        if (d.memCandidateId) {
          acts.push(h('button', { key: 'always', className: 'dspa-btn primary small', onClick: () => decide(d, 'always') }, '以后都这样'))
          acts.push(h('button', { key: 'once', className: 'dspa-btn small', onClick: () => decide(d, 'once') }, '只是这次'))
        } else if (!opened) {
          acts.push(h('button', { key: 'rec', className: 'dspa-btn primary small', onClick: () => decide(d, ro.value) }, '按建议办'))
          acts.push(h('button', { key: 'open', className: 'dspa-btn small', onClick: () => setRailOpen((m) => ({ ...m, [d.id]: true })) }, '展开'))
        } else {
          acts.push(h('button', { key: 'rec', className: 'dspa-btn primary small', onClick: () => decide(d, ro.value) }, '按建议办（' + ro.label + '）'))
          d.options.forEach((o) => { if (o.value !== ro.value) acts.push(h('button', { key: 'opt-' + o.value, className: 'dspa-btn small', onClick: () => decide(d, o.value) }, o.label)) })
          if (d.status !== 'parked') acts.push(h('button', { key: 'park', className: 'dspa-btn small', onClick: () => run('park', { id: d.id }, '已搁置，留在右侧状态屏') }, '先搁着'))
          acts.push(h('button', { key: 'fold', className: 'dspa-btn small', onClick: () => setRailOpen((m) => ({ ...m, [d.id]: false })) }, '收起'))
        }
        return h('div', { key: d.id, className: 'dspa-rail-card ask compact' + (d.status === 'parked' ? ' parked' : '') },
          h('div', { className: 'dspa-rail-row' },
            h('h3', null, d.title),
            h('span', { className: 'dspa-badge ' + (d.status === 'parked' ? 'done' : 'wait') }, d.status === 'parked' ? '已搁置' : (d.memCandidateId ? '等你确认' : '待你决定'))),
          d.memCandidateId ? h('p', { className: 'rec-line' }, d.from) : null,
          !opened && !d.memCandidateId ? h('p', { className: 'rec-line' }, '建议 ' + ro.label + ' · ' + (d.deadline ? '最晚 ' + d.deadline : '不急')) : null,
          opened && !d.memCandidateId ? h(React.Fragment, null,
            d.from ? h('p', null, d.from) : null,
            h('p', null, d.desc),
            h('p', { className: 'rec' }, '我的建议：' + ro.label + ' — ' + d.reason),
            d.deadline ? h('p', { className: 'due' }, '最晚 ' + d.deadline + ' 要定。') : null,
            d.onNoReply ? h('p', { className: 'due' }, '你不回：' + d.onNoReply + ((d.reminded || 0) > 0 ? '（已提醒 ' + d.reminded + ' 次）' : '（还没提醒过）')) : null
          ) : null,
          h('div', { className: 'dspa-actions' }, acts))
      }

      const humanAnswer = async (t, value) => { await run('humanAnswer', { id: t.id, value }, '已回复：' + t.title) }
      const rail = () => {
        const humans = humanOpenOf(state)
        const aiRun = aiRunningOf(state)
        const aiVer = aiVerifyOf(state)
        const humanItems = humans.map((t) => h('div', { key: t.id, className: 'dspa-rail-card compact ask' },
          h('div', { className: 'dspa-rail-row' }, h('h3', null, t.title), h('span', { className: 'dspa-badge wait' }, t.kind === 'suggestion' ? '建议' : '派给你的')),
          t.detail ? h('p', { className: 'rec-line' }, t.detail) : null,
          t.reason && t.reason !== t.detail ? h('p', { className: 'rec-line' }, '理由：' + t.reason) : null,
          h('div', { className: 'dspa-actions' }, (t.options && t.options.length ? t.options : [{ value: 'ok', label: '知道了' }]).map((o) => h('button', { key: o.value, type: 'button', className: 'dspa-btn small' + (o.value === t.recommend ? ' primary' : ''), onClick: () => humanAnswer(t, o.value) }, o.label)))))
        const runningItems = aiRun.map((t) => h('button', { key: t.id, type: 'button', className: 'dspa-rail-rowitem', onClick: () => { setSelectedTask(t.id); switchTab('tasks') } },
          h('i', { className: 'dspa-dot' }), h('span', { className: 'dspa-ri-text' }, h('strong', null, t.title), h('small', null, t.currentActivity || t.sub || (t.detail || '').split('。')[0]))))
        const approvalItems = activeAppr.filter(a => a.state === 'pending').map((a) => h('div', { key: a.id, className: 'dspa-rail-card ask compact' },
          h('div', { className: 'dspa-rail-row' }, h('h3', null, a.title), h('span', { className: 'dspa-badge wait' }, '待你审批')),
          h('p', { className: 'rec-line' }, '会改变外部或他人可见状态，需要你点头 · ' + (a.expires || '') + '前有效'),
          h('div', { className: 'dspa-actions' }, h('button', { type: 'button', className: 'dspa-btn primary small', onClick: () => switchTab('approvals') }, '看内容并批准'), h('button', { type: 'button', className: 'dspa-btn small', onClick: () => run('reject', { id: a.id }, '已驳回') }, '驳回'))))
        const stalledItems = stalled.map((t) => h('div', { key: t.id, className: 'dspa-rail-card compact stalled' },
          h('div', { className: 'dspa-rail-row' }, h('h3', null, t.title), h('span', { className: 'dspa-badge wait' }, t.flagText || '卡住了')),
          h('p', { className: 'rec-line' }, t.error || t.sub || t.flagText || 'Worker 没能正常做完'),
          h('div', { className: 'dspa-actions' },
            h('button', { type: 'button', className: 'dspa-btn primary small', onClick: () => run('rerunTask', { id: t.id }, '已重新执行') }, '重新执行'),
            h('button', { type: 'button', className: 'dspa-btn small', onClick: () => { setSelectedTask(t.id); switchTab('tasks') } }, '看详情'),
            h('button', { type: 'button', className: 'dspa-btn small', onClick: () => run('shelveTask', { id: t.id }, '已搁置') }, '先搁置'))))
        const verifyItems = aiVer.map((t) => h('div', { key: t.id, className: 'dspa-rail-card compact verify' },
          h('div', { className: 'dspa-rail-row' }, h('h3', null, t.title), h('span', { className: 'dspa-badge done' }, '待你验收')),
          h('p', { className: 'rec-line' }, t.sub || '做完了，等你点头'),
          h('div', { className: 'dspa-actions' },
            h('button', { type: 'button', className: 'dspa-btn primary small', onClick: () => accept(t) }, '验收通过'),
            h('button', { type: 'button', className: 'dspa-btn small', onClick: () => { setSelectedTask(t.id); switchTab('tasks') } }, '看详情'))))
        return h('aside', { className: 'dspa-panel dspa-rail', 'aria-label': '旁侧状态屏' },
          h('div', { key: 'head', className: 'dspa-rail-head' }, h('h2', null, '任务状态'), h('p', null, '等你处理、AI 正在做、等你验收')),
          h('div', { key: 'sec-human', className: 'dspa-rail-sec' }, h('span', { className: 'dspa-rail-sec-title' }, '等你处理'), h('span', { className: 'dspa-rail-sec-count' }, (humans.length + approvalItems.length) + ' 项')),
          humans.length === 0 && approvalItems.length === 0 ? h('p', { key: 'human-empty', className: 'dspa-rail-empty' }, '现在没有要你决定的事。') : h(React.Fragment, { key: 'human-list' }, humanItems, approvalItems),
          h('div', { key: 'sec-run', className: 'dspa-rail-sec' }, h('span', { className: 'dspa-rail-sec-title' }, 'AI 正在做'), h('span', { className: 'dspa-rail-sec-count' }, aiRun.length + ' 项')),
          aiRun.length === 0 ? h('p', { key: 'run-empty', className: 'dspa-rail-empty' }, '现在没有在跑的事。') : h(React.Fragment, { key: 'run-list' }, runningItems),
          h('div', { key: 'sec-stalled', className: 'dspa-rail-sec' }, h('span', { className: 'dspa-rail-sec-title' }, '卡住了'), h('span', { className: 'dspa-rail-sec-count' }, stalled.length + ' 件')),
          stalled.length === 0 ? h('p', { key: 'stalled-empty', className: 'dspa-rail-empty' }, '没有卡住的任务。') : h(React.Fragment, { key: 'stalled-list' }, stalledItems),
          h('div', { key: 'sec-verify', className: 'dspa-rail-sec' }, h('span', { className: 'dspa-rail-sec-title' }, '等你验收'), h('span', { className: 'dspa-rail-sec-count' }, aiVer.length + ' 项')),
          aiVer.length === 0 ? h('p', { key: 'verify-empty', className: 'dspa-rail-empty' }, '没有等你验收的东西。') : h(React.Fragment, { key: 'verify-list' }, verifyItems))
      }
      const fmtTime = (ts) => { if (!ts) return ''; const d = new Date(ts); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) }
      const fmtNum = (n) => { n = Number(n) || 0; return n >= 1000 ? (Math.round(n / 100) / 10) + 'k' : String(n) }
      const fmtMs = (ms) => { ms = Number(ms) || 0; return ms >= 1000 ? (ms / 1000).toFixed(ms >= 10000 ? 0 : 1) + 's' : ms + 'ms' }
      const sourceLabel = (m) => m && m.meta && m.meta.source === 'command' ? '本地快捷回复' : m && m.meta && m.meta.source === 'fallback' ? '本地规则' : '模型'
      const chatView = () => {
        const startDrag = (e) => {
          e.preventDefault()
          const startX = e.clientX
          const startW = railW
          const total = splitRef.current ? splitRef.current.getBoundingClientRect().width : 1200
          setDrag(true)
          const move = (ev) => {
            const max = Math.max(300, Math.min(900, total - 360))
            // 分隔条在状态屏左侧：往左拖（clientX 变小）是让状态屏变宽
            const w = Math.max(300, Math.min(max, startW - (ev.clientX - startX)))
            setRailW(w)
          }
          const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setDrag(false); try { localStorage.setItem('dspa-rail-w', String(Math.round(railWRef.current))) } catch {} }
          window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
        }
        const msgs = chatData.messages || []
        const chatRunning = !!chatData.running
        const busy = chatRunning || sending
        const turns = []
        msgs.forEach((m, i) => {
          if (m.role === 'user') turns.push({ user: m, bot: (msgs[i + 1] && msgs[i + 1].role === 'bot') ? msgs[i + 1] : null })
          else if (!(i > 0 && msgs[i - 1] && msgs[i - 1].role === 'user')) turns.push({ user: null, bot: m })
        })
        const quickAsks = ['今天先做什么', '进展怎么样', '有哪些主线']
        const sendText = async (text) => {
          const t = String(text || '').trim()
          if (!t || sending) return
          setInput(''); setSending(true)
          try {
            const r = await api('chatSend', { message: t })
            if (r && r.local) showToast('已按本地快捷指令处理')
            await refreshChat()
          } catch (error) { showToast('发送失败：' + (error.message || String(error))) } finally { setSending(false) }
        }
        const send = (e) => { if (e) e.preventDefault(); if (chatRunning) return; sendText(input) }
        const stopChat = async () => {
          try { await api('cancelChat'); await refreshChat() } catch (error) { showToast('停止失败：' + (error.message || String(error))) }
        }
        const sessModel = chatData.model || {}
        const modelNow = sessModel.model || (state.modelSettings && state.modelSettings.model) || msForm.model || '未设置'
        const effortNow = sessModel.effort || sessModel.reasoningEffort || (state.modelSettings && state.modelSettings.reasoningEffort) || ''
        const openModelPop = () => { if (!showModelPop) { loadModelOpts(); setModelPane('root') } setShowModelPop(!showModelPop) }
        const pickModel = async (patch) => {
          const mp = modelOpts && modelOpts.ok ? modelOpts : null
          const sessProvider = sessModel.provider || (mp && mp.current && mp.current.provider) || msForm.provider || ''
          const isModelPick = !!(patch && patch.model && !patch.reasoningEffort)
          const provider = isModelPick ? (msForm.provider || sessProvider) : sessProvider
          const model = isModelPick ? patch.model : (sessModel.model || modelNow)
          const prevEffort = effortNow || (msForm.reasoningEffort || '')
          const reasoningEffort = patch && patch.reasoningEffort !== undefined ? patch.reasoningEffort : prevEffort
          if (!provider || !model) return
          setShowModelPop(false); setModelPane('root')
          modelHoldUntil.current = Date.now() + 2500
          setChatData((prev) => ({ ...prev, model: Object.assign({}, prev.model || {}, { provider, model, effort: reasoningEffort, reasoningEffort }) }))
          setMsForm((f) => ({ ...f, provider, model, reasoningEffort }))
          try {
            const r = await api('selectChatModel', { provider, model, reasoningEffort })
            if (r && r.ok && r.model) setChatData((prev) => ({ ...prev, model: Object.assign({}, prev.model || {}, { provider: r.model.provider || provider, model: r.model.model || model, effort: r.model.effort !== undefined ? r.model.effort : reasoningEffort, reasoningEffort: r.model.effort !== undefined ? r.model.effort : reasoningEffort }) }))
            if (!r || !r.ok) { showToast('切换模型失败：' + ((r && r.error) || '')); await refreshChat() }
          } catch (error) { showToast('切换模型失败：' + (error.message || String(error))); await refreshChat() }
        }
        const chooseProvider = async (pv) => {
          try {
            const r = await api('modelOptions', { provider: pv })
            if (r && r.ok) {
              const first = (r.models && r.models[0] && r.models[0].id) || msForm.model
              setModelOpts(r)
              setMsForm((f) => ({ ...f, provider: pv, model: first, reasoningEffort: (r.efforts && r.efforts[0] && r.efforts[0].id) || '' }))
            }
          } catch {}
        }
        const effortLabel = (id) => {
          const e = (modelOpts && modelOpts.efforts || []).find(x => x.id === id)
          return e ? (e.name || e.id) : (id || '默认')
        }
        const modelLabel = (id) => {
          const m = (modelOpts && modelOpts.models || []).find(x => x.id === id)
          return m ? (m.name || m.id) : (id || '未选择')
        }
        const curProviderId = msForm.provider || (modelOpts && modelOpts.current && modelOpts.current.provider) || sessModel.provider || ''
        const curModelId = (modelPane === 'model' && msForm.provider && msForm.provider !== (sessModel.provider || '')) ? (msForm.model || modelNow) : modelNow
        const curEffortId = effortNow
        const modelPop = () => h('div', { className: 'dspa-model-menu', role: 'dialog', 'aria-label': '模型设置' },
          modelPane === 'root' ? [
            h('button', { key: 'model', type: 'button', className: 'dspa-menu-cell', role: 'menuitem', onClick: () => setModelPane('model') },
              h('span', { className: 'dspa-menu-cell-label' }, '模型'),
              h('span', { className: 'dspa-menu-cell-val' }, modelLabel(curModelId), h('span', { className: 'dspa-menu-chev', 'aria-hidden': 'true' }, '›'))),
            h('button', { key: 'effort', type: 'button', className: 'dspa-menu-cell', role: 'menuitem', onClick: () => setModelPane('effort') },
              h('span', { className: 'dspa-menu-cell-label' }, '推理等级'),
              h('span', { className: 'dspa-menu-cell-val' }, effortLabel(curEffortId), h('span', { className: 'dspa-menu-chev', 'aria-hidden': 'true' }, '›')))
          ] : h(React.Fragment, null,
            h('div', { className: 'dspa-model-menu-head' },
              h('button', { type: 'button', className: 'dspa-model-menu-back', 'aria-label': '返回', onClick: () => setModelPane('root') }, '‹'),
              h('span', { className: 'dspa-model-menu-title' }, modelPane === 'model' ? '选择模型' : '推理等级')),
            modelPane === 'model'
              ? (!modelOpts || !modelOpts.ok
                  ? h('p', { className: 'dspa-menu-empty' }, modelOpts && modelOpts.error ? '读不到可选模型：' + modelOpts.error : '正在读取可选模型…')
                  : [
                      (modelOpts.providers || []).length > 1 ? h('div', { key: 'prov', className: 'dspa-prov-row', role: 'group', 'aria-label': '提供方' },
                        (modelOpts.providers || []).map(pv => h('button', { key: pv.id, type: 'button', className: 'dspa-prov' + (pv.id === curProviderId ? ' active' : ''), 'aria-pressed': pv.id === curProviderId ? 'true' : 'false', onClick: () => chooseProvider(pv.id) }, pv.name || pv.id))) : null,
                      (modelOpts.models || []).map(m => {
                        const active = m.id === curModelId
                        return h('button', { key: m.id, type: 'button', className: 'dspa-menu-opt' + (active ? ' active' : ''), role: 'menuitemradio', 'aria-checked': active ? 'true' : 'false', title: m.description || m.id, onClick: () => pickModel({ model: m.id }) },
                          h('span', null, m.name || m.id),
                          active ? h('span', { 'aria-hidden': 'true' }, '✓') : null)
                      })
                    ])
              : ((modelOpts && modelOpts.efforts) || []).length
                  ? (modelOpts.efforts || []).map(e => {
                      const active = e.id === (effortNow || curEffortId)
                      return h('button', { key: e.id, type: 'button', className: 'dspa-menu-opt' + (active ? ' active' : ''), role: 'menuitemradio', 'aria-checked': active ? 'true' : 'false', onClick: () => pickModel({ reasoningEffort: e.id }) },
                        h('span', null, e.name || e.id),
                        active ? h('span', { 'aria-hidden': 'true' }, '✓') : null)
                    })
                  : h('p', { className: 'dspa-menu-empty' }, '当前模型没有可选的推理等级')))
        const empty = !turns.length && !chatRunning
          ? h('div', { className: 'dspa-empty-chat' },
              h('h2', null, '今天想做点什么？'),
              h('p', null, '我是你的研发秘书：说一句话，我接活、派活、汇总。'),
              h('div', { className: 'dspa-quick' }, quickAsks.map(q => h('button', { key: q, type: 'button', disabled: sending, onClick: () => sendText(q) }, q))))
          : null
        const stepEl = (s) => h('div', { key: s.id, className: 'dspa-step' + (s.done ? ' done' : '') + (s.isError ? ' err' : '') },
          h('span', { className: 'dspa-step-dot' }),
          h('span', { className: 'dspa-step-name' }, s.name),
          s.done && s.isError ? h('span', { className: 'dspa-step-flag' }, '失败') : (!s.done ? h('span', { className: 'dspa-step-flag' }, '进行中') : null),
          s.args ? h('span', { className: 'dspa-step-args', title: s.args }, s.args) : null)
        const turnEls = turns.map((t, i) => {
          const botMeta = t.bot && t.bot.meta
            ? h('div', { className: 'dspa-turn-meta' },
                t.bot.at ? h('span', { key: 'at', className: 'chip' }, fmtTime(t.bot.at)) : null,
                t.bot.meta.source && t.bot.meta.source !== 'model' ? h('span', { key: 'src', className: 'chip' }, sourceLabel(t.bot)) : null,
                t.bot.meta.model ? h('span', { key: 'model', className: 'chip' }, t.bot.meta.model + (t.bot.meta.effort ? ' · ' + t.bot.meta.effort : '')) : null,
                t.bot.meta.usage ? h('span', { key: 'usage', className: 'chip', title: '本轮输入 / 输出 token，含缓存读取' }, '↑ ' + fmtNum(t.bot.meta.usage.inputTokens) + (t.bot.meta.usage.cacheReadTokens ? '（缓存 ' + fmtNum(t.bot.meta.usage.cacheReadTokens) + '）' : '') + ' ↓ ' + fmtNum(t.bot.meta.usage.outputTokens)) : null)
            : null
          return h('div', { key: i, className: 'dspa-turn' },
            t.user ? h('div', { className: 'dspa-turn-user' },
              h('div', { className: 'bubble' }, t.user.text),
              t.user.at ? h('span', { className: 'dspa-turn-time' }, fmtTime(t.user.at)) : null) : null,
            t.bot ? h('div', { className: 'dspa-turn-assistant' },
              t.bot.steps && t.bot.steps.length ? h('div', { className: 'dspa-steps', 'aria-label': '工具步骤' }, t.bot.steps.map(stepEl)) : null,
              t.bot.text ? h('div', { className: 'dspa-answer' }, t.bot.text) : null,
              t.bot.notice ? h('div', { className: 'dspa-turn-note' }, t.bot.notice) : null,
              botMeta) : null,
            sending && i === turns.length - 1 ? h('div', { className: 'dspa-thinking' }, h('span', { className: 'dots' }, h('span', null), h('span', null), h('span', null)), '正在发送…') : null)
        })
        const liveText = chatData.streamText || ''
        const thinking0 = (chatRunning || sending) && !liveText
          ? h('div', { className: 'dspa-thinking' }, h('span', { className: 'dots' }, h('span', null), h('span', null), h('span', null)), '人生搭子正在想…')
          : null
        const liveEl = liveText
          ? h('div', { className: 'dspa-turn-assistant dspa-live' },
              h('div', { className: 'dspa-answer' }, liveText),
              h('div', { className: 'dspa-thinking' }, h('span', { className: 'dots' }, h('span', null), h('span', null), h('span', null)), '正在回复…'))
          : null
        const pendNote = pend.length > 0
          ? h('p', { className: 'dspa-park-note', style: { margin: '0' } }, '有 ' + pend.length + ' 件事等你定：' + pend.map(d => '「' + d.title + '」').join('、') + ' 在右侧状态屏，点开就能选；也可以直接在这里回我。')
          : null
        const flow = h('div', { className: 'dspa-flow' }, turnEls, liveEl, thinking0, pendNote, h('div', { key: 'end', ref: chatEnd }))
        const textarea = h('textarea', {
          value: input, rows: 1, placeholder: chatRunning ? '正在回复中，继续输入会排队…' : '描述你想要推进的事', 'aria-label': '给人生搭子发消息', disabled: sending,
          onChange: (e) => { setInput(e.target.value); const el = e.target; el.style.height = 'auto'; el.style.height = Math.min(168, el.scrollHeight) + 'px' },
          onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }
        })
        const modelChip = h('div', { ref: modelPopRef, className: 'dspa-model-wrap' },
          h('button', { type: 'button', className: 'dspa-model-chip', title: '切换模型与思考强度', 'aria-haspopup': 'dialog', 'aria-expanded': showModelPop ? 'true' : 'false', onClick: openModelPop },
            h('span', { className: 'dspa-model-chip-name' }, modelNow),
            effortNow ? h('span', { className: 'dspa-model-chip-effort' }, effortNow) : null,
            h('span', { 'aria-hidden': 'true' }, showModelPop ? '▴' : '▾')),
          showModelPop ? modelPop() : null)
        const metrics = chatData.metrics || {}
        const fmtCompact = (n) => {
          const v = Number(n) || 0
          if (v >= 1e6) return (Math.round(v / 1e5) / 10) + 'M'
          if (v >= 1e3) return (Math.round(v / 100) / 10) + 'k'
          return String(Math.round(v))
        }
        const speedStat = metrics.tps != null
          ? h('span', { key: 'speed', className: 'dspa-dock-stat', title: '输出速度：生成词数 ÷ 生成秒数（会话累计）' }, metrics.tps + ' tok/s')
          : null
        const cacheStat = metrics.cacheHitPercent != null
          ? h('span', { key: 'cache', className: 'dspa-dock-stat', title: '缓存命中：缓存读取 ÷（未缓存输入 + 缓存读取 + 缓存写入）' }, '缓存命中 ' + metrics.cacheHitPercent + '%')
          : null
        const contextStat = metrics.contextPercent != null
          ? h('span', { key: 'ctx', className: 'dspa-context', title: '上下文已用 ' + fmtCompact(metrics.contextUsed) + ' / ' + fmtCompact(metrics.contextWindow) + '（' + metrics.contextPercent + '%）' },
              h('span', null, '上下文 ' + metrics.contextPercent + '%'),
              h('span', { className: 'dspa-context-track', 'aria-hidden': 'true' }, h('span', { className: 'dspa-context-fill' + (metrics.contextPercent >= 80 ? ' warn' : ''), style: { width: Math.max(2, metrics.contextPercent) + '%' } })))
          : null
        const statsDock = (speedStat || cacheStat || contextStat)
          ? h('div', { className: 'dspa-composer-dock' }, h('div', { className: 'dspa-dock-stats' }, speedStat, cacheStat, contextStat))
          : null
        const stopVoice = () => { const rec = voiceRecRef.current; if (rec) { try { rec.stream.getTracks().forEach(t => t.stop()) } catch {} ; try { rec.context.close() } catch {}; voiceRecRef.current = null } setVoiceState('idle') }
        const startVoice = async () => {
          if (voiceState === 'recording') { stopVoice(); return }
          setVoiceError('')
          if (window.isSecureContext === false) { setVoiceError('当前是 HTTP 访问，浏览器不允许麦克风；请用 HTTPS 或本机 localhost 打开'); showToast('当前是 HTTP 访问，浏览器不允许麦克风'); return }
          if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || typeof MediaRecorder === 'undefined') { setVoiceError('这个浏览器不支持录音'); showToast('这个浏览器不支持录音'); return }
          if (chatRunning || sending) { showToast('等这一轮回复完再录音'); return }
          setVoiceState('requesting')
          try {
            const st = await api('speechStatus').catch(() => null)
            if (!st || !st.ok || !st.available) { setVoiceState('idle'); const msg = (st && st.error) || '本实例未启用语音识别'; setVoiceError(msg); showToast(msg); return }
            const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false })
            const recorder = new MediaRecorder(stream)
            const chunks = []
            const context = new AudioContext()
            recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) chunks.push(ev.data) }
            recorder.onstop = async () => {
              try { stream.getTracks().forEach(t => t.stop()); try { await context.close() } catch {} } catch {}
              voiceRecRef.current = null
              if (chunks.length === 0) { setVoiceState('idle'); return }
              setVoiceState('transcribing')
              try {
                const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
                const decoded = await new AudioContext().decodeAudioData(await blob.arrayBuffer())
                const targetRate = 16000
                const offline = new OfflineAudioContext(1, Math.max(1, Math.floor(decoded.duration * targetRate)), targetRate)
                const src = offline.createBufferSource(); src.buffer = decoded; src.connect(offline.destination); src.start()
                const rendered = await offline.startRendering()
                const samples = rendered.getChannelData(0)
                const bytes = new Uint8Array(44 + samples.length * 2)
                const view = new DataView(bytes.buffer)
                const text = (at, val) => { for (let i = 0; i < val.length; i++) bytes[at + i] = val.charCodeAt(i) }
                text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVE'); text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, targetRate, true); view.setUint32(28, targetRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, samples.length * 2, true)
                for (let i = 0; i < samples.length; i++) { const v = Math.max(-1, Math.min(1, samples[i])); view.setInt16(44 + i * 2, Math.round(v * (v < 0 ? 32768 : 32767)), true) }
                let bin = ''; for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192))
                const audioBase64 = btoa(bin)
                const r = await api('speechTranscribe', { audioBase64 })
                if (r && r.ok && r.text) { setInput((prev) => prev ? prev + r.text : r.text); showToast('已转成文字，可修改后发送') }
                else { const msg = (r && r.error) || '没有听清，再说一次'; setVoiceError(msg); showToast('语音转文字失败：' + msg) }
              } catch (error) { setVoiceError(error.message || String(error)); showToast('语音转文字失败：' + (error.message || String(error))) } finally { setVoiceState('idle') }
            }
            recorder.start()
            voiceRecRef.current = { recorder, stream, context }
            setVoiceState('recording')
          } catch (error) {
            setVoiceState('idle')
            const msg = error && error.name === 'NotAllowedError' ? '没有麦克风权限，请在浏览器地址栏允许后重试' : '打不开麦克风：' + (error.message || String(error))
            setVoiceError(msg); showToast(msg)
          }
        }
        const voiceBtn = h('button', { type: 'button', className: 'dspa-voice-btn' + (voiceState === 'recording' ? ' recording' : ''), title: voiceState === 'recording' ? '停止录音' : voiceState === 'transcribing' ? '正在转成文字…' : '语音输入', 'aria-label': voiceState === 'recording' ? '停止录音' : '语音输入', 'aria-pressed': voiceState === 'recording' ? 'true' : 'false', disabled: voiceState === 'transcribing' || chatRunning || sending, onClick: startVoice },
          voiceState === 'recording'
            ? h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true }, h('rect', { x: 6, y: 6, width: 12, height: 12, rx: 2 }))
            : h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
                h('rect', { x: 9, y: 3, width: 6, height: 11, rx: 3, stroke: 'currentColor', strokeWidth: 1.8 }),
                h('path', { d: 'M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' })))
        const voiceNote = voiceState === 'recording'
          ? h('span', { className: 'dspa-voice-status', role: 'status' }, h('i', { 'aria-hidden': 'true' }), '正在录音，再点一下结束')
          : voiceState === 'transcribing'
            ? h('span', { className: 'dspa-voice-status', role: 'status' }, '正在转成文字…')
            : voiceError ? h('span', { className: 'dspa-voice-status', role: 'status' }, voiceError) : null
        const sendBtn = chatRunning
          ? h('button', { type: 'button', className: 'dspa-send stop', 'aria-label': '停止这一轮', title: '停止这一轮', onClick: stopChat }, '停止')
          : h('button', { type: 'button', className: 'dspa-send', disabled: sending || !input.trim(), 'aria-label': '发送消息', title: '发送', onClick: send },
              h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
                h('path', { d: 'M12 19V5M12 5l-6 6M12 5l6 6', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' })))
        const composerBar = h('div', { className: 'dspa-composer-bar' },
          h('div', { className: 'left' }, voiceNote),
          h('div', { className: 'right' }, modelChip, voiceBtn, sendBtn))
        const composer = h('div', { className: 'dspa-composer' },
          h('div', { className: 'dspa-composer-wrap' }, h('div', { className: 'dspa-composer-inner' }, textarea, composerBar), statsDock))
        const scrollCol = h('div', { className: 'dspa-chat-scroll' },
          h('div', { className: 'dspa-chat-col' }, empty, flow))
        const pane = h('div', { className: 'dspa-chat-pane' }, scrollCol, composer)
        const resizer = h('div', { className: 'dspa-resizer' + (drag ? ' active' : ''), role: 'separator', 'aria-orientation': 'vertical', 'aria-label': '拖动调整状态屏宽度', 'aria-valuenow': railW, 'aria-valuemin': 300, 'aria-valuemax': 900, tabIndex: 0, onPointerDown: startDrag, onKeyDown: (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const w = Math.max(300, Math.min(900, railW + (e.key === 'ArrowLeft' ? 24 : -24))); setRailW(w); try { localStorage.setItem('dspa-rail-w', String(w)) } catch {} } } })
        const railWrap = h('div', { className: 'dspa-rail-wrap', style: { width: railW + 'px', flex: '0 0 auto', minWidth: 0, height: '100%', display: 'flex' } }, rail())
        return h('div', { className: 'dspa-split', ref: splitRef }, pane, resizer, railWrap)
      }

      const todayView = () => {
        const leadTitle = deciding && heldByGate ? (quiet ? '安静时段，先不打扰你' : '今天提醒到上限了，先不打扰你') : deciding ? '今天要你定 ' + deciding + ' 件事' : '现在没有要你定的事'
        const humanOpen = humanOpenOf(state)
        const parts = []
        if (humanOpen.length) parts.push(humanOpen.length + ' 件等你处理')
        if (verifying.length) parts.push(verifying.length + ' 件等你验收')
        if (running.length) parts.push(running.length + ' 件在后台跑')
        const fullTitle = leadTitle + (parts.length ? '，' + parts.join('，') : '')
        return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '今天'), h('p', null, '你只需要看这一页：要你定的、等我交付的')),
          h('div', { className: 'dspa-today-single' }, h('div', { className: 'dspa-stack' },
            h('div', { className: 'dspa-brief-lead' },
              h('span', { className: 'dspa-eyebrow' }, nowLabel + ' · 当前时间'),
              h('h3', null, fullTitle),
              h('p', null, heldByGate && deciding ? (quiet ? '到 ' + g.quietEnd + ':00 我会随简报一起说；急的话点下面「现在就看」。' : '今天主动提醒已经到上限，剩下的事先不弹，明早一起说；急的话点下面「现在就看」。') : '建议都先给好，你点一下就行；不想现在定的可以先搁着。'),
              deciding && heldByGate ? h('button', { type: 'button', className: 'dspa-btn small dspa-lead-btn', onClick: () => { setOverride(true); showToast('好，这次先给你看') } }, '现在就看') : null),
            h('div', { className: 'dspa-card compact', style: { background: 'var(--p-surface2)' } },
              h('span', { className: 'dspa-eyebrow' }, '今日聚焦'),
              focusList.length ? focusList.map((x, i) => h('div', { key: i, style: { display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '4px 0', fontSize: '13px', lineHeight: 1.6 } },
                h('button', { type: 'button', className: 'dspa-link-btn', style: { padding: 0, minHeight: 0, color: x.done ? 'var(--p-green)' : 'var(--p-muted)' }, onClick: () => run('focusDone', { text: x.text }, x.done ? '已标记' : '已打勾'), 'aria-label': x.done ? '已完成' : '标记完成' }, x.done ? '✓' : '○'),
                h('span', { style: { flex: 1, color: x.done ? 'var(--p-muted)' : 'var(--p-ink)', textDecoration: x.done ? 'line-through' : 'none' } }, x.text),
                h('button', { type: 'button', className: 'dspa-link-btn', style: { padding: 0, minHeight: 0 }, onClick: () => run('focusRemove', { text: x.text }, '已移除'), 'aria-label': '移除' }, '×'))) : h('p', { className: 'dspa-hint', style: { margin: '4px 0 0' } }, '今天还没定聚焦。最多加 3 条最重要的事。'),
              h('form', { className: 'dspa-focus-form', style: { marginTop: '8px', display: 'flex', gap: '8px' }, onSubmit: async (e) => { e.preventDefault(); const v = focusInput.trim(); if (!v) return; const r = await run('focusAdd', { text: v }); if (r && r.ok && r.added) { setFocusInput('') } else if (r) showToast('已有这条或已满 3 条') } },
                h('input', { type: 'text', value: focusInput, placeholder: '加一条今天最重要的事…', 'aria-label': '添加今日聚焦', onChange: (e) => setFocusInput(e.target.value), style: { flex: 1 } }),
                h('button', { type: 'submit', className: 'dspa-btn small' }, '添加'))),
            !heldByGate && deciding > 0 && cooldownLeft > 0 ? h('p', { className: 'dspa-cooldown-note' }, '刚提醒过，排队中 · ' + cooldownLeft + ' 分钟后才再弹；你现在点也一样有效') : null,
            !heldByGate ? pend.map((d) => {
              const ro = recOptionOf(d)
              return h('div', { key: d.id, className: 'dspa-card ask compact' + (d.status === 'parked' ? ' parked' : '') },
                h('div', { className: 'dspa-ask-top' },
                  h('span', { className: 'dspa-eyebrow' }, d.status === 'parked' ? '已搁置 · 想好了随时定' : (d.memCandidateId ? '需要你确认一下' : '需要你拍板')),
                  d.deadline ? h('span', { className: 'dspa-ask-due' }, '最晚 ' + d.deadline) : null),
                h('h3', null, d.title),
                d.memCandidateId ? h('p', { className: 'rec-line' }, d.desc) : h('p', { className: 'rec-line' }, '我的建议：' + ro.label + ' — ' + d.reason),
                h('div', { className: 'dspa-actions' },
                  d.memCandidateId
                    ? [h('button', { key: 'always', type: 'button', className: 'dspa-btn primary small', onClick: () => decide(d, 'always') }, '以后都这样'),
                       h('button', { key: 'once', type: 'button', className: 'dspa-btn small', onClick: () => decide(d, 'once') }, '只是这次')]
                    : [h('button', { key: 'rec', type: 'button', className: 'dspa-btn primary small', onClick: () => decide(d, ro.value) }, '按建议办（' + ro.label + '）'),
                       ...d.options.filter(o => o.value !== ro.value).map(o => h('button', { key: 'opt-' + o.value, type: 'button', className: 'dspa-btn small', onClick: () => decide(d, o.value) }, o.label)),
                       d.status !== 'parked' ? h('button', { key: 'park', type: 'button', className: 'dspa-btn small', onClick: () => run('park', { id: d.id }, '已搁置，留在右侧状态屏') }, '先搁着') : null]),
                !d.memCandidateId ? h('details', { className: 'dspa-ask-more' },
                  h('summary', null, '更多：谁报上来的、不回会怎样'),
                  h('div', { className: 'dspa-ask-more-body' },
                    d.from ? h('p', null, '来自：' + d.from) : null,
                    h('p', null, d.desc),
                    d.onNoReply ? h('p', null, '你不回：' + d.onNoReply + ((d.reminded || 0) > 0 ? '（已提醒 ' + d.reminded + ' 次）' : '（还没提醒过）')) : null,
                    d.requirements ? h('p', null, d.requirements) : null)) : null)
            }) : null,
            !heldByGate ? activeAppr.map((a) => h('div', { key: a.id, className: 'dspa-card ask compact' },
              h('span', { className: 'dspa-eyebrow' }, '等你批准'),
              h('h3', null, a.title),
              h('p', { className: 'rec-line' }, a.reason + ' · ' + (a.expires || '') + '前有效'),
              h('div', { className: 'dspa-actions' }, h('button', { type: 'button', className: 'dspa-btn primary small', onClick: () => switchTab('approvals') }, '看内容并批准')))) : null,
            humanOpen.length ? h('div', { className: 'dspa-today-human' },
              h('span', { className: 'dspa-eyebrow' }, '等你处理 · ' + humanOpen.length + ' 件'),
              humanOpen.map((t) => h('div', { key: 'h' + t.id, className: 'dspa-today-human-card' },
                h('h3', null, t.title),
                t.detail ? h('p', { className: 'rec-line' }, t.detail) : null,
                h('div', { className: 'dspa-actions' }, (t.options && t.options.length ? t.options : [{ value: 'ok', label: '知道了' }]).map((o) => h('button', { key: o.value, type: 'button', className: 'dspa-btn small' + (o.value === t.recommend ? ' primary' : ''), onClick: () => humanAnswer(t, o.value) }, o.label)))))) : null,
            stalled.length ? h('div', { className: 'dspa-today-running' },
              h('span', { className: 'dspa-eyebrow' }, '卡住了 ' + stalled.length + ' 件'),
              stalled.map((t) => h('div', { key: t.id, className: 'dspa-running-line' },
                h('i', { className: 'dspa-dot' }), h('span', null, t.title), h('small', null, t.error || t.sub || t.flagText)))) : null,
            verifying.map((t) => h('div', { key: t.id, className: 'dspa-card compact verify' },
              h('span', { className: 'dspa-eyebrow' }, '做完了 · 等你验收'),
              h('h3', null, t.title),
              h('p', { className: 'rec-line' }, t.sub || '可以随时看，不着急'),
              h('div', { className: 'dspa-actions' },
                h('button', { type: 'button', className: 'dspa-btn primary small', onClick: () => accept(t) }, '验收通过'),
                h('button', { type: 'button', className: 'dspa-btn small', onClick: () => { setSelectedTask(t.id); switchTab('tasks') } }, '去任务页细看')))),
            state.handled && state.handled.length ? h('details', { className: 'dspa-handled-fold' },
              h('summary', null, '我替你定了 ' + state.handled.length + ' 件小事，没打扰你（点开看或撤销）'),
              state.handled.map((x) => h('div', { key: x.id, className: 'dspa-handled-row' },
                h('span', null, x.text),
                x.undoable ? h('button', { type: 'button', className: 'dspa-link-btn', onClick: () => run('undoHandled', { id: x.id }, '已撤销，下次不再这样替你定') }, '撤销') : null))) : null,
            dueWait.length ? h('div', { className: 'dspa-today-running' },
              h('span', { className: 'dspa-eyebrow' }, '到点复查 ' + dueWait.length + ' 件'),
              dueWait.map((t) => h('div', { key: t.id, className: 'dspa-running-line' },
                h('i', { className: 'dspa-dot' }), h('span', null, t.title), h('small', null, t.sub || '')))) : null,
            running.length ? h('div', { className: 'dspa-today-running' },
              h('span', { className: 'dspa-eyebrow' }, '后台在跑 ' + running.length + ' 件'),
              running.map((t) => h('div', { key: t.id, className: 'dspa-running-line' },
                h('i', { className: 'dspa-dot' }), h('span', null, t.title), h('small', null, t.sub || '')))) : null)))
      }

      const taskCard = (t) => h('button', { key: t.id, type: 'button', className: 'dspa-task', 'aria-pressed': t.id === selectedTask ? 'true' : 'false', onClick: () => setSelectedTask(t.id) },
        h('h4', null, t.title),
        h('div', { className: 'dspa-task-meta' }, h('span', { className: 'dspa-task-state' }, t.sub || ''), h('span', { className: 'dspa-badge ' + badgeClass(t.flag) }, t.flagText)))

      const tasksView = () => {
        const matchStream = (t) => taskFilter === 'all' || (taskFilter === 'none' ? !t.streamId : t.streamId === taskFilter)
        const todo = state.tasks.filter(t => t.state === 'todo' && matchStream(t))
        const doing = state.tasks.filter(t => t.state === 'doing' && matchStream(t))
        const shelved = state.tasks.filter(t => t.state === 'shelved' && matchStream(t))
        const done = state.tasks.filter(t => t.state === 'done' && matchStream(t))
        const t = state.tasks.find(x => x.id === selectedTask) || doing[0] || todo[0] || state.tasks[0]
        const stateLabel = !t ? '' : t.state === 'done' ? '已完成' : t.state === 'todo' ? '待办' : t.state === 'shelved' ? '已搁置' : '进行中'
        const linked = t ? state.decisions.find(d => d.taskId === t.id && d.status !== 'resolved') : null
        const goHandle = async (d) => {
          await run('openDecision', { id: d.id })
          setRailOpen((m) => ({ ...m, [d.id]: true }))
          switchTab('chat')
        }
        const acts = []
        if (t) {
          if (t.state === 'todo') acts.push(h('button', { key: 'start', type: 'button', className: 'dspa-btn primary small', onClick: () => run('startTask', { id: t.id }, '已开始') }, '开始'))
          if (t.state === 'doing') {
            if (t.flag === 'done') acts.push(h('button', { key: 'accept', type: 'button', className: 'dspa-btn primary small', onClick: () => accept(t) }, '验收通过'))
            acts.push(h('button', { key: 'rerun', type: 'button', className: 'dspa-btn small', onClick: () => run('rerunTask', { id: t.id }, '已重新执行') }, '重新执行'))
            if (t.flag === 'wait' && linked) acts.push(h('button', { key: 'handle', type: 'button', className: 'dspa-btn small', onClick: () => goHandle(linked) }, '在右侧处理'))
            if (t.flag === 'wait' && t.flagText !== '等你') acts.push(h('button', { key: 'shelve', type: 'button', className: 'dspa-btn small', onClick: () => run('shelveTask', { id: t.id }, '已搁置，先放一放') }, '先搁置'))
          }
          if (t.state === 'shelved') {
            acts.push(h('button', { key: 'rerun', type: 'button', className: 'dspa-btn primary small', onClick: () => run('rerunTask', { id: t.id }, '已重新执行') }, '重新执行'))
            if (linked) acts.push(h('button', { key: 'handle', type: 'button', className: 'dspa-btn small', onClick: () => goHandle(linked) }, '在右侧处理'))
          }
          if (t.state === 'done') acts.push(h('button', { key: 'reopen', type: 'button', className: 'dspa-btn small', onClick: () => run('reopenTask', { id: t.id }, '已重新打开') }, '重新打开'))
        }
        return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '任务'), h('p', null, '只有待办和进行中；卡在哪用标记表示，状态由做事的 Worker 上报')),
          h('div', { className: 'dspa-card compact', style: { marginBottom: '14px' } },
            h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' } },
              h('span', { className: 'dspa-eyebrow' }, '主线'),
              h('button', { type: 'button', className: 'dspa-btn small' + (taskFilter === 'all' ? ' primary' : ''), onClick: () => setTaskFilter('all') }, '全部'),
              streams.map((st) => h('button', { key: st.id, type: 'button', className: 'dspa-btn small' + (taskFilter === st.id ? ' primary' : ''), onClick: () => setTaskFilter(st.id) }, st.title)),
              h('button', { type: 'button', className: 'dspa-btn small' + (taskFilter === 'none' ? ' primary' : ''), onClick: () => setTaskFilter('none') }, '未归类'),
              h('button', { type: 'button', className: 'dspa-link-btn', onClick: () => setStreamEdit(streamEdit ? null : { id: '', title: '', goal: '', next: '' }) }, streamEdit && !streamEdit.id ? '收起' : '＋ 新增主线')),
            streams.map((st) => h('div', { key: st.id, style: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '4px 12px', padding: '6px 0 0', fontSize: '13px', lineHeight: 1.6 } },
              h('strong', null, st.title),
              st.goal ? h('span', { style: { color: 'var(--p-muted)' } }, '目标：' + st.goal) : null,
              st.next ? h('span', null, '下一步：' + st.next) : h('span', { style: { color: 'var(--p-muted)' } }, '没填下一步'),
              h('span', { style: { color: 'var(--p-muted)' } }, '在跑 ' + state.tasks.filter(t => t.streamId === st.id && t.state === 'doing' && t.flag === 'run').length + ' · 待验收 ' + state.tasks.filter(t => t.streamId === st.id && t.state === 'doing' && t.flag === 'done').length),
              st.next ? h('button', { type: 'button', className: 'dspa-btn primary small', onClick: async () => { const r = await run('streamStartNext', { id: st.id }, '已按下一步派给 Worker'); if (r && r.taskId) setSelectedTask(r.taskId) } }, '开始下一步') : null,
              h('button', { type: 'button', className: 'dspa-btn small', onClick: () => setStreamEdit({ id: st.id, title: st.title, goal: st.goal || '', next: st.next || '' }) }, '编辑'))),
            streamEdit ? h('form', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '10px' }, onSubmit: async (e) => { e.preventDefault(); const r = await run('streamSave', streamEdit, streamEdit.id ? '主线已更新' : '主线已创建'); if (r && r.ok) setStreamEdit(null) } },
              h('input', { type: 'text', value: streamEdit.title, placeholder: '主线名，如「DSH token 优化」', 'aria-label': '主线名', disabled: !!streamEdit.id, onChange: (e) => setStreamEdit({ ...streamEdit, title: e.target.value }), style: { flex: '1 1 160px' } }),
              h('input', { type: 'text', value: streamEdit.goal, placeholder: '目标（一句话）', 'aria-label': '主线目标', onChange: (e) => setStreamEdit({ ...streamEdit, goal: e.target.value }), style: { flex: '1 1 200px' } }),
              h('input', { type: 'text', value: streamEdit.next, placeholder: '下一步要做什么', 'aria-label': '主线下一步', onChange: (e) => setStreamEdit({ ...streamEdit, next: e.target.value }), style: { flex: '1 1 220px' } }),
              h('button', { type: 'submit', className: 'dspa-btn primary small' }, streamEdit.id ? '保存' : '创建'),
              h('button', { type: 'button', className: 'dspa-btn small', onClick: () => setStreamEdit(null) }, '取消')) : null,
            taskFilter !== 'all' ? h('p', { className: 'dspa-hint', style: { margin: '6px 0 0' } }, '只看「' + (taskFilter === 'none' ? '未归类' : streams.find(s2 => s2.id === taskFilter) ? streams.find(s2 => s2.id === taskFilter).title : '') + '」的任务；点「全部」回到所有任务。') : null),
          h('div', { className: 'dspa-board' },
            h('div', { className: 'dspa-col' }, h('div', { className: 'dspa-col-head' }, h('h3', null, '待办'), h('span', null, todo.length + ' 项')),
              todo.length ? todo.map(taskCard) : h('p', { className: 'dspa-hint' }, '暂时没有待办')),
            h('div', { className: 'dspa-col' }, h('div', { className: 'dspa-col-head' }, h('h3', null, '进行中'), h('span', null, doing.length + ' 项')),
              doing.length ? doing.map(taskCard) : h('p', { className: 'dspa-hint' }, '现在没有在跑的事')),
            h('div', { className: 'dspa-panel dspa-detail' },
              t ? h(React.Fragment, null,
                h('div', { className: 'dspa-detail-head' }, h('span', { className: 'dspa-detail-state' }, stateLabel), t.flagText && t.flagText !== stateLabel ? h('span', { className: 'dspa-badge ' + badgeClass(t.flag) }, t.flagText) : null),
                h('h3', null, t.title),
                h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', margin: '0 0 8px', fontSize: '13px' } },
                  h('span', { style: { color: 'var(--p-muted)' } }, '主线'),
                  h(Dropdown, { label: '所属主线', value: t.streamId || '', placeholder: '未归类', options: [{ value: '', label: '未归类' }].concat(streams.map((st) => ({ value: st.id, label: st.title }))), onChange: (v) => run('taskSetStream', { id: t.id, streamId: v }) }),
                  t.state === 'doing' && t.flagText !== '等外部' ? h('button', { type: 'button', className: 'dspa-link-btn', onClick: () => setWaitForm(waitForm.id === t.id ? { id: '', text: '', at: '' } : { id: t.id, text: t.waitFor || '', at: '' }) }, waitForm.id === t.id ? '收起' : '在等外部？设个提醒') : null),
                waitForm.id === t.id ? h('form', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', margin: '0 0 10px' }, onSubmit: async (e) => { e.preventDefault(); const at = waitForm.at ? new Date(waitForm.at).getTime() : 0; if (!waitForm.text.trim()) return; await run('setWait', { id: t.id, waitFor: waitForm.text.trim(), waitAt: at }, at ? '到点会在状态屏提醒你复查' : '已记下在等什么'); setWaitForm({ id: '', text: '', at: '' }) } },
                  h('input', { type: 'text', value: waitForm.text, placeholder: '在等什么，如等环境恢复、等评审回复', 'aria-label': '在等什么', onChange: (e) => setWaitForm({ ...waitForm, text: e.target.value }), style: { flex: '1 1 180px' } }),
                  h(DateTimeField, { label: '复查时间', value: waitForm.at, onChange: (v) => setWaitForm({ ...waitForm, at: v }) }),
                  h('button', { type: 'submit', className: 'dspa-btn primary small' }, '记下并在到点时提醒'),
                  h('button', { type: 'button', className: 'dspa-btn small', onClick: () => setWaitForm({ id: '', text: '', at: '' }) }, '取消')) : null,
                t.flagText === '等外部' ? h('p', { className: 'dspa-hint', style: { margin: '0 0 8px' } }, '在等：' + (t.waitFor || '外部条件') + '。' + (t.waitAt ? '到 ' + new Date(t.waitAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' 会在状态屏提醒你复查。' : '没设复查时间。')) : null,
                t.flagText === '到点复查' ? h('div', { className: 'dspa-actions', style: { margin: '0 0 10px' } },
                  h('button', { type: 'button', className: 'dspa-btn primary small', onClick: () => run('waitContinue', { id: t.id }, '已让 Worker 继续') }, '继续执行'),
                  h('button', { type: 'button', className: 'dspa-btn small', onClick: () => run('setWait', { id: t.id, waitFor: t.waitFor || '外部条件', waitAt: Date.now() + 24 * 3600 * 1000 }, '好，明天再提醒') }, '延后一天'),
                  h('button', { type: 'button', className: 'dspa-btn small', onClick: () => run('shelveTask', { id: t.id }, '已搁置') }, '先搁置')) : null,
                t.goal ? h('div', { className: 'dspa-card compact', style: { margin: '10px 0', background: 'var(--p-surface2)' } },
                  h('span', { className: 'dspa-eyebrow' }, '目标'),
                  h('p', { style: { fontSize: '14px', lineHeight: 1.7, margin: '4px 0 0' } }, t.goal)) : null,
                t.steps && t.steps.length ? h('div', { className: 'dspa-card compact', style: { margin: '10px 0', background: 'var(--p-surface2)' } },
                  h('span', { className: 'dspa-eyebrow' }, '本次要走的步骤'),
                  h('ol', { className: 'dspa-steps', style: { margin: '6px 0 0', paddingLeft: '20px', fontSize: '13px', lineHeight: 1.8 } }, t.steps.map((s, i) => h('li', { key: i }, s)))) : null,
                (t.progress && t.progress.length) || t.currentActivity ? h('div', { className: 'dspa-card compact', style: { margin: '10px 0', background: 'var(--p-surface2)' } },
                  h('span', { className: 'dspa-eyebrow' }, t.flag === 'done' ? '执行过程' : '当前正在做什么'),
                  t.currentActivity ? h('p', { style: { fontSize: '13px', margin: '4px 0 0' } }, h('strong', null, t.currentActivity)) : null,
                  (t.progress || []).slice(-6).reverse().map((p, i) => h('p', { key: i, className: 'dspa-hint', style: { fontSize: '12px', margin: '4px 0 0' } }, (new Date(p.at).getHours() < 10 ? '0' : '') + new Date(p.at).getHours() + ':' + (new Date(p.at).getMinutes() < 10 ? '0' : '') + new Date(p.at).getMinutes() + ' · ' + p.text))) : null,
                h('p', { className: 'detail-desc' }, t.detail),
                t.evidence && t.evidence !== '证据：无' ? h('div', { className: 'dspa-evidence' }, h('span', { className: 'dspa-evidence-label' }, '依据'), h('span', null, t.evidence.replace(/^证据：/, ''))) : null,
                t.error ? h('div', { className: 'dspa-card compact', style: { marginBottom: '14px', background: '#fff4ef', borderColor: '#e8a08a' } },
                  h('span', { className: 'dspa-eyebrow' }, '出问题了'),
                  h('p', { style: { fontSize: '13px', lineHeight: 1.7, margin: '4px 0 0', whiteSpace: 'pre-wrap' } }, t.error),
                  h('p', { className: 'dspa-hint', style: { margin: '6px 0 0' } }, '可以点下方「重新执行」让 Worker 重做，或打开它的会话看看卡在哪。')) : null,
                t.autoAnswers && t.autoAnswers.length ? h('div', { className: 'dspa-card compact', style: { marginBottom: '14px', background: 'var(--p-surface2)' } },
                  h('span', { className: 'dspa-eyebrow' }, '秘书代你回答过的问题'),
                  t.autoAnswers.map((a, i) => h('p', { key: i, style: { fontSize: '13px', lineHeight: 1.7, margin: '4px 0 0' } }, '问：' + a.question.replace(/\n/g, ' ') + '  → 答：' + (a.answers || []).map(x => (x.selected || []).join('、') || x.custom || '').join('；') + (a.why ? '（' + a.why + '）' : '')))) : null,
                t.retries ? h('p', { className: 'dspa-hint', style: { margin: '0 0 8px' } }, '这个任务 Worker 自动重试过 ' + t.retries + ' 次（第一次报错会先自己再试一次）。') : null,
                t.report ? h('div', { className: 'dspa-card compact', style: { marginBottom: '14px', background: 'var(--p-surface2)' } },
                  h('span', { className: 'dspa-eyebrow' }, 'Worker 汇报'),
                  h('p', { style: { fontSize: '13px', lineHeight: 1.7, margin: '0 0 6px', whiteSpace: 'pre-wrap' } }, t.report)) : null,
                t.owner === 'human' && t.status === 'open' ? h('div', { className: 'dspa-card compact', style: { marginBottom: '14px', background: 'var(--p-surface2)' } },
                  h('span', { className: 'dspa-eyebrow' }, t.kind === 'suggestion' ? '给你的建议' : '派给你的任务'),
                  t.detail ? h('p', { style: { fontSize: '13px', margin: '4px 0' } }, t.detail) : null,
                  t.reason ? h('p', { className: 'dspa-hint', style: { margin: '4px 0' } }, '理由：' + t.reason) : null,
                  (t.suggestion && typeof t.suggestion === 'object') ? h('div', { style: { fontSize: '12px', lineHeight: 1.7 } },
                    t.suggestion.gap ? h('p', { style: { margin: '2px 0' } }, '差距：' + t.suggestion.gap) : null,
                    t.suggestion.benefit ? h('p', { style: { margin: '2px 0' } }, '好处：' + t.suggestion.benefit) : null,
                    t.suggestion.how ? h('p', { style: { margin: '2px 0' } }, '怎么做：' + t.suggestion.how) : null,
                    t.suggestion.risk ? h('p', { style: { margin: '2px 0' } }, '风险：' + t.suggestion.risk) : null) : null,
                  h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' } }, (t.options || []).map((o) => h('button', { key: o.value, type: 'button', className: 'dspa-btn small' + (o.value === t.recommend ? ' primary' : ''), onClick: () => run('humanAnswer', { id: t.id, value: o.value }, '已回复：' + o.label) }, o.label)))) : null,
                t.retro ? h('div', { className: 'dspa-card compact', style: { marginBottom: '14px', background: 'var(--p-surface2)' } },
                  h('span', { className: 'dspa-eyebrow' }, '复盘'),
                  t.retro.error ? h('p', { className: 'dspa-hint' }, '复盘没跑成：' + t.retro.error + '（可点下面再跑一次）') : null,
                  (!t.retro.findings || !t.retro.findings.length) ? h('p', { style: { fontSize: '13px', margin: '4px 0 0' } }, '这次没有发现值得改的点。') : t.retro.findings.map((f, i) => h('div', { key: i, style: { marginTop: '6px', fontSize: '13px', lineHeight: 1.7 } }, h('strong', null, f.dimension + ' · ' + f.type + '：'), f.suggestion, f.evidence ? h('div', { className: 'dspa-hint', style: { fontSize: '12px' } }, '依据：' + f.evidence) : null))) : null,
                (t.learning && t.learning.length) ? h('div', { className: 'dspa-card compact', style: { marginBottom: '14px', background: 'var(--p-surface2)' } }, h('span', { className: 'dspa-eyebrow' }, '学到的'), t.learning.map((l, i) => h('p', { key: i, style: { fontSize: '12px', margin: '4px 0 0' } }, (l.applied ? '已自动应用' : '已派任务等你确认') + '：' + l.target + (l.ref ? ' · ' + l.ref : ''), (l.applied && l.name) ? h('button', { type: 'button', className: 'dspa-btn small', style: { marginLeft: '6px' }, onClick: () => run('revertLearning', { name: l.name }, '已回退') }, '回退') : null))) : null,
                t.approvalId ? h('p', { className: 'dspa-hint', style: { margin: '0 0 8px' } }, '这个任务在执行你批准的审批，结果会回写到审批页。') : null,
                t.sessionId ? h('div', { style: { marginBottom: '14px' } },
                  h('button', { type: 'button', className: 'dspa-btn small', onClick: () => openSession(t.sessionId) }, '打开执行这个任务的会话'),
                  h('p', { className: 'dspa-hint', style: { margin: '6px 0 0' } }, '里面能看到 Worker 的全部过程与工具调用。')) : null,
                h('div', { className: 'acts' }, acts, (t.owner !== 'human' && (t.state === 'done' || t.state === 'shelved')) ? h('button', { type: 'button', className: 'dspa-btn small', onClick: () => run('retroRun', { id: t.id }, '已重新复盘') }, t.retro ? '重新复盘' : '复盘') : null),
                t.flag === 'done' ? h('form', { className: 'dspa-feedback', onSubmit: async (e) => { e.preventDefault(); const el = e.currentTarget.querySelector('input'); const v = (el.value || '').trim(); if (!v) return; const r = await run('taskFeedback', { id: t.id, text: v }, '已把反馈发给 Worker，它会继续改'); if (r) el.value = '' } },
                  h('input', { type: 'text', placeholder: '不满意？写一句反馈让 Worker 继续改…', 'aria-label': '给 Worker 的反馈' }),
                  h('button', { type: 'submit', className: 'dspa-btn small' }, '让 Worker 改')) : null) : h('p', { className: 'dspa-hint' }, '点左边的任务卡片看详情、验收或让它重做。'))),
          shelved.length ? h('details', { className: 'dspa-fold', open: true },
            h('summary', null, '已搁置（' + shelved.length + ' 项）· 不影响其他任务'), shelved.map(taskCard)) : null,
          done.length ? h('details', { className: 'dspa-fold' },
            h('summary', null, '已完成（' + done.length + ' 项）'), done.map(taskCard)) : null)
      }

      const memoryView = () => {
        const ov = ovState
        const cat = ov.category || ''
        const items = ov.items || []
        const summary = ov.summary
        const cleanMd = (text) => String(text || '').replace(/<!--[\s\S]*?-->/g, '').trim()
        const parseProfile = (text) => {
          const raw = cleanMd(text)
          const lines = raw.split('\n').map(x => x.trim()).filter(Boolean)
          let name = ''
          const rows = []
          for (const line of lines) {
            if (!name && line.startsWith('# ')) { name = line.slice(2).trim(); continue }
            const m = line.match(/^[-*]\s*([^：:]{1,16})[：:]\s*(.+?)(?:\s*[（(]as of ([^)）]+)[)）])?$/)
            if (m) rows.push({ label: m[1].trim(), text: m[2].trim(), asOf: (m[3] || '').trim() })
          }
          if (!name && lines[0]) name = lines[0].replace(/^#+\s*/, '').slice(0, 40)
          return { name, rows }
        }
        const OV_CATS = [
          { key: 'preferences', label: '偏好', desc: '长期偏好、沟通方式和做事习惯' },
          { key: 'entities', label: '实体', desc: '人、项目、产品、文档等长期对象' },
          { key: 'events', label: '事件', desc: '重要事件、决策与时间节点' },
          { key: 'experiences', label: '经验', desc: '做过的事里沉淀的方法和教训' },
        ]
        const OV_SECONDARY = [
          { key: 'cases', label: '案例', desc: '问题与解决过程' },
          { key: 'trajectories', label: '任务轨迹', desc: '任务执行记录' },
        ]
        const allCats = OV_CATS.concat(OV_SECONDARY)
        const catOf = (key) => allCats.find(x => x.key === key) || null
        const relOf = (uri) => String(uri || '').replace('viking' + '://user/default/memories/', '')
        const groupLabel = (m) => {
          const rel = relOf(m.uri)
          if (rel === 'profile.md') return '长期身份 · profile'
          if (rel === 'soul.md') return '自我认知 · soul'
          if (rel === 'identity.md') return '助手身份 · identity'
          const parts = rel.split('/')
          const top = parts[0]
          const c = catOf(top)
          const head = c ? c.label : top
          const sub = parts.slice(1, -1).join(' / ')
          return sub ? head + ' · ' + sub : head
        }
        const titleOf = (m) => String(m.name || '').replace(/\.md$/, '')
        const fmtDate = (iso) => {
          const d = new Date(iso)
          if (!Number.isFinite(d.getTime())) return ''
          return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
        }
        const profile = summary ? parseProfile(summary.profile) : { name: '', rows: [] }
        const soulText = summary ? cleanMd(summary.soul).split('\n').filter(x => x && !x.startsWith('#')).join('\n').trim() : ''
        const countOf = (key) => summary && summary.byCategory ? (Number(summary.byCategory[key]) || 0) : 0
        const goCat = (key) => loadOv({ query: '', category: key, offset: 0 })
        const about = summary ? h('section', { className: 'dspa-ov-about', 'aria-label': '长期身份' },
          h('div', { className: 'dspa-ov-about-head' },
            h('span', { className: 'dspa-ov-eyebrow' }, '长期身份'),
            h('h3', { className: 'dspa-ov-name' }, profile.name || '关于你'),
            h('span', { className: 'dspa-ov-sub' }, '来自 OpenViking profile.md' + (summary.profileModTime ? ' · 更新于 ' + fmtDate(summary.profileModTime) : ''))),
          profile.rows.length
            ? h('div', { className: 'dspa-ov-profile' }, profile.rows.map((row, i) => h('div', { key: i, className: 'dspa-ov-item' },
                h('div', { className: 'dspa-ov-item-top' },
                  h('span', { className: 'dspa-ov-label' }, row.label),
                  row.asOf ? h('span', { className: 'dspa-ov-asof' }, '截至 ' + row.asOf) : null),
                h('p', { className: 'dspa-ov-text' }, row.text))))
            : h('p', { className: 'dspa-ov-sub' }, 'OpenViking 里还没有长期身份画像。'),
          soulText ? h('details', { className: 'dspa-ov-fold' },
            h('summary', null, '底线与自我认知（soul.md）'),
            h('div', { className: 'dspa-ov-fold-body' }, h('pre', { className: 'dspa-ov-soul' }, soulText))) : null) : null
        const tiles = summary && !ov.query && !cat ? h('div', { className: 'dspa-ov-tiles', role: 'group', 'aria-label': '记忆分类' },
          OV_CATS.map(c => h('button', { key: c.key, type: 'button', className: 'dspa-ov-tile', onClick: () => goCat(c.key) },
            h('span', { className: 'dspa-ov-tile-top' },
              h('span', { className: 'dspa-ov-tile-name' }, c.label),
              h('span', { className: 'dspa-ov-tile-count' }, countOf(c.key) + ' 条')),
            h('span', { className: 'dspa-ov-tile-desc' }, c.desc)))) : null
        const secondary = summary && !ov.query && !cat && OV_SECONDARY.some(c => countOf(c.key)) ? h('details', { className: 'dspa-ov-quiet' },
          h('summary', null, '工作记录（' + OV_SECONDARY.filter(c => countOf(c.key)).map(c => c.label + ' ' + countOf(c.key)).join(' · ') + '）'),
          h('div', { className: 'dspa-ov-quiet-row' }, OV_SECONDARY.filter(c => countOf(c.key)).map(c => h('button', { key: c.key, type: 'button', className: 'dspa-btn small', onClick: () => goCat(c.key) }, '看' + c.label)))) : null
        const pills = h('div', { className: 'dspa-gate-filters', role: 'group', 'aria-label': '按类别浏览' },
          h('button', { type: 'button', className: 'dspa-gate-filter', 'aria-pressed': !cat && !ov.query ? 'true' : 'false', onClick: () => loadOv({ query: '', category: '', offset: 0 }) }, '概览'),
          OV_CATS.map(c => h('button', { key: c.key, type: 'button', className: 'dspa-gate-filter', 'aria-pressed': cat === c.key && !ov.query ? 'true' : 'false', onClick: () => goCat(c.key) }, c.label)),
          cat && !ov.query && OV_SECONDARY.some(c => c.key === cat) ? h('button', { key: 'cur', type: 'button', className: 'dspa-gate-filter', 'aria-pressed': 'true', onClick: () => goCat(cat) }, catOf(cat).label) : null)
        const showOverview = !cat && !ov.query
        const cards = h('div', { className: 'dspa-mem-grid' },
          items.map((m) => h('div', { key: m.uri, className: 'dspa-mem-card' },
            h('div', { className: 'dspa-ov-card-head' },
              h('span', { className: 'dspa-ov-group' }, groupLabel(m)),
              m.score !== undefined ? h('span', { className: 'dspa-basis-tag' }, '相关度 ' + Math.round(m.score * 100) + '%') : null),
            h('h4', { className: 'dspa-ov-title' }, titleOf(m)),
            m.abstract && !/Directory abstract is not ready/i.test(m.abstract) ? h('p', { className: 'dspa-ov-abs' }, m.abstract) : null,
            h('div', { className: 'dspa-actions' },
              h('button', { type: 'button', className: 'dspa-btn small', onClick: () => loadOvRead(m.uri) }, ov.readUri === m.uri && ov.readText ? '收起全文' : '看全文'),
              ov.readUri === m.uri && ov.readText ? h('span', { className: 'dspa-ov-src', style: { fontSize: '12px', color: 'var(--p-muted)' } }, relOf(m.uri)) : null),
            ov.readUri === m.uri && ov.readText ? h('pre', { className: 'dspa-ov-full' }, ov.readText) : null)))
        return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '记忆'), h('p', null, 'OpenViking 用户记忆的只读视图：先看你是谁，再看偏好、实体、事件和经验')),
          h('div', { className: 'dspa-ov-top' },
            h('form', { className: 'dspa-ov-search', onSubmit: (e) => { e.preventDefault(); const q = (ov.query || '').trim(); if (q) loadOv({ query: q, category: '', offset: 0 }) } },
              h('input', { type: 'text', placeholder: '搜索记忆，比如「沟通偏好」「DSH」…', 'aria-label': '搜索 OpenViking 记忆', value: ov.query || '', onChange: (ev) => setOvState((s) => ({ ...s, query: ev.target.value })) }),
              h('button', { type: 'submit', className: 'dspa-btn primary small' }, '搜索'),
              ov.query ? h('button', { type: 'button', className: 'dspa-btn small', onClick: () => loadOv({ query: '', category: '', offset: 0 }) }, '清空搜索') : null),
            summary ? h('span', { className: 'dspa-ov-sub' }, '用户记忆共 ' + summary.total + ' 条') : null),
          ov.error ? h('div', { className: 'dspa-card compact' }, h('p', null, '读不到 OpenViking：' + ov.error)) : null,
          about,
          pills,
          showOverview ? tiles : null,
          showOverview ? secondary : null,
          ov.loading ? h('p', { className: 'dspa-hint' }, '正在读 OpenViking…') : null,
          !showOverview && !ov.loading && !ov.error && items.length === 0 ? h('div', { className: 'dspa-card compact' }, h('p', null, ov.query ? 'OpenViking 里没搜到相关的记忆。' : '这个分类下还没有记忆。')) : null,
          showOverview ? null : cards,
          ov.hasMore && !ov.query ? h('div', { className: 'dspa-actions' }, h('button', { type: 'button', className: 'dspa-btn small', onClick: () => loadOv({ query: '', category: cat, offset: items.length }) }, '再看更多')) : null)
      }

      const routinesView = () => {
        const fmtNext = (iso) => { if (!iso) return ''; const t = Date.parse(iso); if (!Number.isFinite(t)) return String(iso); const d = new Date(t); return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) }
        const label = (e) => {
          if (e.kind === 'daily') return '每天'
          if (e.kind === 'weekly') return '每周'
          if (e.kind === 'every') return '每隔一段时间'
          if (e.kind === 'cron' || e.kind === 'rrule') return '按计划重复'
          return '一次性'
        }
        return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '例程'), h('p', null, '就是 DSH 自己的定时任务（自动化）；这里只读列表、可暂停/恢复/立刻跑一次')),
          schedules.error ? h('div', { className: 'dspa-card compact' }, h('p', null, '读不到 DSH 定时任务：' + schedules.error)) : null,
          schedules.loading && !schedules.items.length ? h('p', { className: 'dspa-hint' }, '正在读…') : null,
          !schedules.loading && !schedules.error && schedules.items.length === 0 ? h('div', { className: 'dspa-card compact' }, h('p', null, '还没有定时任务。你可以在 DSH 里新建自动化，或让秘书在对话里帮你建。')) : null,
          schedules.items.map((r) => h('div', { key: r.id, className: 'dspa-routine' },
            h('div', null,
              h('h3', null, r.title || '未命名', h('span', { className: 'dspa-badge ' + (r.status === 'active' ? 'run' : 'done'), style: { marginLeft: '8px', verticalAlign: 'middle' } }, r.status === 'active' ? '启用中' : r.status === 'paused' ? '已暂停' : '已结束')),
              h('p', null, (r.prompt || '').slice(0, 120)),
              h('p', { className: 'dspa-hint', style: { marginTop: '4px' } }, label(r) + (r.nextAt ? ' · 下次 ' + fmtNext(r.nextAt) : '') + (r.lastDelivery ? ' · 上次送达 ' + fmtNext(r.lastDelivery.deliveredAt || r.lastDelivery.scheduledAt) : ' · 尚未送达过'))),
            h('div', { className: 'dspa-routine-side' },
              h('button', { type: 'button', className: 'dspa-btn small', onClick: async () => { const res = await api('scheduleRun', { id: r.id }); if (res.ok) { showToast('已触发一次「' + r.title + '」'); loadSchedules() } else showToast('没跑起来：' + (res.error || '')) } }, '立即运行'),
              r.status !== 'ended' ? h('button', { type: 'button', role: 'switch', 'aria-checked': r.status === 'active' ? 'true' : 'false', 'aria-label': '开关：' + r.title, className: 'dspa-switchbtn', onClick: async () => { const res = await api('scheduleEdit', { id: r.id, op: 'toggle', active: r.status !== 'active' }); if (res.ok) { showToast(r.title + (r.status === 'active' ? ' 已暂停' : ' 已恢复')); loadSchedules() } else showToast('没改成：' + (res.error || '')) } },
                h('i', { 'aria-hidden': 'true' })) : null))))
      }

      const approvalsView = () => h('div', null,
        h('div', { className: 'dspa-page-head' }, h('h2', null, '审批'), h('p', null, '只有需要你点头的事；批准前不会执行')),
        state.approvals.length === 0 ? h('div', { className: 'dspa-card compact' }, h('p', null, '现在没有等你批准的事。需要你点头的动作（推送、发布、删除等）会出现在这里。')) : null,
        state.approvals.map((a) => {
          const expired = isExpiredOf(state, a)
          const statusText = a.state === 'pending' ? (expired ? '已过期作废' : (a.execTaskId ? '执行中' : '待你批准')) : a.state
          return h('div', { key: a.id, className: 'dspa-approval' + (expired ? ' expired' : '') },
            h('div', { className: 'dspa-approval-head' },
              h('h3', null, a.title),
              h('span', { className: 'dspa-badge ' + ((a.state === 'pending' && !a.execTaskId && !expired) || a.state === '执行中' ? 'run' : a.state === '执行失败' ? 'wait' : (a.state === 'pending' || a.state === '已驳回') ? 'done' : 'done') }, statusText)),
            a.boundTitle ? h('p', { className: 'dspa-approval-bound' }, '属于任务：' + a.boundTitle + ' · 做这件事的人不能替你改内容') : null,
            h('p', null, a.reason + (a.expires ? ' ' + a.expires + ' 前有效，过了作废，要办会重新问你。' : '')),
            a.state === 'pending' && expired ? h('p', { className: 'dspa-gate-note' }, '现在已经过了有效期，这条申请作废，不会执行；需要办的话我会重新问你。') : null,
            a.payload && a.payload.length ? h('details', null,
              h('summary', null, '将要做的那件事：' + a.title + '（点开看全文）'),
              h('dl', { className: 'dspa-payload' }, a.payload.flatMap((pair, i) => [h('dt', { key: 't' + i }, pair[0]), h('dd', { key: 'd' + i }, pair[1])]))) : null,
            a.lockNote ? h('p', { className: 'dspa-lock-note' }, a.lockNote) : null,
            a.execReport ? h('div', { className: 'dspa-card compact', style: { margin: '8px 0', background: 'var(--p-surface2)' } },
              h('span', { className: 'dspa-eyebrow' }, '执行汇报'),
              h('p', { style: { fontSize: '13px', lineHeight: 1.7, margin: '4px 0 0', whiteSpace: 'pre-wrap' } }, a.execReport),
              a.execTaskId ? h('button', { type: 'button', className: 'dspa-btn small', style: { marginTop: '8px' }, onClick: () => { setSelectedTask(a.execTaskId); switchTab('tasks') } }, '看执行这个动作的任务') : null) : null,
            a.state === 'pending' && a.execTaskId ? h('p', { className: 'dspa-gate-note' }, '已批准，Worker 正在执行；结果会显示在这里和任务页。') : null,
            h('div', { className: 'dspa-actions' },
              a.state === 'pending' && !a.execTaskId && !expired ? [
                h('button', { key: 'ok', type: 'button', className: 'dspa-btn primary small', onClick: () => run('approve', { id: a.id }, '已批准，已交给 Worker 执行') }, '批准并原样执行'),
                h('button', { key: 'no', type: 'button', className: 'dspa-btn small', onClick: () => run('reject', { id: a.id }, '已驳回') }, '驳回')] : null,
              a.state === 'pending' && expired ? h('button', { key: 'again', type: 'button', className: 'dspa-btn small', onClick: () => run('reapply', { id: a.id }, '已重新申请，等你批准') }, '让助理重新申请') : null))
        }))

      const gateView = () => {
        const list = state.gate.filter(x => gateFilter === 'all' || x.status === gateFilter)
        const field = (key, label, min, max) => h('div', { key, className: 'dspa-gate-field' }, label,
          h(NumberStepper, { label, value: g[key], min, max, onChange: (v) => { if (key === 'quietStart' || key === 'quietEnd') setOverride(false); api('settings', { [key]: v }).catch(() => {}) } }))
        return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '通知记录'), h('p', null, '每条想告诉你的消息都过一遍筛子；为什么说了、为什么没说，都记着')),
          h('div', { className: 'dspa-gate-grid' },
            h('div', null,
              h('div', { className: 'dspa-clock-row' }, h('span', null, '现在：', h('strong', null, nowLabel), '（真实时间，自动走）')),
              h('div', { className: 'dspa-gate-filters', role: 'group', 'aria-label': '按处理结果筛选' },
                FILTERS.map(([key, label]) => h('button', { key, type: 'button', className: 'dspa-gate-filter', 'aria-pressed': gateFilter === key ? 'true' : 'false', onClick: () => setGateFilter(key) }, label))),
              h('div', { className: 'dspa-stack' },
                list.length === 0 ? h('p', { className: 'dspa-gate-empty' }, '这个分类下暂时没有记录。') : list.map((x) => h('div', { key: x.id, className: 'dspa-gate-card' + (x.status === 'suppressed' ? ' suppressed' : '') },
                  h('div', { className: 'dspa-gate-top' },
                    h('span', { className: 'dspa-tier ' + x.tier }, TIER_LABEL[x.tier] || x.tier),
                    h('span', { className: 'dspa-badge ' + (x.status === 'delivered' ? 'run' : x.status === 'deferred' ? 'wait' : 'done') }, x.statusLabel || STATUS_LABEL[x.status] || x.status),
                    h('span', { className: 'dspa-gate-time' }, x.time)),
                  h('h3', null, x.title),
                  h('details', { className: 'dspa-gate-more' },
                    h('summary', null, x.reason),
                    h('div', { className: 'dspa-gate-more-body' },
                      x.source ? h('p', { className: 'dspa-gate-source' }, '来自：' + x.source) : null,
                      x.evidence ? h('p', { className: 'dspa-gate-ev' }, x.evidence) : null)))))
            ),
            h('div', { className: 'dspa-stack' },
              h('div', { className: 'dspa-card' },
                h('h3', null, '四档，不是二选一'),
                h('p', { className: 'dspa-gate-legend' }, h('span', { className: 'dspa-tier now' }, '立刻告知'), '更早知道会改变你能做的决定：临近截止、挡住你的拍板、外部审批。'),
                h('p', { className: 'dspa-gate-legend' }, h('span', { className: 'dspa-tier inapp' }, '只放应用内'), '有用但不必弹窗：刚做完、结果可随时看。不确定时优先选它。'),
                h('p', { className: 'dspa-gate-legend' }, h('span', { className: 'dspa-tier digest' }, '攒进摘要'), '例行更新，不单独说，进下一次早晚简报。'),
                h('p', { className: 'dspa-gate-legend' }, h('span', { className: 'dspa-tier suppress' }, '压掉'), '重复、已解决、没有新信息、无关、证据不足。压掉也要留下原因和依据。')),
              h('div', { className: 'dspa-card' },
                h('h3', null, '闸门设置'),
                h('p', { className: 'dspa-gate-note', style: { margin: '0 0 10px' } }, '改了立刻生效：安静时段或超过每日上限时，右栏和“今天”先不弹问题，只留一句“到点再说”，到点自动恢复；每天 0 点重置提醒计数。'),
                field('quietStart', '安静时段开始', 0, 23),
                field('quietEnd', '安静时段结束', 0, 23),
                field('cooldownMin', '两次提醒至少隔', 0, 1440),
                field('dailyLimit', '一天最多主动弹', 0, 100),
                h('div', { style: { marginTop: '10px' } },
                  h('p', { className: 'dspa-gate-note', style: { margin: '0 0 6px' } }, '助理默认模型 / 思考强度 / 模式（对话和 Worker 都用它）'),
                  modelOpts && modelOpts.ok ? h('div', { className: 'dspa-gate-defaults' },
                    h(Dropdown, { label: '助理默认提供方', value: msForm.provider, options: (modelOpts.providers || []).map(p => ({ value: p.id, label: p.name || p.id })), onChange: async (pv) => { setMsForm((f) => ({ ...f, provider: pv })); try { const r = await api('modelOptions', { provider: pv }); if (r.ok) { setModelOpts(r); setMsForm((f) => ({ ...f, provider: pv, model: (r.models[0] && r.models[0].id) || f.model, reasoningEffort: f.reasoningEffort || (r.current && r.current.reasoningEffort) || '' })) } } catch {} } }),
                    h(Dropdown, { label: '助理默认模型', value: msForm.model, options: (modelOpts.models || []).map(m => ({ value: m.id, label: m.name || m.id })), onChange: (v) => setMsForm((f) => ({ ...f, model: v })) }),
                    h(Dropdown, { label: '助理默认思考强度', value: msForm.reasoningEffort, options: (modelOpts.efforts || []).map(e => ({ value: e.id, label: e.name || e.id })), onChange: (v) => setMsForm((f) => ({ ...f, reasoningEffort: v })) }),
                    h(Dropdown, { label: '助理默认模式', value: msForm.preset, options: (modelOpts.presets || []).map(p => ({ value: p.id, label: p.name || p.id, disabled: !!p.broken })), onChange: (v) => setMsForm((f) => ({ ...f, preset: v })) }),
                    h('button', { type: 'button', className: 'dspa-btn small', onClick: saveModelSettings }, '保存')) : h('p', { className: 'dspa-gate-note' }, modelOpts && modelOpts.error ? '读不到可选项：' + modelOpts.error : '正在读取可选模型…')),
                h('div', { className: 'dspa-gate-field dspa-ws-row', style: { marginTop: '8px' } },
                  h('span', null, '秘书工作区（Worker 执行目录）'),
                  h('input', { type: 'text', value: wsInput, placeholder: state.workspace || '', 'aria-label': '秘书工作区', onChange: (e) => setWsInput(e.target.value), style: { minWidth: '260px', flex: '1 1 260px' } }),
                  h('button', { type: 'button', className: 'dspa-btn small', onClick: saveWorkspace, disabled: !wsInput.trim() }, '保存')),
                h('p', { className: 'dspa-gate-note' }, '当前：' + (state.workspace || '（用插件配置的默认值）')),
                h('p', { className: 'dspa-gate-note' }, '早晚两份简报不算在这 ' + g.dailyLimit + ' 次里。改动立即生效，写进设置，不会因为重启丢掉。')))))
      }

      const activityView = () => {
        const ins = insight
        const bar = (value, max) => h('div', { style: { height: '6px', borderRadius: '3px', background: 'var(--p-surface2)', overflow: 'hidden', marginTop: '6px' } },
          h('div', { style: { width: Math.max(2, Math.round(value / Math.max(1, max) * 100)) + '%', height: '100%', background: 'var(--p-accent)', borderRadius: '3px' } }))
        if (!ins) return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '近况'), h('p', null, '来自本实例自己的会话与用量数据，只读')),
          h('div', { className: 'dspa-card compact' }, insightErr ? h('p', null, '读不到数据：' + insightErr) : h('p', null, '正在读…')))
        const maxCost = Math.max(1, ...(ins.cost.recent || []).map(d => d.costCny))
        const openSessionOf = (x) => openSession(x.id)
        return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '近况'), h('p', null, '来自本实例自己的会话与用量，只读，不会改任何东西')),
          h('div', { className: 'dspa-stack' },
            h('div', { className: 'dspa-stats' },
              h('div', { className: 'dspa-stat' }, h('span', { className: 'dspa-stat-num' }, ins.active.length), h('span', { className: 'dspa-stat-label' }, '最近 24 小时活跃会话')),
              h('div', { className: 'dspa-stat' }, h('span', { className: 'dspa-stat-num' }, '¥' + (Math.round(ins.cost.todayCny * 100) / 100)), h('span', { className: 'dspa-stat-label' }, '今天花费 · ' + ins.cost.todayCalls + ' 次调用')),
              h('div', { className: 'dspa-stat' }, h('span', { className: 'dspa-stat-num' }, '¥' + (Math.round(ins.cost.yesterdayCny * 100) / 100)), h('span', { className: 'dspa-stat-label' }, '昨天花费')),
              h('div', { className: 'dspa-stat' }, h('span', { className: 'dspa-stat-num' }, ins.counts.sessions), h('span', { className: 'dspa-stat-label' }, '本实例会话总数'))),
            h('div', { className: 'dspa-card compact' },
              h('h3', null, '最近 24 小时你在跑的会话（' + ins.active.length + '）· 点一行打开'),
              ins.active.length === 0 ? h('p', null, '24 小时内没有活跃会话。') : ins.active.map((x) => h('button', { key: x.id, type: 'button', className: 'dspa-active-row', onClick: () => openSessionOf(x) },
                h('span', { className: 'dspa-active-main' }, h('strong', null, x.title), h('small', null, x.cwd.replace('/data/ida/', '') + ' · ' + x.turns + ' 轮')),
                h('span', { className: 'dspa-active-ago' }, x.ago)))),
            ins.earlier.length ? h('details', { className: 'dspa-card compact' },
              h('summary', { style: { cursor: 'pointer', fontWeight: 600, fontSize: '14px' } }, '再往前 7 天内还活跃过（' + ins.earlier.length + '）'),
              ins.earlier.map((x) => h('button', { key: x.id, type: 'button', className: 'dspa-active-row', onClick: () => openSessionOf(x) },
                h('span', { className: 'dspa-active-main' }, h('strong', null, x.title), h('small', null, x.cwd.replace('/data/ida/', '') + ' · ' + x.turns + ' 轮')),
                h('span', { className: 'dspa-active-ago' }, x.ago)))) : null,
            h('div', { className: 'dspa-card compact' },
              h('h3', null, '近 7 天每天花了多少（台账值）'),
              (ins.cost.recent || []).length === 0 ? h('p', null, '还没有用量记录。') : ins.cost.recent.slice().reverse().map((d) => h('div', { key: d.date, className: 'dspa-cost-row' },
                h('span', { className: 'dspa-cost-day' }, d.date.slice(5)),
                h('span', { className: 'dspa-cost-bar' }, bar(d.costCny, maxCost)),
                h('span', { className: 'dspa-cost-num' }, '¥' + d.costCny + ' · ' + d.calls + ' 次 · ' + d.sessions + ' 个会话'))))))
      }

      const tabs = [['chat', '对话'], ['today', '今天'], ['activity', '近况'], ['tasks', '任务'], ['memory', '记忆'], ['routines', '例程'], ['approvals', '审批'], ['gate', '通知记录']]
      const body = tab === 'chat' ? chatView() : tab === 'today' ? todayView() : tab === 'activity' ? activityView() : tab === 'tasks' ? tasksView() : tab === 'memory' ? memoryView() : tab === 'routines' ? routinesView() : tab === 'approvals' ? approvalsView() : gateView()

      return h('div', { className: 'dspa-root' },
        h('style', null, CSS),
        h('div', { className: 'dspa-app' + (tab === 'chat' ? ' dspa-app-chat' : '') },
          h('nav', { className: 'dspa-tabs', role: 'tablist', 'aria-label': '人生搭子视图' },
            tabs.map(([key, label]) => h('button', { key, type: 'button', role: 'tab', className: 'dspa-tab', 'aria-selected': tab === key ? 'true' : 'false', onClick: () => switchTab(key) }, label))),
          h('main', { className: 'dspa-stage' }, body)),
        h('div', { className: 'dspa-toast' + (toast ? ' show' : ''), role: 'status', 'aria-live': 'polite' }, toast))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctxRef.current = ctx
        try { ctx.inject(['uiWorkspace'], (child) => { try { ctxRef.current = child } catch {} }) } catch {}
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-personal-agent: dictionaries')
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS, inject: () => ({}) }, App))
        try { ctx.inject(['sidebarRight', 'sidebarRightTabs'], (scope) => { try { const tabs = scope.get ? scope.get('sidebarRightTabs') : scope.sidebarRightTabs; if (tabs && typeof tabs.register === 'function') scope.effect(() => tabs.register({ id: STATUS_TAB_ID, kind: STATUS_KIND, title: () => '任务状态', keepMounted: true }), 'dsh-personal-agent: status tab') } catch (error) {} try { const slots = scope.get ? scope.get('slots') : scope.slots; if (slots && typeof slots.inject === 'function') slots.inject('sidebar.right.pane.tab', () => slots.register({ name: 'sidebar.right.pane.tab', key: STATUS_TAB_ID, locale: NS, inject: () => ({}) }, SecretaryStatusTab)) } catch (error) {} }) } catch (error) {}
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 27, label: () => '人生搭子', locale: NS }, PanelIcon))
      },
    }
  },
})
