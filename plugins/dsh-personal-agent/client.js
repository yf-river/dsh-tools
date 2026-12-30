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
    const WORKBENCH_ID = 'dsh-personal-agent-workbench'
    const ROUTE = '/plugin/dsh-personal-agent'
    const doneSourceMarkOf = (row) => String(row?.sourceMark || (row?.owner === 'human' ? '你已处理' : (row?.acceptedBy === 'secretary' ? '秘书验收通过' : row?.acceptedBy === 'user' ? '你验收通过' : '')))
    const doneMarkToneOf = (row) => String(row?.markTone || (row?.owner === 'human' ? 'is-human' : (row?.acceptedBy === 'secretary' ? 'is-secretary' : 'is-you')))
    const doneReportSectionsOf = (report) => {
      const sections = Array.isArray(report?.sections) ? report.sections : []
      const labels = ['做了什么', '结果/产出在哪', '怎么验证', '生效方式']
      return labels.map((label, i) => ({ label, text: String(sections[i]?.text || '') }))
    }
    function DoneReportModal({ row, onClose, onOpenArtifact }) {
      useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose() }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [onClose])
      const report = row.report || {}
      const artifacts = Array.isArray(row.artifacts) ? row.artifacts : []
      return h('div', { className: 'dspa-done-report-mask', role: 'presentation', onClick: (e) => { if (e.target === e.currentTarget) onClose() } },
        h('div', { className: 'dspa-done-report-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '附加报告' },
          h('button', { type: 'button', className: 'dspa-modal-close', 'aria-label': '关闭附加报告', title: '关闭', onClick: onClose }, '×'),
          h('div', { className: 'dspa-done-report-head' },
            h('h3', null, String(report.title || '最终完成了什么')),
            doneSourceMarkOf(row) ? h('span', { className: 'dspa-acceptor ' + doneMarkToneOf(row) }, h('span', { className: 'dspa-acceptor-mark', 'aria-hidden': 'true' }, doneMarkToneOf(row) === 'is-secretary' ? '秘' : '你'), doneSourceMarkOf(row)) : null),
          doneReportSectionsOf(report).map((x) => h('section', { key: x.label, className: 'dspa-done-report-section' },
            h('h4', null, x.label), h('p', null, x.text))),
          artifacts.length ? h('div', { className: 'dspa-done-report-foot' },
            h('h4', { style: { margin: '0 0 6px', font: '600 12px/1.5 var(--p-sans)', color: 'var(--p-accent)' } }, '原始交付说明'),
            h('div', { className: 'dspa-done-artifacts' }, artifacts.map(a => h('button', { key: a.path, type: 'button', className: 'dspa-done-artifact', onClick: (e) => { e.stopPropagation(); onOpenArtifact(row, a) } }, a.label)))) : null))
    }
    const doneSourceLinks = (row, onOpenArtifact) => {
      const artifacts = Array.isArray(row.artifacts) ? row.artifacts : []
      return artifacts.length ? h('div', { className: 'dspa-done-source-links' }, artifacts.map(a => h('button', { key: a.path, type: 'button', onClick: (e) => { e.stopPropagation(); onOpenArtifact(row, a) } }, a.label))) : null
    }
    const doneReportButton = (row, onOpen) => row.report
      ? h('div', { className: 'dspa-done-report-actions' }, h('button', { type: 'button', className: 'dspa-done-report-btn', 'aria-haspopup': 'dialog', onClick: (e) => { e.stopPropagation(); onOpen(row) } }, '附加报告'))
      : null
    // 把 Worker 汇报正文按固定小节拆开显示：固定四行 + 原要求核对 + 本次要求内改动 + 顺手发现并修的问题（旧汇报只有四行时原样显示）。
    const reportSectionsOf = (text) => {
      const out = { main: [], checks: [], inScope: [], incidental: [] }
      let cur = 'main'
      for (const line of String(text || '').split(/\r?\n/)) {
        const plain = line.replace(/\*\*/g, '').trim()
        const head = plain.match(/^(?:#{1,4}\s*)?(原要求核对|本次要求内改动|顺手发现并修的问题)(?:\s*[（(][^）)]*[）)])?\s*[:：]?\s*(.*)$/)
        if (head) {
          cur = head[1] === '原要求核对' ? 'checks' : (head[1] === '本次要求内改动' ? 'inScope' : 'incidental')
          if (head[2]) out[cur].push({ text: head[2], bullet: cur === 'checks' })
          continue
        }
        out[cur].push({ text: line, bullet: cur === 'checks' && /^\s*(?:[-*•]|\d+[.、)])\s*/.test(line) })
      }
      const trim = (arr) => { const a = arr.slice(); while (a.length && !String(a[0].text || '').trim()) a.shift(); while (a.length && !String(a[a.length - 1].text || '').trim()) a.pop(); return a }
      return { main: trim(out.main), checks: trim(out.checks), inScope: trim(out.inScope), incidental: trim(out.incidental) }
    }
    const reportSectionLine = (it, key, style) => it.bullet
      ? h('p', { key, style: { ...style, margin: '2px 0 0', paddingLeft: '0.9em', textIndent: '-0.9em' } }, '• ' + String(it.text || '').replace(/^\s*[-*•]\s*/, ''))
      : h('p', { key, style: { ...style, margin: '2px 0 0' } }, it.text)

    const zh = { panel: '人生搭子' }
    const en = { panel: 'Life Copilot' }

    const CSS = [
      '.dspa-root,.dspa-float-rail,.dspa-consult-overlay{--p-bg:#f5f1e8;--p-surface:#fffdf8;--p-surface2:#f7f3e8;--p-ink:#1b2821;--p-ink2:#33443a;--p-muted:#46544b;--p-line:#d9d2c1;--p-line2:#b8b09b;--p-accent:#a83a21;--p-accent-soft:#f7e4db;--p-green:#1d6047;--p-green-soft:#dcebe2;--p-amber:#6b4a0e;--p-amber-soft:#f3e7cc;--p-dark:#16241c;--p-dark-text:#f2efe3;--p-serif:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong",Georgia,serif;--p-sans:-apple-system,BlinkMacSystemFont,"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",system-ui,sans-serif}',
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
      '.dspa-rail-rowitem.dspa-rail-static{cursor:default}',
      '.dspa-rail-rowitem.dspa-rail-static:hover{border-color:var(--p-line);background:var(--p-surface2)}',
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
      '.dspa-task-head{display:flex;align-items:flex-start;gap:8px;min-width:0}',
      '.dspa-task-head h4{min-width:0;overflow-wrap:anywhere;flex:1 1 auto}',
      '.dspa-task-head .dspa-dot{margin-top:6px}',
      '.dspa-need-item + .dspa-need-item{border-top:1px solid var(--p-line);padding-top:8px;margin-top:8px}',
      '.dspa-need-sub{font-size:12px !important;line-height:1.6 !important;color:var(--p-ink2);overflow-wrap:anywhere}',
      '.dspa-detail-summary{display:flex;align-items:flex-start;gap:9px;min-width:0;margin-bottom:10px}',
      '.dspa-detail-summary .dspa-dot{margin-top:7px}',
      '.dspa-dot.wait{background:var(--p-amber);box-shadow:0 0 0 3px var(--p-amber-soft)}',
      '.dspa-dot.done{background:var(--p-amber);box-shadow:0 0 0 3px var(--p-amber-soft)}',
      '.dspa-dot.muted{background:var(--p-muted);box-shadow:0 0 0 3px var(--p-surface2)}',
      '.dspa-stage-state{margin-left:auto;font-size:11px;color:var(--p-muted);white-space:nowrap;font-weight:400;flex:none}',
      '.dspa-detail-raw{margin:10px 0 12px;border:1px dashed var(--p-line2);border-radius:11px;padding:8px 11px;background:var(--p-surface)}',
      '.dspa-detail-raw summary{cursor:pointer;font-size:12px;color:var(--p-ink2);font-weight:600;min-height:24px;display:flex;align-items:center}',
      '.dspa-detail-raw[open] summary{margin-bottom:6px}',
      '.dspa-detail-raw .detail-desc{margin:6px 0 8px}',
      '.dspa-secondary{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 10px}',
      '.dspa-detail-summary-main{min-width:0;flex:1 1 auto}',
      '.dspa-detail-summary-title{font-size:16px;font-weight:700;line-height:1.45;margin:0 0 2px;overflow-wrap:anywhere}',
      '.dspa-detail-summary-action{font-size:13px;line-height:1.55;color:var(--p-ink2);margin:0;overflow-wrap:anywhere}',
      '.dspa-detail-toggle{appearance:none;border:1px solid var(--p-line);background:var(--p-surface2);color:var(--p-ink2);border-radius:999px;padding:3px 10px;min-height:28px;font:12px var(--p-sans);cursor:pointer;flex:none;white-space:nowrap}',
      '.dspa-detail-toggle:hover,.dspa-detail-toggle[aria-expanded="true"]{border-color:var(--p-accent);color:var(--p-accent)}',
      '.dspa-detail-toggle:focus-visible{outline:2px solid var(--p-accent);outline-offset:2px}',
      '.dspa-need{background:var(--p-surface2);border:1px solid var(--p-line);border-radius:12px;padding:11px 13px;margin:12px 0}',
      '.dspa-need-title{font-size:12px;font-weight:600;letter-spacing:.04em;color:var(--p-accent);margin:0 0 6px}',
      '.dspa-need p{font-size:13px;line-height:1.65;margin:0 0 6px;color:var(--p-ink2);overflow-wrap:anywhere}',
      '.dspa-need .dspa-actions{margin-top:6px}',
      '.dspa-need-idle{font-size:13px;color:var(--p-muted);margin:0}',
      '.dspa-stage-box{background:var(--p-surface2);border:1px solid var(--p-line);border-radius:12px;padding:11px 13px;margin:0 0 12px}',
      '.dspa-stage-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:7px}',
      '.dspa-stage-head strong{font-size:13px;line-height:1.5}',
      '.dspa-stage-count{font-size:12px;color:var(--p-muted);white-space:nowrap}',
      '.dspa-stage-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:5px}',
      '.dspa-stage-item{display:flex;align-items:flex-start;gap:8px;font-size:13px;line-height:1.6;color:var(--p-muted);min-width:0}',
      '.dspa-stage-item span:last-child{overflow-wrap:anywhere;min-width:0}',
      '.dspa-stage-mark{flex:none;width:16px;height:16px;border-radius:50%;display:inline-grid;place-items:center;font-size:10px;line-height:1;margin-top:2px;border:1px solid var(--p-line2);background:var(--p-surface)}',
      '.dspa-stage-item.done{color:var(--p-ink2)}',
      '.dspa-stage-item.done .dspa-stage-mark{background:var(--p-green-soft);border-color:var(--p-green);color:var(--p-green);font-weight:700}',
      '.dspa-stage-item.doing{color:var(--p-accent);font-weight:600}',
      '.dspa-stage-item.doing .dspa-stage-mark{border-color:var(--p-accent);background:var(--p-accent-soft);color:var(--p-accent)}',
      '.dspa-stage-more{margin:6px 0 0}',
      '.dspa-detail .dspa-sub{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 10px;font-size:13px}',
      '.dspa-detail .dspa-sub-label{color:var(--p-muted);font-size:12px}',
      '.dspa-detail .detail-desc{margin:10px 0 12px;overflow-wrap:anywhere}',
      '.dspa-detail-body{min-width:0}',
      '.dspa-detail{max-height:calc(100vh - 96px);overflow-y:auto;overflow-x:hidden;scrollbar-width:thin}',
      '@media (max-width:980px){.dspa-detail{max-height:none;overflow-y:visible}}',
      '.dspa-detail-log{max-height:260px;overflow-y:auto;overflow-x:hidden}',
      '.dspa-detail-log p{overflow-wrap:anywhere}',
      '@media (max-width:640px){.dspa-detail{padding:14px}.dspa-detail-summary-title{font-size:15px}}',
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
      '.dspa-tier.silent{background:var(--p-green-soft);color:var(--p-green)}',
      '.dspa-tier.queryable{background:var(--p-line);color:var(--p-ink2)}',
      '.dspa-tier.exception{background:var(--p-amber-soft);color:#5c3f0a}',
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
'.dspa-topbar{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 22px 6px;flex-wrap:wrap}',
'.dspa-tabs{display:flex;flex-wrap:wrap;gap:2px;padding:0 22px;border-bottom:1px solid var(--p-line);align-items:center}',
'.dspa-stage{flex:1;padding:14px 22px 20px;min-height:0}',
'.dspa-split{display:flex;align-items:stretch;gap:0;height:calc(100vh - 172px);min-height:460px;width:100%}',
'.dspa-main-col{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;min-height:0;overflow-y:auto}',
'.dspa-rail{flex:1 1 auto;width:100%;min-width:0;height:100%;overflow-y:auto;border-radius:16px}',
'.dspa-rail-wrap{flex:0 0 auto}',
'.dspa-resizer{flex:0 0 16px;display:flex;align-items:center;justify-content:center;cursor:col-resize;touch-action:none;user-select:none;position:relative}',
'.dspa-resizer::after{content:"";position:absolute;top:10px;bottom:10px;left:50%;width:1px;transform:translateX(-50%);background:var(--p-line)}',
'.dspa-resizer::before{content:"";position:relative;z-index:1;width:4px;height:36px;border-radius:2px;background:var(--p-accent);opacity:0;transition:opacity .12s}',
'.dspa-resizer:hover::before,.dspa-resizer.active::before{opacity:.85}',
'.dspa-resizer:focus-visible{outline:2px solid var(--p-accent);outline-offset:-4px;border-radius:6px}',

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
'@keyframes dspa-blink{0%,80%,100%{opacity:.25}40%{opacity:1}}',
'.dspa-focus-form input{flex:1;min-width:0;border:1px solid var(--p-line2);background:#fff;border-radius:9px;padding:8px 10px;font:13px var(--p-sans);color:var(--p-ink);min-height:34px;outline:none}',
      '.dspa-focus-form input:focus{border-color:var(--p-accent);box-shadow:0 0 0 3px var(--p-accent-soft)}',
      '@media (max-width:640px){.dspa-composer-dock{gap:6px;flex-wrap:wrap}.dspa-dock-stats{gap:8px}.dspa-context-track{width:52px}.dspa-empty-chat h2{font-size:22px}.dspa-composer-bar{flex-wrap:wrap;row-gap:4px}.dspa-composer-bar .left{flex:1 1 100%;min-height:0}.dspa-composer-bar .left:empty{display:none}.dspa-composer-bar .right{margin-left:auto}.dspa-voice-status{white-space:normal;font-size:11px;line-height:1.4}.dspa-model-menu{min-width:min(240px,calc(100vw - 24px))}}',
      '@media (max-width:640px){.dspa-ov-profile,.dspa-ov-tiles{grid-template-columns:1fr}}',
'@media (max-width:980px){.dspa-split{flex-direction:column;height:auto;min-height:0}.dspa-main-col{overflow:visible}.dspa-rail-wrap{width:100%!important;height:auto!important;flex:none!important}.dspa-resizer{display:none}}',
      '.dspa-float-rail{position:fixed;top:70px;bottom:14px;right:14px;z-index:30;display:flex;align-items:stretch;max-width:calc(100vw - 28px)}',
      '.dspa-float-rail,.dspa-float-rail *,.dspa-float-rail *::before,.dspa-float-rail *::after{box-sizing:border-box}',
      '.dspa-float-rail button{font-family:inherit}',
      '.dspa-float-rail .dspa-rail{height:auto;width:auto;flex:1 1 auto;min-height:0;min-width:0;border-radius:16px;box-shadow:0 1px 2px rgb(27 40 33 / .06),0 16px 40px -18px rgb(27 40 33 / .28);background:var(--p-surface)}',
      '@media (max-width:980px){.dspa-float-rail{display:none}}',
      '.dspa-consult-overlay{position:fixed;top:64px;right:18px;z-index:40;display:flex;align-items:center;gap:10px;padding:8px 12px;border:1px solid var(--p-line2);border-radius:12px;background:var(--p-surface);box-shadow:0 8px 24px -14px rgb(27 40 33 / .35);font:13px var(--p-sans);max-width:calc(100vw - 36px)}',
      '.dspa-consult-overlay-label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:46vw;color:var(--p-ink2)}',
      '.dspa-open-chat{margin-right:10px;border:1px solid var(--p-line2);background:#fff;color:var(--p-ink);border-radius:999px;padding:6px 12px;font:13px var(--p-sans);cursor:pointer;white-space:nowrap;flex:none} .dspa-open-chat:hover{border-color:var(--p-accent);color:var(--p-accent)}',
      '.dspa-workbench-col{width:100%;height:calc(100vh - 172px);min-height:460px;overflow-y:auto}',
      '.dspa-header-workbench{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;margin-left:4px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));background:var(--dsw-alias-fill-tsp-secondary,rgba(0,0,0,.04));color:var(--dsw-alias-label-primary,#0f1115);border-radius:999px;font:12px var(--dsw-alias-font-sans,-apple-system,BlinkMacSystemFont,PingFang SC,sans-serif);cursor:pointer;white-space:nowrap;line-height:1} .dspa-header-workbench:hover{border-color:var(--dsw-alias-brand-primary,#4d6bfe);color:var(--dsw-alias-brand-primary,#4d6bfe)} .dspa-header-workbench svg{flex:none}',
      '/* ── v3 视觉系统：更安静的纸感、清晰的层级、统一的控件与节奏 ── */',
      '.dspa-root{--p-bg:#f4f0e6;--p-surface:#fffdf8;--p-surface2:#f6f2e8;--p-ink:#1b2620;--p-ink2:#34443a;--p-muted:#5b665e;--p-line:#e0d9c9;--p-line2:#c5bca6;--p-accent:#a83a21;--p-accent-soft:#f7e6dd;--p-green:#1d6047;--p-green-soft:#dfece4;--p-amber:#6b4a0e;--p-amber-soft:#f4e9d2;--p-shadow:0 1px 2px rgb(27 38 32 / .04),0 10px 24px -18px rgb(27 38 32 / .18);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans CJK SC","HarmonyOS Sans SC","Microsoft YaHei",system-ui,sans-serif;font-size:14px;line-height:1.65;color:var(--p-ink);letter-spacing:0}',
      '.dspa-root *{letter-spacing:inherit}',
      '.dspa-root ::selection{background:var(--p-accent-soft);color:var(--p-ink)}',
      '.dspa-root button{transition:background .14s ease,border-color .14s ease,color .14s ease,box-shadow .14s ease}',
      '.dspa-app{display:flex;flex-direction:column;min-height:100%}',
      '.dspa-chrome{position:sticky;top:0;z-index:6;display:flex;align-items:center;gap:14px;padding:12px 28px 10px;background:color-mix(in srgb,var(--p-bg) 92%,transparent);backdrop-filter:saturate(1.1) blur(10px);border-bottom:1px solid var(--p-line)}',
      '.dspa-chrome .dspa-open-chat{order:0;margin:0;display:inline-flex;align-items:center;gap:4px;height:32px;padding:0 12px;border-radius:999px;border:1px solid var(--p-line2);background:var(--p-surface);color:var(--p-ink2);font-size:12.5px;font-weight:500;flex:none}',
      '.dspa-chrome .dspa-open-chat:hover{border-color:var(--p-accent);color:var(--p-accent);background:#fff}',
      '.dspa-chrome-title{order:2;display:flex;flex-direction:column;align-items:flex-end;flex:none;margin-left:auto}',
      '.dspa-chrome-eyebrow{font-size:11.5px;color:var(--p-muted);letter-spacing:.08em;white-space:nowrap}',
      '.dspa-chrome-current{display:none}',
      '.dspa-chrome .dspa-tabs{order:1;flex:1 1 auto;min-width:0;display:flex;flex-wrap:nowrap;gap:2px;padding:0;border:0;overflow-x:auto;scrollbar-width:none;align-items:center}',
      '.dspa-chrome .dspa-tabs::-webkit-scrollbar{display:none}',
      '.dspa-tab{appearance:none;background:transparent;border:0;border-radius:999px;padding:0 12px;min-height:32px;height:32px;font-size:13px;font-weight:500;color:var(--p-ink2);cursor:pointer;white-space:nowrap;flex:none;display:inline-flex;align-items:center}',
      '.dspa-tab:hover{color:var(--p-ink);background:var(--p-surface2)}',
      '.dspa-tab[aria-selected="true"]{background:var(--p-dark);color:var(--p-dark-text);font-weight:600;border:0;box-shadow:0 1px 2px rgb(27 38 32 / .18)}',
      '.dspa-tab:focus-visible,.dspa-open-chat:focus-visible,.dspa-btn:focus-visible,.dspa-link-btn:focus-visible,.dspa-rnote-go:focus-visible,.dspa-seg-btn:focus-visible{outline:2px solid var(--p-accent);outline-offset:2px}',
      '.dspa-stage{padding:22px 28px 40px;min-width:0;max-width:100%;overflow-x:clip} .dspa-main-col{min-width:0;max-width:100%} .dspa-root{overflow-x:hidden}',
      '.dspa-workbench-col{height:auto;min-height:0;overflow:visible}',
      '.dspa-page-head{align-items:flex-end;margin-bottom:18px;gap:6px 20px}',
      '.dspa-page-head h2{font:700 26px/1.25 var(--p-serif);letter-spacing:-.01em;color:var(--p-ink)}',
      '.dspa-page-head p{font-size:12.5px;line-height:1.6;color:var(--p-muted);max-width:640px;text-align:right}',
      '.dspa-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--p-line2);background:var(--p-surface);color:var(--p-ink);border-radius:10px;padding:6px 13px;min-height:34px;font-size:13px;font-weight:500;line-height:1.3;cursor:pointer;white-space:nowrap;box-shadow:0 1px 0 rgb(27 38 32 / .03)}',
      '.dspa-btn:hover{border-color:var(--p-ink2);color:var(--p-ink);background:#fff}',
      '.dspa-btn.primary{background:var(--p-accent);border-color:var(--p-accent);color:#fffaf4;font-weight:600;box-shadow:0 1px 2px rgb(122 42 23 / .22),inset 0 1px 0 rgb(255 255 255 / .12)}',
      '.dspa-btn.primary:hover{background:#8f2f19;border-color:#8f2f19;color:#fff}',
      '.dspa-btn.small{min-height:30px;padding:4px 10px;font-size:12.5px;border-radius:9px}',
      '.dspa-btn.primary.small{font-weight:600}',
      '.dspa-btn.ghost{border-color:transparent;background:transparent;box-shadow:none;color:var(--p-muted)}',
      '.dspa-btn.ghost:hover{background:var(--p-surface2);border-color:transparent;color:var(--p-ink)}',
      '.dspa-btn.ghost.danger:hover{color:var(--p-accent);background:var(--p-accent-soft)}',
      '.dspa-btn:disabled{opacity:.48;cursor:default;box-shadow:none}',
      '.dspa-btn:disabled:hover{background:var(--p-surface);border-color:var(--p-line2);color:var(--p-ink)}',
      '.dspa-btn.primary:disabled:hover{background:var(--p-accent);border-color:var(--p-accent);color:#fffaf4}',
      '.dspa-btn.ghost:disabled:hover{background:transparent;border-color:transparent;color:var(--p-muted)}',
      '.dspa-link-btn{color:var(--p-accent);font-size:12.5px;font-weight:500;padding:4px 0;min-height:26px}',
      '.dspa-link-btn:hover{text-decoration:none;color:#8f2f19}',
      '.dspa-card{background:var(--p-surface);border:1px solid var(--p-line);border-radius:16px;padding:18px 20px;box-shadow:var(--p-shadow)}',
      '.dspa-card.compact{padding:16px 18px}',
      '.dspa-card h3{margin:0 0 6px;font-size:15.5px;font-weight:650;line-height:1.45;color:var(--p-ink)}',
      '.dspa-card p{margin:0 0 8px;font-size:13.5px;line-height:1.7;color:var(--p-ink2)}',
      '.dspa-card p:last-child{margin-bottom:0}',
      '.dspa-stack{gap:12px}',
      '.dspa-hint{font-size:12.5px;line-height:1.6;color:var(--p-muted)}',
      '.dspa-muted{font-size:12.5px;color:var(--p-muted);margin:0}',
      '.dspa-empty-state{display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;padding:38px 24px;background:var(--p-surface);border:1px dashed var(--p-line2);border-radius:16px;margin-bottom:14px}',
      '.dspa-empty-mark{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;background:var(--p-green-soft);color:var(--p-green);font-size:16px;font-weight:700;margin-bottom:4px}',
      '.dspa-empty-state strong{font-size:15px;font-weight:650;color:var(--p-ink)}',
      '.dspa-empty-state p{margin:0;font-size:12.5px;line-height:1.65;color:var(--p-muted);max-width:420px}',
      '.dspa-empty-state .dspa-btn{margin-top:8px}',
      '.dspa-toast{bottom:30px;border-radius:12px;padding:10px 18px;font-size:13px;background:var(--p-dark);color:var(--p-dark-text);box-shadow:0 12px 30px -10px rgb(15 25 19 / .5);z-index:80}',
      '/* rail */',
      '.dspa-float-rail .dspa-rail{padding:18px 18px 26px;gap:15px;border-radius:20px;border:1px solid var(--p-line);box-shadow:0 2px 4px rgb(27 38 32 / .05),0 24px 48px -28px rgb(27 38 32 / .35);background:var(--p-surface);scrollbar-width:thin;scrollbar-color:var(--p-line2) transparent}',
      '.dspa-rhead{display:flex;align-items:center;justify-content:flex-start;gap:10px;padding:2px 2px 0}',
      '.dspa-rhead-title{min-width:0}',
      '.dspa-rhead-title h2{margin:0;font:700 18px/1.3 var(--p-sans);color:var(--p-accent);letter-spacing:.08em;text-align:left}',
      '.dspa-rhint{margin:-4px 2px 0;padding:8px 11px;border-radius:10px;background:var(--p-green-soft);color:var(--p-green);font-size:12.5px;font-weight:500;line-height:1.5}',
      '.dspa-rerror{margin:-4px 2px 0;padding:8px 11px;border-radius:10px;background:var(--p-accent-soft);color:#7a2a17;font-size:12.5px;line-height:1.5}',
      '.dspa-rsec{padding-top:14px;border-top:1px solid var(--p-line);min-width:0}',
      '.dspa-rsec:first-of-type{border-top:0;padding-top:0}',
      '.dspa-rsec-head{display:flex;align-items:center;gap:8px;margin-bottom:9px;min-height:20px}',
      '.dspa-rsec-head h3{margin:0;font-size:13px;font-weight:700;color:var(--p-ink);letter-spacing:.01em}',
      '.dspa-rsec-count{font-size:11.5px;font-weight:500;color:var(--p-muted);background:var(--p-surface2);border-radius:999px;padding:1px 8px;font-variant-numeric:tabular-nums}',
      '.dspa-rsec.tone-attention .dspa-rsec-head h3{color:#8f2f19}',
      '.dspa-rsec.tone-attention .dspa-rsec-count{background:var(--p-accent-soft);color:#7a2a17}',
      '.dspa-rlist{display:flex;flex-direction:column;gap:8px}',
      '.dspa-reasy-empty{margin:0;padding:9px 11px;background:var(--p-surface2);border-radius:10px;font-size:12.5px;line-height:1.55;color:var(--p-muted)}',
      '.dspa-rlink{appearance:none;border:0;background:transparent;padding:4px 2px 0;margin-top:2px;color:var(--p-accent);font:500 12.5px var(--p-sans);cursor:pointer}',
      '.dspa-rlink:hover{text-decoration:underline}',
      '.dspa-rnote-form{display:flex;gap:7px;align-items:center}',
      '.dspa-rnote-form input{flex:1 1 auto;min-width:0;height:36px;border:1px solid var(--p-line2);background:#fff;border-radius:10px;padding:0 11px;font:13px var(--p-sans);color:var(--p-ink);outline:none}',
      '.dspa-rnote-form input::placeholder{color:#8a9188}',
      '.dspa-rnote-form input:focus{border-color:var(--p-accent);box-shadow:0 0 0 3px var(--p-accent-soft)}',
      '.dspa-rnote-add{flex:none;height:36px;padding:0 13px;border-radius:10px;border:1px solid var(--p-line2);background:var(--p-surface);color:var(--p-ink);font:600 12.5px var(--p-sans);cursor:pointer}',
      '.dspa-rnote-add:hover{border-color:var(--p-accent);color:var(--p-accent)}',
      '.dspa-rnote-add:disabled{opacity:.45;cursor:default}',
      '.dspa-rnote-hint{margin:5px 2px 0;font-size:12px;color:var(--p-green)}',
      '.dspa-rnotes{display:flex;flex-direction:column;gap:7px;margin-top:9px}',
      '.dspa-rnote{display:flex;align-items:center;gap:10px;min-width:0;padding:9px 11px;border:1px solid var(--p-line);border-radius:11px;background:var(--p-surface2)}',
      '.dspa-rnote-text{flex:1 1 auto;min-width:0;font-size:13.5px;line-height:1.55;color:var(--p-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dspa-rnote-go{flex:none;appearance:none;border:0;background:transparent;color:var(--p-accent);font:600 12.5px var(--p-sans);padding:4px 2px;border-radius:5px;cursor:pointer;white-space:nowrap}',
      '.dspa-rnote-go:hover{color:#7a2a17;text-decoration:underline}',
      '.dspa-rnote-go:disabled{color:var(--p-line2);cursor:default;text-decoration:none}',
      '.dspa-rail-pgroup{display:flex;flex-direction:column;gap:7px}',
      '.dspa-rail-pgroup-head{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;appearance:none;background:transparent;border:0;padding:2px 2px 0;cursor:pointer;font:600 12px var(--p-sans);color:var(--p-ink2);text-align:left}',
      '.dspa-rail-pgroup-head:hover{color:var(--p-accent)}',
      '.dspa-rail-pgroup-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dspa-rail-pgroup-n{flex:none;font-weight:500;font-size:11.5px;color:var(--p-muted)}',
      '.dspa-rail-pgroup-list{display:flex;flex-direction:column;gap:7px;padding-left:8px;border-left:2px solid var(--p-line)}',
      '.dspa-rail-pgroup-tag{margin:0 0 3px;font-size:11.5px;color:var(--p-muted)}',
      '.dspa-rail-pcard{display:flex;flex-direction:column;gap:4px;padding:9px 10px;border:1px solid var(--p-line);border-radius:10px;background:#fff;font-size:12px;line-height:1.6;color:var(--p-ink2)}',
      '.dspa-rail-pcard-line{margin:0;overflow-wrap:anywhere}',
      '.dspa-rail-pcard-line strong{color:var(--p-ink);margin-right:6px}',
      '.dspa-wb-project-select{height:34px;border:1px solid var(--p-line2);border-radius:7px;background:#fff;padding:0 8px;font:12.5px var(--p-sans);color:var(--p-ink)}',
      '.dspa-project-card-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px}',
      '.dspa-project-card-line{margin:3px 0;font-size:12.5px;line-height:1.65;color:var(--p-ink2)}',
      '.dspa-project-card-item{margin:3px 0;font-size:12.5px;line-height:1.65;color:var(--p-ink2)}',
      '.dspa-project-move{display:flex;align-items:center;gap:6px;margin-top:6px}',
      '.dspa-project-move select{height:28px;border:1px solid var(--p-line2);border-radius:6px;background:#fff;padding:0 6px;font:12px var(--p-sans);color:var(--p-ink)}',
      '.dspa-project-card .dspa-btn{margin-top:6px}',
      '.dspa-rail-card{border:1px solid var(--p-line);background:var(--p-surface2);border-radius:12px;padding:11px 12px}',
      '.dspa-rail-card.ask{border-color:#e3c0b1;background:#fff8f3}',
      '.dspa-rail-card.stalled{border-color:#e8b4a2;background:#fff6f0}',
      '.dspa-rail-card.verify{background:var(--p-surface);border-color:var(--p-line)}',
      '.dspa-rail-card h3{font-size:13.5px;font-weight:650;line-height:1.45}',
      '.dspa-rail-card .rec-line{font-size:12px;line-height:1.6;color:var(--p-ink2);margin:4px 0 0}',
      '.dspa-rail-card .dspa-actions{gap:6px;margin-top:8px}',
      '.dspa-rail-card.verify .dspa-verify-note{font-size:11.5px;color:var(--p-muted);margin:2px 0 0;line-height:1.5}',
      '.dspa-rail-card .dspa-btn.small{min-height:28px;padding:3px 9px;font-size:12px}',
      '.dspa-status-tab{font:13px/1.5 var(--p-sans,sans-serif);color:var(--p-ink)}',
      '.dspa-suggest-card h3{overflow-wrap:anywhere}',
      '.dspa-rail-card p.dspa-suggest-action{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;margin:5px 0 0;font-size:12.5px;line-height:1.55;color:var(--p-ink2)}',
      '.dspa-suggest-actions{gap:6px;align-items:center}',
      '.dspa-suggest-actions .dspa-btn.primary{font-weight:600;padding:4px 11px;min-height:28px;display:inline-flex;align-items:center;flex-wrap:wrap;justify-content:center;row-gap:0;max-width:100%;white-space:normal;text-align:left}',
      '.dspa-recommend-mark{display:inline-block;flex:none;background:#fff;color:var(--p-accent);border-radius:999px;padding:0 5px;margin-right:5px;font-size:10.5px;font-weight:700;line-height:1.55}',
      '.dspa-suggest-actions .dspa-btn:not(.primary){background:transparent;border-color:var(--p-line);color:var(--p-muted);font-weight:500;min-height:26px;padding:2px 8px;font-size:11.5px}',
      '.dspa-suggest-actions .dspa-btn:not(.primary):hover{border-color:var(--p-accent);color:var(--p-accent);background:#fff}',
      '.dspa-evidence-toggle{appearance:none;border:0;background:transparent;color:var(--p-muted);font-size:11.5px;line-height:1.5;padding:3px 2px;margin:6px 0 0;min-height:24px;display:inline-flex;align-items:center;gap:2px;cursor:pointer;border-radius:5px}',
      '.dspa-evidence-toggle:hover{color:var(--p-accent)}',
      '.dspa-evidence-toggle:focus-visible{outline:2px solid var(--p-accent);outline-offset:1px}',
      '.dspa-evidence-caret{display:inline-block;font-size:10px;transition:transform .12s;transform:translateY(1px)}',
      '.dspa-evidence-toggle[aria-expanded="true"] .dspa-evidence-caret{transform:rotate(180deg) translateY(-1px)}',
      '.dspa-card-why{margin:7px 0 0;padding:7px 9px;border-top:1px solid var(--p-line);font-size:11.5px;line-height:1.65;color:var(--p-muted);overflow-wrap:anywhere;display:flex;flex-direction:column;gap:5px}',
      '.dspa-why-row{margin:0}',
      '.dspa-evidence-label{display:block;font-size:10.5px;font-weight:600;letter-spacing:.04em;color:var(--p-ink2);margin-bottom:1px}',
      '.dspa-card-why p,.dspa-card-evidence{margin:0;font-size:11.5px;line-height:1.65;color:var(--p-muted);overflow-wrap:anywhere;white-space:pre-wrap}',
      '.dspa-rail-rowitem{background:var(--p-surface2);border:1px solid var(--p-line);border-radius:12px;padding:9px 11px;gap:9px}',
      '.dspa-rail-rowitem:hover{border-color:var(--p-line2);background:#fff}',
      '.dspa-rail-rowitem.dspa-rail-static{cursor:default}',
      '.dspa-rail-rowitem.dspa-rail-static:hover{border-color:var(--p-line);background:var(--p-surface2)}',
      '.dspa-ri-text strong{font-size:13px;font-weight:600;line-height:1.45}',
      '.dspa-ri-text small{font-size:12px;line-height:1.5;color:var(--p-muted)}',
      '.dspa-badge{font-size:11.5px;font-weight:500;padding:1px 8px;line-height:1.6}',
      '.dspa-badge.run{background:var(--p-green-soft);color:var(--p-green)}',
      '.dspa-badge.wait{background:var(--p-accent-soft);color:#7a2a17}',
      '.dspa-badge.done{background:var(--p-amber-soft);color:#5c3f0a}',
      '/* notes page：只做一句话暂存，一行一条，左边文字右边 do it */',
      '.dspa-notes-page,.dspa-qa-page{width:100%;max-width:min(960px,100%);min-width:0;margin:0 auto}',
      '.dspa-note-compose{display:flex;flex-direction:column;margin-bottom:6px}',
      '.dspa-note-compose-row{display:flex;gap:8px;align-items:center}',
      '.dspa-note-input{flex:1 1 auto;min-width:0;height:44px;border:1px solid var(--p-line2);background:#fff;border-radius:12px;padding:0 14px;font:14px var(--p-sans);color:var(--p-ink);outline:none}',
      '.dspa-note-input::placeholder{color:#8b938a}',
      '.dspa-note-input:focus{border-color:var(--p-accent);box-shadow:0 0 0 3px var(--p-accent-soft)}',
      '.dspa-note-compose-row .dspa-btn{height:44px;min-height:44px;padding:0 20px;border-radius:12px;font-size:13.5px}',
      '.dspa-notes-list{display:flex;flex-direction:column;gap:8px;min-width:0;width:100%;margin-top:10px}',
      '.dspa-note{display:flex;align-items:center;gap:14px;min-width:0;padding:13px 16px;border:1px solid var(--p-line);border-radius:13px;background:var(--p-surface);box-shadow:0 1px 2px rgb(27 38 32 / .04)}',
      '.dspa-note:hover{border-color:var(--p-line2)}',
      '.dspa-note-text{flex:1 1 auto;min-width:0;font-size:14.5px;line-height:1.55;color:var(--p-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dspa-note-go{flex:none;appearance:none;border:0;background:transparent;color:var(--p-accent);font:600 13px var(--p-sans);padding:5px 2px;border-radius:5px;cursor:pointer;white-space:nowrap}',
      '.dspa-note-go:hover{color:#7a2a17;text-decoration:underline}',
      '.dspa-note-go:disabled{color:var(--p-line2);cursor:default;text-decoration:none}',
      '.dspa-note-actions{display:flex;align-items:center;gap:8px;flex:none}',
      '.dspa-note-edit-btn{flex:none;appearance:none;border:0;background:transparent;color:var(--p-muted);font:600 13px var(--p-sans);padding:5px 2px;border-radius:5px;cursor:pointer;white-space:nowrap}',
      '.dspa-note-edit-btn:hover{color:var(--p-ink);text-decoration:underline}',
      '.dspa-note-edit-btn:disabled{color:var(--p-line2);cursor:default;text-decoration:none}',
      '.dspa-note-editing{flex-direction:column;align-items:stretch;gap:8px;border-color:var(--p-accent)}',
      '.dspa-note-edit-input{width:100%;min-width:0;box-sizing:border-box;min-height:38px;max-height:140px;resize:vertical;border:1px solid var(--p-accent);background:#fff;border-radius:10px;padding:8px 12px;font:14.5px/1.55 var(--p-sans);color:var(--p-ink);outline:none;box-shadow:0 0 0 3px var(--p-accent-soft)}',
      '.dspa-note-edit-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}',
      '.dspa-note-compose-tip{margin:10px 2px 0;font-size:12px;color:var(--p-muted);line-height:1.6}',
      '.dspa-notes-page .dspa-empty-state{margin-top:14px}',
      '.dspa-qa-overview{background:var(--p-surface);border:1px solid var(--p-line);border-radius:18px;padding:16px 18px 14px;margin-bottom:18px;box-shadow:var(--p-shadow)}',
      '.dspa-qa-metrics{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-bottom:12px}',
      '.dspa-qa-metric{display:flex;flex-direction:column;gap:1px;padding:9px 12px;background:var(--p-surface2);border:1px solid var(--p-line);border-radius:12px;min-width:0}',
      '.dspa-qa-metric strong{font:700 21px/1.25 var(--p-serif);color:var(--p-ink);font-variant-numeric:tabular-nums}',
      '.dspa-qa-metric span{font-size:11.5px;color:var(--p-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dspa-qa-metric.alert{background:var(--p-accent-soft);border-color:#e7c6b8}',
      '.dspa-qa-metric.alert strong{color:var(--p-accent)}',
      '.dspa-qa-metric.alert span{color:#7a2a17}',
      '.dspa-qa-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:9px}',
      '.dspa-qa-time{font-size:12px;color:var(--p-muted);font-variant-numeric:tabular-nums}',
      '.dspa-qa-mode{display:flex;align-items:flex-start;gap:7px;font-size:12px;line-height:1.6;color:var(--p-muted);padding-top:9px;border-top:1px dashed var(--p-line)}',
      '.dspa-qa-mode-dot{width:6px;height:6px;border-radius:50%;background:var(--p-green);margin-top:6px;flex:none;box-shadow:0 0 0 3px var(--p-green-soft)}',
      '.dspa-qa-error{margin:7px 0 0;font-size:12px;color:var(--p-accent)}',
      '.dspa-qa-section{margin-bottom:18px}',
      '.dspa-section-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:8px}',
      '.dspa-section-head h3{margin:0;font-size:14px;font-weight:700;color:var(--p-ink);letter-spacing:.01em}',
      '.dspa-section-count{display:inline-block;margin-left:7px;font-size:11.5px;font-weight:500;color:var(--p-muted);background:var(--p-surface2);border-radius:999px;padding:1px 8px;vertical-align:2px;font-variant-numeric:tabular-nums}',
      '.dspa-section-sub{font-size:12px;color:var(--p-muted);margin-left:auto}',
      '.dspa-qa-findings{display:flex;flex-direction:column;gap:10px}',
      '.dspa-finding{background:var(--p-surface);border:1px solid var(--p-line);border-radius:14px;padding:14px 16px;box-shadow:var(--p-shadow)}',
      '.dspa-finding.is-high{border-left:3px solid var(--p-accent)}',
      '.dspa-finding.is-soft{border-left:3px solid var(--p-line2)}',
      '.dspa-finding-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px;margin-bottom:7px}',
      '.dspa-finding-kind{font-size:13.5px;font-weight:700;color:var(--p-ink)}',
      '.dspa-turn{font-size:11px;color:var(--p-muted);background:var(--p-surface2);border-radius:999px;padding:1px 7px;line-height:1.65;white-space:nowrap}',
      '.dspa-finding-level{margin-left:auto;font-size:11.5px;font-weight:600;padding:1px 8px;border-radius:999px;line-height:1.65;white-space:nowrap}',
      '.dspa-finding.is-high .dspa-finding-level{background:var(--p-accent-soft);color:#7a2a17}',
      '.dspa-finding.is-soft .dspa-finding-level{background:var(--p-surface2);color:var(--p-ink2)}',
      '.dspa-finding-window{font-size:11.5px;color:var(--p-muted);font-variant-numeric:tabular-nums}',
      '.dspa-finding-evidence{margin:0 0 8px;font-size:13.5px;line-height:1.65;color:var(--p-ink);overflow-wrap:anywhere}',
      '.dspa-finding-row{display:grid;grid-template-columns:54px minmax(0,1fr);gap:8px;margin-top:6px}',
      '.dspa-finding-row>span{font-size:11.5px;font-weight:600;color:var(--p-muted);line-height:1.75;white-space:nowrap}',
      '.dspa-finding-row>p{margin:0;font-size:13px;line-height:1.65;color:var(--p-ink2);overflow-wrap:anywhere}',
      '.dspa-finding-foot{margin-top:10px;padding-top:8px;border-top:1px dashed var(--p-line)}',
      '.dspa-qa-reviewed{background:var(--p-surface);border:1px solid var(--p-line);border-radius:16px;padding:15px 18px 8px;box-shadow:var(--p-shadow)}',
      '.dspa-qa-reviewed>.dspa-section-head{margin-bottom:4px}',
      '.dspa-qa-rows{display:flex;flex-direction:column}',
      '.dspa-qa-row{display:flex;align-items:flex-start;gap:10px;padding:10px 0;border-bottom:1px solid var(--p-line)}',
      '.dspa-qa-row:last-child{border-bottom:0}',
      '.dspa-qa-dot{width:7px;height:7px;border-radius:50%;flex:none;margin-top:7px}',
      '.dspa-qa-dot.ok{background:var(--p-green);box-shadow:0 0 0 3px var(--p-green-soft)}',
      '.dspa-qa-dot.high{background:var(--p-accent);box-shadow:0 0 0 3px var(--p-accent-soft)}',
      '.dspa-qa-dot.soft{background:#9b6a14;box-shadow:0 0 0 3px var(--p-amber-soft)}',
      '.dspa-qa-row-main{flex:1 1 auto;min-width:0}',
      '.dspa-qa-row-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
      '.dspa-qa-row-top strong{font-size:13.5px;font-weight:650;color:var(--p-ink);font-variant-numeric:tabular-nums}',
      '.dspa-qa-verdict{font-size:11.5px;font-weight:600;padding:1px 8px;border-radius:999px;white-space:nowrap;line-height:1.65}',
      '.dspa-qa-verdict.ok{background:var(--p-green-soft);color:var(--p-green)}',
      '.dspa-qa-verdict.high{background:var(--p-accent-soft);color:#7a2a17}',
      '.dspa-qa-verdict.soft{background:var(--p-amber-soft);color:var(--p-amber)}',
      '.dspa-qa-row-meta{margin:2px 0 0;font-size:12px;line-height:1.6;color:var(--p-muted);font-variant-numeric:tabular-nums}',
      '/* 其它页面的统一精修 */',
      '.dspa-col{background:color-mix(in srgb,var(--p-surface2) 72%,var(--p-surface));border:1px solid var(--p-line);border-radius:18px;padding:14px}',
      '.dspa-col-head h3{font-size:12.5px;letter-spacing:.06em;text-transform:none}',
      '.dspa-col-head span{font-size:11.5px;color:var(--p-muted);font-variant-numeric:tabular-nums}',
      '.dspa-task{background:var(--p-surface);border:1px solid var(--p-line);border-radius:13px;padding:12px 13px;margin-bottom:8px;box-shadow:0 1px 2px rgb(27 38 32 / .03);transition:border-color .14s ease,box-shadow .14s ease}',
      '.dspa-task:hover{border-color:var(--p-line2);box-shadow:0 3px 10px -6px rgb(27 38 32 / .2)}',
      '.dspa-task[aria-pressed="true"]{border-color:var(--p-accent);box-shadow:0 0 0 3px var(--p-accent-soft)}',
      '.dspa-task h4{font-size:13.5px;font-weight:600;line-height:1.5}',
      '.dspa-task-meta .dspa-task-state{font-size:11.5px;color:var(--p-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
      '.dspa-board{gap:14px}',
      '.dspa-detail{background:var(--p-surface);border:1px solid var(--p-line);border-radius:18px;box-shadow:var(--p-shadow);padding:18px}',
      '.dspa-detail h3{font-size:18px;font-weight:700;line-height:1.4}',
      '.dspa-detail .detail-desc{font-size:13.5px;line-height:1.75}',
      '.dspa-need{background:var(--p-surface2);border:1px solid var(--p-line);border-radius:13px;padding:12px 13px}',
      '.dspa-need-title{font-size:11.5px;letter-spacing:.06em}',
      '.dspa-stage-box{background:var(--p-surface2);border:1px solid var(--p-line);border-radius:13px}',
      '.dspa-evidence{border-radius:11px;font-size:12.5px}',
      '.dspa-detail-toggle{border:1px solid var(--p-line);background:var(--p-surface2);min-height:30px}',
      '.dspa-fold{border:1px solid var(--p-line);border-radius:16px;background:color-mix(in srgb,var(--p-surface2) 65%,transparent);padding:12px 14px}',
      '.dspa-brief-lead{border-radius:18px;padding:20px 22px 18px;box-shadow:var(--p-shadow)}',
      '.dspa-brief-lead h3{font-size:19px}',
      '.dspa-brief-lead p{font-size:13px;line-height:1.75}',
      '.dspa-routine,.dspa-approval{background:var(--p-surface);border:1px solid var(--p-line);border-radius:16px;padding:16px 18px;box-shadow:var(--p-shadow)}',
      '.dspa-routine h3,.dspa-approval h3{font-size:14.5px;font-weight:650}',
      '.dspa-routine p,.dspa-approval p{font-size:13px;color:var(--p-ink2)}',
      '.dspa-gate-card{border-radius:14px;padding:13px 15px;box-shadow:0 1px 2px rgb(27 38 32 / .04)}',
      '.dspa-gate-card h3{font-size:14px;font-weight:650}',
      '.dspa-gate-filter{min-height:32px;padding:5px 13px;font-weight:500}',
      '.dspa-gate-filter:hover{border-color:var(--p-ink2)}',
      '.dspa-gate-legend{font-size:12.5px;line-height:1.7}',
      '.dspa-tier{font-size:11.5px;font-weight:600;padding:1px 8px;line-height:1.65}',
      '.dspa-gate-field{font-size:12.5px;gap:8px}',
      '.dspa-gate-note{font-size:12px;line-height:1.65}',
      '.dspa-dd-trigger{min-height:34px;border-radius:10px;border-color:var(--p-line2);font-size:13px}',
      '.dspa-stat{border-radius:16px;padding:14px 16px;background:var(--p-surface);box-shadow:var(--p-shadow);gap:3px}',
      '.dspa-stat-num{font:700 24px/1.2 var(--p-serif);letter-spacing:-.01em}',
      '.dspa-stat-label{font-size:12px;color:var(--p-muted)}',
      '.dspa-ov-tile{border-radius:16px;padding:15px 17px}',
      '.dspa-mem-card{border-radius:16px;box-shadow:var(--p-shadow)}',
      '.dspa-clock-row{font-size:12.5px;color:var(--p-muted)}',
      '.dspa-clock-row strong{color:var(--p-ink);font-weight:650;font-variant-numeric:tabular-nums}',
      '.dspa-gate-card+.dspa-gate-card{margin-top:0}',
      '/* responsive */',
      '@media (max-width:1100px){.dspa-board{grid-template-columns:repeat(2,minmax(0,1fr))}.dspa-detail{grid-column:1/-1;position:static}}',
      '@media (max-width:860px){.dspa-chrome{padding:10px 16px;gap:10px}.dspa-chrome-title{display:none}.dspa-stage{padding:16px 16px 32px}.dspa-page-head p{text-align:left}.dspa-qa-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}}',
      '.dspa-mrail-toggle{display:none}',
      '@media (max-width:980px){.dspa-float-rail{display:flex;flex-direction:column;align-items:flex-end;left:auto;right:10px;bottom:78px;top:auto;max-width:calc(100vw - 20px)}.dspa-float-rail .dspa-resizer{display:none}.dspa-mrail-toggle{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--p-line2);background:var(--p-surface);color:var(--p-ink);border-radius:999px;padding:8px 15px;font:600 13px var(--p-sans);box-shadow:0 8px 24px -10px rgb(27 38 32 / .4);cursor:pointer;flex:none}.dspa-float-rail .dspa-rail{display:none}.dspa-float-rail.sheet-open .dspa-rail{display:flex;width:min(430px,calc(100vw - 20px));max-height:min(66vh,560px);overflow-y:auto;margin-bottom:8px;box-shadow:0 12px 40px -16px rgb(27 38 32 / .5)}}',
      '@media (max-width:720px){.dspa-board{grid-template-columns:minmax(0,1fr)}.dspa-col,.dspa-col>*{min-width:0;max-width:100%}.dspa-note{gap:10px}.dspa-rnote-text{font-size:13px}.dspa-qa-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.dspa-section-sub{margin-left:0;flex-basis:100%}.dspa-gate-grid{grid-template-columns:1fr}}',
      '@media (max-width:520px){.dspa-chrome{flex-wrap:nowrap;padding:8px 12px 8px;gap:8px}.dspa-chrome .dspa-open-chat{width:32px;padding:0;justify-content:center;font-size:0}.dspa-chrome .dspa-open-chat::before{content:"←";font-size:15px}.dspa-stage{padding:14px 12px 28px}.dspa-page-head h2{font-size:22px}.dspa-page-head{margin-bottom:14px}.dspa-tab{padding:0 10px;height:30px;min-height:30px;font-size:12.5px}.dspa-note-compose-row .dspa-btn{padding:0 14px}.dspa-note{padding:11px 2px}.dspa-qa-overview,.dspa-qa-reviewed{padding:13px 13px 8px}.dspa-qa-metric{padding:8px 10px}.dspa-qa-metric strong{font-size:19px}.dspa-card{padding:14px}.dspa-card.compact{padding:13px 14px}.dspa-finding{padding:12px 13px}.dspa-finding-row{grid-template-columns:1fr;gap:1px}.dspa-detail{padding:14px}}',
      '/* 近况、通知记录细修 */',
      '.dspa-active-row{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:var(--p-surface2);border:1px solid transparent;border-radius:11px;padding:10px 12px;margin-top:8px;cursor:pointer;foundation:inherit;color:var(--p-ink)}',
      '.dspa-active-row:hover{border-color:var(--p-line2);background:#fff}',
      '.dspa-active-main{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}',
      '.dspa-active-main strong{font-size:13.5px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dspa-active-main small{font-size:11.5px;color:var(--p-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dspa-cost-row{display:flex;align-items:center;gap:12px;padding:6px 0}',
      '.dspa-cost-day{font-size:12px;color:var(--p-muted);width:42px;flex:none;font-variant-numeric:tabular-nums}',
      '.dspa-cost-bar{flex:1;min-width:60px}',
      '.dspa-cost-num{font-size:12px;color:var(--p-ink2);white-space:nowrap;flex:none;font-variant-numeric:tabular-nums;min-width:220px;text-align:right}',
      '.dspa-active-row:focus-visible,.dspa-rnote-go:focus-visible{outline:2px solid var(--p-accent);outline-offset:2px}',
      '@media (max-width:720px){.dspa-cost-num{min-width:0;font-size:11.5px}.dspa-cost-row{gap:8px;flex-wrap:wrap}.dspa-cost-bar{flex-basis:100%;order:3}.dspa-active-row .dspa-active-ago{display:none}}',
      '@media (max-width:1100px){.dspa-chrome .dspa-tabs{flex-wrap:nowrap}}',
      '/* ── v4 wally-open：浅灰底 + 纯白卡细描边，保留朱砂与密度 ── */',
      '.dspa-root,.dspa-float-rail,.dspa-consult-overlay{--p-bg:#F7F8FA;--p-surface:#FFFFFF;--p-surface2:#FAFBFC;--p-ink:#1B1F24;--p-ink2:#5A6472;--p-muted:#5A6472;--p-t3:#98A2B3;--p-line:#E5E8EC;--p-line2:#D5DAE1;--p-track:#EEF1F5;--p-accent:#A83A21;--p-accent-hover:#8E2F1A;--p-accent-soft:#FAEDE7;--p-accent-line:#F0D3C8;--p-green:#0F7B3D;--p-green-soft:#E4F5EA;--p-blue:#1A56DB;--p-blue-soft:#EEF4FF;--p-amber:#92400E;--p-amber-soft:#FDF0DC;--p-red:#B42222;--p-red-soft:#FDE8E8;--p-dark:#1B1F24;--p-dark-text:#FFFFFF;--p-serif:-apple-system,BlinkMacSystemFont,"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",system-ui,sans-serif;--p-sans:-apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans CJK SC","HarmonyOS Sans SC","Microsoft YaHei",system-ui,sans-serif;--p-mono:ui-monospace,"SF Mono","JetBrains Mono",Menlo,Consolas,"Noto Sans Mono CJK SC",monospace;--p-r-tag:5px;--p-r-btn:7px;--p-r-card:10px;--p-shadow:0 1px 2px rgba(16,24,40,.04);font-family:var(--p-sans);color:var(--p-ink)}',
      '.dspa-root{background:var(--p-bg)}',
      '.dspa-root ::selection{background:var(--p-accent-soft);color:var(--p-ink)}',
      '.dspa-chrome{background:#fff;border-bottom:1px solid var(--p-line);backdrop-filter:none;padding:0 24px;height:56px;gap:18px}',
      '.dspa-chrome .dspa-tabs{order:1;flex:0 1 auto;background:var(--p-bg);border-radius:9px;padding:3px;gap:2px;overflow-x:auto}',
      '.dspa-chrome .dspa-tab{order:1;height:28px;min-height:28px;padding:0 12px;border-radius:7px;font-size:12.5px;font-weight:400;color:var(--p-ink2)}',
      '.dspa-chrome .dspa-tab:hover{background:transparent;color:var(--p-ink)}',
      '.dspa-chrome .dspa-tab[aria-selected="true"]{background:#fff;border:1px solid var(--p-line);color:var(--p-ink);font-weight:600;box-shadow:0 1px 2px rgba(16,24,40,.05)}',
      '.dspa-chrome-title{order:2;margin-left:auto;align-items:flex-end}',
      '.dspa-chrome-eyebrow{font-size:11.5px;color:var(--p-t3);letter-spacing:.04em}',
      '.dspa-chrome .dspa-open-chat{order:3;height:30px;padding:0 11px;border-radius:7px;border:1px solid var(--p-line2);background:#fff;color:var(--p-ink);font-size:12px;font-weight:500}',
      '.dspa-chrome .dspa-open-chat:hover{border-color:#C3CAD3;background:var(--p-surface2);color:var(--p-ink)}',
      '.dspa-root .dspa-btn{border-radius:7px;border:1px solid var(--p-line2);background:#fff;color:var(--p-ink);min-height:30px;padding:0 11px;font-size:12px;font-weight:500;letter-spacing:0;box-shadow:none}',
      '.dspa-root .dspa-btn:hover{border-color:#C3CAD3;background:var(--p-surface2);color:var(--p-ink)}',
      '.dspa-root .dspa-btn.primary{background:var(--p-accent);border-color:var(--p-accent);color:#fff;box-shadow:none}',
      '.dspa-root .dspa-btn.primary:hover{background:var(--p-accent-hover);border-color:var(--p-accent-hover);color:#fff}',
      '.dspa-root .dspa-btn.small{min-height:28px;height:28px;padding:0 10px;font-size:12px}',
      '.dspa-root .dspa-btn:disabled{opacity:.52;box-shadow:none}',
      '.dspa-root .dspa-btn.primary:disabled:hover{background:var(--p-accent);border-color:var(--p-accent);color:#fff}',
      '.dspa-root .dspa-btn:disabled:hover{background:#fff;border-color:var(--p-line2);color:var(--p-ink)}',
      '.dspa-root .dspa-link-btn{color:var(--p-ink2);font-size:11.5px;font-weight:500;padding:0;min-height:24px}',
      '.dspa-root .dspa-link-btn:hover{color:var(--p-accent);text-decoration:none}',
      '.dspa-card,.dspa-root .dspa-panel{background:#fff;border:1px solid var(--p-line);border-radius:10px;box-shadow:none}',
      '.dspa-card{padding:16px 18px}',
      '.dspa-card.compact{padding:14px 16px}',
      '.dspa-page-head h2{font-weight:600;color:var(--p-ink)}',
      '.dspa-page-head p{color:var(--p-ink2)}',
      '.dspa-empty-state{background:#fff;border:1px solid var(--p-line);border-radius:10px}',
      '.dspa-eb-dot{width:6px;height:6px;border-radius:50%;flex:none;display:inline-block;background:#B8BFCC}',
      '.dspa-eb-dot.is-red{background:#C53030}.dspa-eb-dot.is-amber{background:#D97706}.dspa-eb-dot.is-blue{background:#2563EB}.dspa-eb-dot.is-gray{background:#B8BFCC}',
      '.dspa-wb-card{background:#fff;border:1px solid var(--p-line);border-radius:10px;padding:14px 16px;min-width:0;color:var(--p-ink);font-family:var(--p-sans)}',
      '.dspa-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;min-width:0}',
      '.dspa-card-title{margin:0;font-size:13px;font-weight:600;line-height:1.5;color:var(--p-ink);letter-spacing:.005em;min-width:0;overflow-wrap:anywhere}',
      '.dspa-card-desc{margin:4px 0 0;font-size:12.5px;line-height:1.62;color:var(--p-ink2);overflow-wrap:anywhere}',
      '.dspa-card-desc.is-clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.dspa-wb-card .dspa-actions{margin-top:10px;gap:6px;display:flex;align-items:center;flex-wrap:wrap}',
      '.dspa-more-details{position:relative;flex:none;margin:-2px -4px 0 0}',
      '.dspa-more-details>summary{list-style:none;cursor:pointer;width:22px;height:22px;display:grid;place-items:center;border-radius:6px;color:var(--p-t3);font-size:9px;line-height:1;user-select:none}',
      '.dspa-more-details>summary::-webkit-details-marker{display:none}',
      '.dspa-more-details>summary:hover{color:var(--p-ink2);background:#F3F5F7}',
      '.dspa-more-details[open]>summary{color:var(--p-ink2);background:#F3F5F7}',
      '.dspa-more-details[open]>summary .dspa-chev{transform:rotate(180deg)}',
      '.dspa-chev{display:inline-block;transition:transform .15s}',
      '.dspa-more-menu{position:absolute;right:0;top:26px;z-index:8;min-width:108px;background:#fff;border:1px solid var(--p-line);border-radius:7px;box-shadow:0 8px 24px -12px rgba(16,24,40,.25);padding:4px;display:flex;flex-direction:column}',
      '.dspa-more-item{appearance:none;border:0;background:none;text-align:left;padding:7px 8px;border-radius:5px;font:12px/1.5 var(--p-sans);color:var(--p-ink2);cursor:pointer;white-space:nowrap}',
      '.dspa-more-item:hover{background:#F3F5F7;color:var(--p-ink)}',
      '.dspa-more-item:disabled{opacity:.5;cursor:default}',
      '.dspa-evidence-pop{position:absolute;right:0;top:26px;z-index:8;width:min(280px,78vw);background:var(--p-surface2);border:1px solid #EEF1F5;border-radius:7px;box-shadow:0 8px 24px -12px rgba(16,24,40,.2);padding:9px 11px;display:flex;flex-direction:column;gap:6px;font-size:11.5px;line-height:1.68;color:var(--p-ink2);white-space:normal;text-align:left}',
      '.dspa-evidence-pop .dspa-why-row{margin:0}',
      '.dspa-evidence-pop .dspa-evidence-label{display:block;font-size:10.5px;font-weight:600;letter-spacing:.04em;color:var(--p-ink2);margin-bottom:1px}',
      '.dspa-evidence-pop p{margin:0;font-size:11.5px;line-height:1.68;color:var(--p-ink2);overflow-wrap:anywhere;white-space:pre-wrap}',
      '.dspa-suggest-card .dspa-suggest-actions .dspa-btn{min-height:28px;height:28px;padding:0 11px;font-size:12px}',
      '.dspa-suggest-card .dspa-suggest-actions .dspa-btn:not(.primary){background:#fff;border-color:var(--p-line2);color:var(--p-ink)}',
      '.dspa-suggest-card .dspa-suggest-actions .dspa-btn:not(.primary):hover{border-color:#C3CAD3;background:var(--p-surface2);color:var(--p-ink)}',
      '.dspa-suggest-card .dspa-suggest-dismiss{border-color:transparent!important;background:transparent!important;color:var(--p-ink2)!important;padding:0 6px!important}',
      '.dspa-suggest-card .dspa-suggest-dismiss:hover{color:var(--p-ink)!important;background:#F3F5F7!important}',
      '/* 右侧栏 */',
      '.dspa-float-rail .dspa-rail{padding:18px 18px 20px;gap:16px;border-radius:10px;border:1px solid var(--p-line);box-shadow:0 1px 2px rgba(16,24,40,.04),0 16px 40px -20px rgba(16,24,40,.22);background:#fff;position:relative;scrollbar-color:var(--p-line2) transparent}',
      '.dspa-rhead{padding:2px 2px 0}',
      '.dspa-rhead-title h2{margin:0;font:700 18px/1.35 var(--p-sans);color:var(--p-accent);letter-spacing:.08em;text-align:left}',
      '.dspa-rhint{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:9;margin:0;padding:6px 12px;border-radius:7px;background:var(--p-ink);color:#fff;font-size:12px;font-weight:500;line-height:1.5;box-shadow:0 8px 24px -10px rgba(16,24,40,.45);white-space:nowrap;pointer-events:none}',
      '.dspa-rerror{margin:0 2px;padding:8px 11px;border-radius:7px;background:var(--p-accent-soft);color:#7A2A17;font-size:12px;line-height:1.5}',
      '.dspa-rsec{padding-top:0;border-top:0;margin:0;min-width:0}',
      '.dspa-rsec-head{display:flex;align-items:center;gap:6px;margin-bottom:8px;min-height:20px;min-width:0}',
      '.dspa-rsec-head h3{margin:0;font-size:12px;font-weight:600;line-height:1.5;letter-spacing:.04em;color:var(--p-ink2);white-space:nowrap}',
      '.dspa-rsec-count{font-family:var(--p-mono);font-size:11px;font-weight:500;color:var(--p-t3);letter-spacing:.1px;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.dspa-rsec.tone-attention .dspa-rsec-head h3{color:var(--p-ink2)}',
      '.dspa-rlist{display:flex;flex-direction:column;gap:10px}',
      '.dspa-float-rail .dspa-wb-card{padding:14px 16px}',
      '.dspa-float-rail .dspa-rail-card{background:#fff;border:1px solid var(--p-line);border-radius:10px}',
      '.dspa-float-rail .dspa-rail-card.ask,.dspa-float-rail .dspa-rail-card.stalled,.dspa-float-rail .dspa-rail-card.verify{border-color:var(--p-line);background:#fff}',
      '.dspa-float-rail .dspa-reasy-empty{margin:0;padding:8px 0 2px;background:none;border-radius:0;color:var(--p-t3);font-size:12px;line-height:1.6}',
      '.dspa-run-row{display:flex;align-items:flex-start;gap:10px;cursor:default;padding:14px 16px}',
      '.dspa-pulse{position:relative;flex:none;width:8px;height:8px;border-radius:50%;background:#2563EB;margin-top:6px}',
      '.dspa-pulse::after{content:"";position:absolute;inset:-4px;border-radius:50%;border:1.5px solid rgba(26,86,219,.35);animation:dspa-pulse 2s ease-out infinite}',
      '.dspa-pulse.is-idle{background:#B8BFCC}',
      '.dspa-pulse.is-idle::after{display:none}',
      '@keyframes dspa-pulse{0%{transform:scale(.55);opacity:.9}70%{transform:scale(1.25);opacity:0}100%{transform:scale(1.25);opacity:0}}',
      '.dspa-run-main{flex:1;min-width:0}',
      '.dspa-run-main h4{margin:0;font-size:13px;font-weight:600;line-height:1.5;color:var(--p-ink);overflow-wrap:anywhere}',
      '.dspa-run-main .dspa-card-desc{margin:3px 0 0;font-size:12px;line-height:1.55}',
      '.dspa-waitcond-card{display:flex;align-items:flex-start;gap:10px;padding:14px 16px;cursor:default}',
      '.dspa-waitcond-card .dspa-pulse{margin-top:6px;flex:none}',
      '.dspa-waitcond-reason{overflow-wrap:anywhere}',
      '.dspa-waitcond-at{margin:3px 0 0;font-size:11.5px;line-height:1.5;color:var(--p-t3);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}',
      '.dspa-run-item{min-width:0}',
      '.dspa-run-row[role=button]{cursor:pointer;border-radius:10px}',
      '.dspa-run-row[role=button]:hover{background:var(--p-surface2)}',
      '.dspa-run-row[role=button]:focus-visible{outline:2px solid var(--p-accent);outline-offset:-2px}',
      '.dspa-run-item.is-open{background:#fff;border:1px solid var(--p-line);border-radius:10px;min-width:0}',
      '.dspa-run-item.is-open>.dspa-run-row{border-color:transparent;border-radius:9px 9px 0 0;background:transparent}',
      '.dspa-run-item.is-open>.dspa-run-row:hover{background:var(--p-surface2)}',
      '.dspa-run-steps{margin:0 16px;padding:11px 0 14px;border-top:1px solid var(--p-track);min-width:0}',
      '.dspa-run-steps-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:8px}',
      '.dspa-run-steps-head strong{font-size:12px;font-weight:600;line-height:1.5;color:var(--p-ink2)}',
      '.dspa-run-steps-count{font-family:var(--p-mono);font-size:11px;color:var(--p-t3);white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.dspa-run-step-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}',
      '.dspa-run-step{display:flex;align-items:flex-start;gap:8px;font-size:12.5px;line-height:1.6;color:var(--p-t3);min-width:0}',
      '.dspa-run-step-text{min-width:0;overflow-wrap:anywhere}',
      '.dspa-run-step-mark{flex:none;width:16px;height:16px;box-sizing:border-box;border-radius:50%;display:inline-grid;place-items:center;font-size:10px;line-height:1;margin-top:2px;border:1px solid var(--p-line2);background:var(--p-surface);color:var(--p-t3)}',
      '.dspa-run-step.is-done{color:var(--p-ink2)}',
      '.dspa-run-step.is-done .dspa-run-step-mark{background:var(--p-green-soft);border-color:var(--p-green);color:var(--p-green);font-weight:700}',
      '.dspa-run-step.is-doing{color:var(--p-accent);font-weight:600}',
      '.dspa-run-step.is-doing .dspa-run-step-mark{border-color:var(--p-accent);background:var(--p-accent-soft);color:var(--p-accent)}',
      '.dspa-run-step.is-doing.is-loading .dspa-run-step-mark{border:2px solid var(--p-accent-soft);border-top-color:var(--p-accent);border-right-color:var(--p-accent);background:transparent;animation:dspa-run-spin .8s linear infinite}',
      '.dspa-run-step.is-todo .dspa-run-step-mark{color:var(--p-line2)}',
      '.dspa-run-step-state{margin-left:auto;flex:none;white-space:nowrap;font-family:var(--p-sans);font-size:11px;font-weight:400;line-height:1.6;color:var(--p-muted)}',
      '.dspa-run-step.is-doing .dspa-run-step-state{color:var(--p-accent)}',
      '.dspa-run-steps-empty,.dspa-run-steps-more{margin:6px 0 0;font-size:11.5px;line-height:1.6;color:var(--p-t3)}',
      '.dspa-run-steps-head+.dspa-run-steps-empty{margin-top:0}',
      '@keyframes dspa-run-spin{to{transform:rotate(360deg)}}',
      '@media (prefers-reduced-motion:reduce){.dspa-run-step.is-loading .dspa-run-step-mark{animation:none}}',
      '.dspa-elapsed{flex:none;font-family:var(--p-mono);font-size:11px;color:var(--p-t3);line-height:1.9;letter-spacing:.2px;font-variant-numeric:tabular-nums}',
      '.dspa-progress-age{font-size:11px;color:var(--p-t3);line-height:1.5;white-space:nowrap}',
      '.dspa-progress-age.is-long{color:#92400E;font-weight:500}',
      '.dspa-elapsed.is-long{color:#92400E;font-weight:600}',
      '.dspa-long-tag{font-size:10.5px;color:#92400E;background:var(--p-amber-soft);border-radius:5px;padding:0 5px;line-height:1.6;white-space:nowrap}',
      '.dspa-stage-meta{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:11.5px;color:var(--p-t3);line-height:1.5}',
      '.dspa-stage-meta .is-long{color:#92400E;font-weight:500}',
      '.dspa-run-meta-line{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:4px;font-size:11px;color:var(--p-t3);line-height:1.5}',
      '.dspa-verify-wait{font-size:11.5px;color:var(--p-t3);margin:2px 0 0;line-height:1.5}',
      '.dspa-verify-wait.is-long{color:#92400E;font-weight:500}',
      '.dspa-task-progress-age{font-size:11.5px;color:var(--p-t3);white-space:nowrap}',
      '.dspa-verify-card{display:flex;align-items:center;justify-content:space-between;gap:12px;cursor:default}',
      '.dspa-verify-card h4{margin:0;font-size:13px;font-weight:600;line-height:1.5;color:var(--p-ink);overflow-wrap:anywhere;min-width:0;flex:1}',
      '.dspa-verify-card .dspa-btn{flex:none}',
      '.dspa-verify-note{margin:2px 0 0;font-size:11.5px;line-height:1.5;color:var(--p-t3)}',
      '.dspa-effect-row{display:block;width:100%;text-align:left;background:#fff;border:1px solid var(--p-line);border-radius:10px;padding:14px 16px;cursor:pointer;font:inherit;color:var(--p-ink);transition:border-color .12s,background .12s}',
      '.dspa-effect-row:hover{border-color:var(--p-line2);background:var(--p-surface2)}',
      '.dspa-effect-row h4{margin:0;font-size:13px;font-weight:600;line-height:1.5;color:var(--p-ink);overflow-wrap:anywhere}',
      '.dspa-effect-row p{margin:4px 0 0;font-size:12.5px;line-height:1.62;color:var(--p-ink2)}',
      '.dspa-done-head{width:100%;background:none;border:0;padding:0;cursor:pointer;font:inherit;text-align:left;justify-content:space-between;margin-bottom:8px}',
      '.dspa-rsec-head-left{display:inline-flex;align-items:center;gap:6px;min-width:0}',
      '.dspa-done-card{background:#fff;border:1px solid var(--p-line);border-radius:10px;padding:2px 16px;min-width:0}',
      '.dspa-done-item{padding:12px 0;border-bottom:1px solid #F1F3F5;min-width:0}',
      '.dspa-done-item:last-child{border-bottom:0}',
      '.dspa-done-row{display:block;width:100%;background:none;border:0;padding:0;text-align:left;font:inherit;color:var(--p-ink);cursor:pointer;min-width:0}',
      '.dspa-done-row h4{margin:0;font-family:var(--p-sans);font-size:13px;font-weight:600;line-height:1.5;color:var(--p-ink);overflow-wrap:anywhere}',
      '.dspa-done-meta{margin-top:5px;display:flex;align-items:center;flex-wrap:wrap;gap:5px;font-family:var(--p-sans);font-size:11.5px;line-height:1.5;color:var(--p-ink2)}',
      '.dspa-acceptor{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:500;line-height:1.5;white-space:nowrap}',
      '.dspa-acceptor-mark{display:inline-grid;place-items:center;width:16px;height:16px;border-radius:50%;font-family:var(--p-sans);font-size:9px;font-weight:600;line-height:1;flex:none;box-sizing:border-box}',
      '.dspa-acceptor.is-secretary{color:#9A361F}',
      '.dspa-acceptor.is-secretary .dspa-acceptor-mark{background:#FAEDE7;border:1px solid #F0D3C8;color:var(--p-accent)}',
      '.dspa-acceptor.is-you{color:var(--p-green)}',
      '.dspa-acceptor.is-you .dspa-acceptor-mark{background:#E4F5EA;border:1px solid #C9E8D4;color:var(--p-green)}',
      '.dspa-acceptor.is-human{color:var(--p-amber)}',
      '.dspa-acceptor.is-human .dspa-acceptor-mark{background:var(--p-amber-soft);border:1px solid #E4D4A8;color:var(--p-amber)}',
      '.dspa-done-report-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:7px}',
      '.dspa-done-report-btn{appearance:none;border:1px solid var(--p-accent);background:var(--p-accent-soft);border-radius:999px;padding:4px 12px;min-height:28px;font-size:11.5px;font-weight:600;color:var(--p-accent);cursor:pointer}',
      '.dspa-done-report-btn:hover{background:#F2D8CB}',
      '.dspa-done-source-links{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}',
      '.dspa-done-source-links button{appearance:none;border:0;background:none;color:var(--p-ink2);font-size:11.5px;padding:0;min-height:24px;cursor:pointer;text-decoration:underline;text-underline-offset:2px}',
      '.dspa-done-report-mask{position:fixed;inset:0;z-index:80;background:rgba(16,24,40,.38);display:flex;align-items:flex-start;justify-content:center;padding:48px 16px;overflow-y:auto}',
      '.dspa-done-report-modal{position:relative;width:min(600px,100%);background:var(--p-surface);border:1px solid var(--p-line);border-radius:12px;box-shadow:0 24px 64px -20px rgba(16,24,40,.4);padding:20px 22px 18px;max-height:calc(100vh - 96px);overflow-y:auto;box-sizing:border-box}',
      '.dspa-done-report-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 34px 10px 0}',
      '.dspa-done-report-head h3{margin:0;font:600 17px/1.4 var(--p-serif);color:var(--p-ink)}',
      '.dspa-done-report-section{margin-top:12px}',
      '.dspa-done-report-section h4{margin:0 0 3px;font:600 12px/1.5 var(--p-sans);color:var(--p-accent)}',
      '.dspa-done-report-section p{margin:0;font-size:13px;line-height:1.7;color:var(--p-ink2);overflow-wrap:anywhere}',
      '.dspa-done-report-foot{margin-top:16px;padding-top:12px;border-top:1px solid var(--p-line)}',
      '.dspa-done-report-foot .dspa-done-artifacts{margin-top:0}',
      '@media (max-width:640px){.dspa-done-report-mask{padding:18px 10px}.dspa-done-report-modal{padding:16px 14px 14px;max-height:calc(100vh - 36px)}}',
      '.dspa-dot-sep{color:#C7CDD6;font-size:10px}',
      '.dspa-done-meta time{font-family:var(--p-mono);font-size:10.5px;color:var(--p-ink2);letter-spacing:0}',
      '.dspa-done-state{display:inline-flex;align-items:center;gap:4px;font-size:11px;line-height:1.5;color:var(--p-t3);white-space:nowrap}',
      '.dspa-done-state::before{content:"";width:4px;height:4px;border-radius:50%;background:#2F9E5B;flex:none}',
      '.dspa-done-state.is-pending::before{background:#D97706}',
      '.dspa-sec-note{margin:7px 0 0;padding:8px 10px;border-radius:8px;background:var(--p-surface2);font-size:12px;line-height:1.65;color:var(--p-ink2);overflow-wrap:anywhere}',
      '.dspa-done-artifacts{display:flex;flex-wrap:wrap;gap:8px;margin-top:7px}',
      '.dspa-done-artifact{appearance:none;border:1px solid var(--p-line);background:var(--p-surface);border-radius:999px;padding:4px 10px;min-height:28px;font-size:11.5px;color:var(--p-accent);cursor:pointer}',
      '.dspa-done-artifact:hover{background:var(--p-accent-soft)}',
      '.dspa-done-artifact-view{margin:7px 0 0;padding:12px;border:1px solid var(--p-line);border-radius:9px;background:var(--p-surface);font-size:12px;line-height:1.65;color:var(--p-ink2);white-space:pre-wrap;overflow-wrap:anywhere;max-height:260px;overflow-y:auto}',
      '.dspa-done-artifact-view button{appearance:none;border:0;background:none;color:var(--p-accent);font-size:11.5px;padding:2px 0;cursor:pointer}',
      '.dspa-day-group{margin-top:8px;background:#fff;border:1px solid var(--p-line);border-radius:10px;min-width:0}',
      '.dspa-day-toggle{cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;font-family:var(--p-sans);font-size:12px;font-weight:500;line-height:1.5;color:var(--p-ink);min-width:0}',
      '.dspa-day-toggle::-webkit-details-marker{display:none}',
      '.dspa-day-weekday{color:var(--p-t3);font-weight:400;margin-left:3px}',
      '.dspa-day-meta{display:inline-flex;align-items:center;gap:8px;flex:none}',
      '.dspa-day-count{font-size:11px;color:var(--p-t3);font-variant-numeric:tabular-nums}',
      '.dspa-day-chev{display:inline-block;font-size:9px;line-height:1;color:var(--p-t3);transition:transform .15s}',
      '.dspa-day-group[open] .dspa-day-chev{transform:rotate(90deg)}',
      '.dspa-day-body{padding:0 12px 0}',
      '.dspa-day-group .dspa-done-card{border:0;border-radius:0;padding:0;background:transparent}',
      '.dspa-float-rail .dspa-rnote-card{padding:14px 16px 6px}',
      '.dspa-rnote-form{display:flex;gap:7px;align-items:center}',
      '.dspa-rnote-form input{flex:1 1 auto;min-width:0;height:34px;border:1px solid var(--p-line2);border-radius:7px;background:#fff;padding:0 10px;font:12.5px var(--p-sans);color:var(--p-ink);outline:none;transition:border-color .12s,box-shadow .12s}',
      '.dspa-rnote-form input::placeholder{color:var(--p-t3)}',
      '.dspa-rnote-form input:focus{border-color:var(--p-accent);box-shadow:0 0 0 3px var(--p-accent-soft)}',
      '.dspa-rnote-add{flex:none;height:34px;padding:0 12px;border-radius:7px;border:1px solid var(--p-accent);background:var(--p-accent);color:#fff;font:500 12px var(--p-sans);cursor:pointer;transition:background .12s,border-color .12s}',
      '.dspa-rnote-add:hover{background:var(--p-accent-hover);border-color:var(--p-accent-hover);color:#fff}',
      '.dspa-rnote-add:disabled{opacity:.52;cursor:default}',
      '.dspa-rnote-hint{margin:5px 2px 0;font-size:12px;color:var(--p-accent)}',
      '.dspa-rnotes{display:flex;flex-direction:column;gap:0;margin-top:9px;border-top:1px solid #F1F3F5}',
      '.dspa-rnote{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:35px;padding:7px 0;border:0;border-bottom:1px solid #F1F3F5;border-radius:0;background:transparent;min-width:0}',
      '.dspa-rnote:last-child{border-bottom:0}',
      '.dspa-rnote-text{flex:1 1 auto;min-width:0;font-size:12.5px;line-height:1.55;color:var(--p-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.dspa-rnote-acts{display:flex;align-items:center;gap:2px;flex:none;white-space:nowrap}',
      '.dspa-rnote-act{flex:none;appearance:none;border:0;background:transparent;color:var(--p-ink2);font:500 11.5px var(--p-sans);line-height:1.5;padding:5px 5px;border-radius:5px;cursor:pointer;white-space:nowrap;transition:color .12s,background .12s}',
      '.dspa-rnote-act:hover{color:var(--p-ink);background:#F1F3F5}',
      '.dspa-rnote-del:hover{color:var(--p-accent)}',
      '.dspa-rnote-act:disabled{color:var(--p-t3);background:transparent;cursor:default}',
      '.dspa-rnote-act:focus-visible{outline:2px solid var(--p-accent);outline-offset:2px}',
      '.dspa-rnote-go{flex:none;appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:2px;min-height:27px;box-sizing:border-box;border:0;border-radius:5px;background:transparent;color:#1F5C46;font:600 12px/1.5 var(--p-sans);padding:3px 4px;cursor:pointer;white-space:nowrap;transition:color .12s}',
      '.dspa-rnote-go:hover{color:#174c38;text-decoration:none}',
      '.dspa-rnote-go:disabled{color:var(--p-t3);cursor:default;text-decoration:none}',
      '.dspa-rnote-check{display:block;line-height:1;pointer-events:none}',
      '.dspa-rnote-editing{flex-direction:column;align-items:stretch;gap:6px;padding:8px 0}',
      '.dspa-rnote-edit-input{width:100%;min-width:0;box-sizing:border-box;min-height:34px;max-height:140px;resize:vertical;border:1px solid var(--p-accent);background:#fff;border-radius:7px;padding:6px 10px;font:12.5px/1.55 var(--p-sans);color:var(--p-ink);outline:none;box-shadow:0 0 0 3px var(--p-accent-soft)}',
      '.dspa-rnote-edit-actions{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap}',
      '.dspa-rnote-edit-tip{margin-right:auto;font-size:11.5px;line-height:1.5;color:var(--p-t3)}',
      '.dspa-rnote-edit-cancel{height:28px;padding:0 10px;border-radius:7px;border:1px solid var(--p-line2);background:#fff;color:var(--p-ink2);font:500 12px var(--p-sans);cursor:pointer}',
      '.dspa-rnote-edit-save{height:28px;padding:0 12px;border-radius:7px;border:1px solid var(--p-accent);background:var(--p-accent);color:#fff;font:600 12px var(--p-sans);cursor:pointer}',
      '.dspa-rnote-edit-cancel:disabled,.dspa-rnote-edit-save:disabled{opacity:.52;cursor:default}',
      '.dspa-rnote-edit-cancel:focus-visible,.dspa-rnote-edit-save:focus-visible{outline:2px solid var(--p-accent);outline-offset:2px}',
      '/* 工作台 · 任务列表 */',
      '.dspa-wb{max-width:1180px;margin:0 auto;padding:0 0 40px}',
      '.dspa-wb-head{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:18px;flex-wrap:wrap}',
      '.dspa-wb-head h2{margin:0;font:600 24px/1.3 var(--p-sans);letter-spacing:-.01em;color:var(--p-ink);white-space:nowrap}',
      '.dspa-wb-tools{display:flex;align-items:center;gap:8px;flex:none;flex-wrap:wrap}',
      '.dspa-wb-search{position:relative;display:flex;align-items:center}',
      '.dspa-wb-search svg{position:absolute;left:10px;width:14px;height:14px;color:var(--p-t3);pointer-events:none}',
      '.dspa-wb-search input{width:228px;max-width:100%;height:34px;padding:0 10px 0 30px;border:1px solid var(--p-line2);border-radius:7px;background:#fff;font:12.5px var(--p-sans);color:var(--p-ink);outline:none;transition:border-color .12s,box-shadow .12s}',
      '.dspa-wb-search input::placeholder{color:var(--p-t3)}',
      '.dspa-wb-search input:focus{border-color:var(--p-accent);box-shadow:0 0 0 3px var(--p-accent-soft)}',
      '.dspa-wb-tools .dspa-btn{height:34px;min-height:34px;padding:0 12px}',
      '.dspa-wb-stats{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));background:#fff;border:1px solid var(--p-line);border-radius:10px;padding:13px 0;margin-bottom:16px}',
      '.dspa-wb-stat{padding:0 15px;border-left:1px solid #F1F3F5;min-width:0;display:flex;flex-direction:column;gap:0}',
      '.dspa-wb-stat:first-child{border-left:0}',
      '.dspa-wb-stat-label{display:flex;align-items:center;gap:6px;font-size:11.5px;line-height:1.5;color:var(--p-ink2);white-space:nowrap}',
      '.dspa-wb-stat-num{margin-top:4px;display:flex;align-items:baseline;gap:4px;font-family:var(--p-mono);font-size:22px;font-weight:600;line-height:1.2;letter-spacing:-.5px;color:var(--p-ink);font-variant-numeric:tabular-nums}',
      '.dspa-wb-filter{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:14px;flex-wrap:wrap}',
      '.dspa-wb-chips{display:flex;align-items:center;flex-wrap:wrap;gap:3px}',
      '.dspa-wb-chip{appearance:none;display:inline-flex;align-items:center;gap:4px;height:30px;padding:0 10px;border:1px solid transparent;border-radius:7px;background:transparent;font:12px var(--p-sans);color:var(--p-ink2);white-space:nowrap;cursor:pointer}',
      '.dspa-wb-chip:hover{background:#EEF1F5;color:var(--p-ink)}',
      '.dspa-wb-chip[aria-pressed="true"]{background:#fff;border-color:var(--p-line);color:var(--p-ink);font-weight:600;box-shadow:0 1px 2px rgba(16,24,40,.05)}',
      '.dspa-wb-chip .dspa-wb-chip-n{font-family:var(--p-mono);font-size:10.5px;color:var(--p-t3);margin-left:1px;font-weight:400}',
      '.dspa-wb-chip[aria-pressed="true"] .dspa-wb-chip-n{color:var(--p-ink2)}',
      '.dspa-wb-sort{font-size:11.5px;color:var(--p-t3);white-space:nowrap}',
      '.dspa-wb-streams{display:flex;align-items:center;flex-wrap:wrap;gap:4px 6px;margin:-6px 0 14px;font-size:11.5px;color:var(--p-t3)}',
      '.dspa-wb-streams-label{font-weight:600;letter-spacing:.04em;margin-right:2px}',
      '.dspa-wb-streams .dspa-btn.small{min-height:24px;height:24px;padding:0 8px;font-size:11px;border-color:var(--p-line);color:var(--p-ink2)}',
      '.dspa-wb-streams .dspa-btn.small.primary{border-color:var(--p-accent);color:#fff}',
      '.dspa-wb-streams-more{margin:2px 0 0;flex-basis:100%;font-size:11.5px;color:var(--p-ink2)}',
      '.dspa-wb-streams-more summary{cursor:pointer;list-style:none;color:var(--p-t3);display:inline-flex;align-items:center;gap:4px}',
      '.dspa-wb-streams-more summary::-webkit-details-marker{display:none}',
      '.dspa-wb-stream-info{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;padding:6px 0 0;font-size:12px;line-height:1.6;color:var(--p-ink2)}',
      '.dspa-wb-stream-info strong{color:var(--p-ink)}',
      '.dspa-wb-stream-form{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;flex-basis:100%}',
      '.dspa-wb-stream-form input{flex:1 1 160px;min-width:0;height:32px;border:1px solid var(--p-line2);border-radius:7px;background:#fff;padding:0 10px;font:12px var(--p-sans);color:var(--p-ink)}',
      '.dspa-wb-group{margin-top:20px;min-width:0}',
      '.dspa-wb-group-head{display:flex;align-items:center;gap:6px;min-height:20px;margin-bottom:8px}',
      '.dspa-wb-group-head h2{margin:0;font-size:12.5px;font-weight:600;line-height:1.5;letter-spacing:.04em;color:var(--p-ink2);white-space:nowrap}',
      '.dspa-wb-count{font-family:var(--p-mono);font-size:11px;font-weight:500;color:var(--p-t3);font-variant-numeric:tabular-nums}',
      '.dspa-wb-list{display:flex;flex-direction:column;gap:10px}',
      '.dspa-wb-list.is-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:stretch}',
      '.dspa-wb-list.is-two>.dspa-wb-card{display:flex;flex-direction:column}',
      '.dspa-wb-group .dspa-wb-card{padding:16px 18px}',
      '.dspa-wb-group .dspa-card-title{font-size:14px}',
      '.dspa-tcard-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:12px;padding-top:11px;border-top:1px solid #F1F3F5}',
      '.dspa-tcard-foot .dspa-actions{margin-top:0}',
      '.dspa-meta-line{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:11.5px;line-height:1.5;color:var(--p-t3)}',
      '.dspa-meta-line .dspa-meta-strong{color:var(--p-ink2)}',
      '.dspa-meta-line .dspa-meta-dot{color:#C7CDD6;font-size:10px}',
      '.dspa-wb-verify{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;cursor:default;background:#fff;border:1px solid var(--p-line);border-radius:10px;min-width:0}',
      '.dspa-wb-verify h4{margin:0;font-size:14px;font-weight:600;line-height:1.5;color:var(--p-ink);overflow-wrap:anywhere;min-width:0;flex:1}',
      '.dspa-wb-verify .dspa-btn{flex:none}',
      '.dspa-wb-running{display:flex;align-items:flex-start;gap:10px;padding:15px 18px;cursor:default}',
      '.dspa-wb-running .dspa-run-main h4{font-size:14px}',
      '.dspa-wb-running .dspa-run-main .dspa-card-desc{font-size:12.5px;margin-top:4px}',
      '.dspa-wb-running .dspa-meta-line{margin-top:8px}',
      '.dspa-wb-plain-card{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;text-align:left;background:#fff;border:1px solid var(--p-line);border-radius:10px;padding:12px 16px;font:inherit;color:var(--p-ink);cursor:pointer}',
      '.dspa-wb-plain-card:hover{border-color:var(--p-line2);background:var(--p-surface2)}',
      '.dspa-wb-plain-card strong{font-size:13px;font-weight:600;line-height:1.5;overflow-wrap:anywhere}',
      '.dspa-wb-plain-card small{font-size:11.5px;color:var(--p-t3);white-space:nowrap;flex:none}',
      '.dspa-wb-table-card{background:#fff;border:1px solid var(--p-line);border-radius:10px;overflow:hidden}',
      '.dspa-wb-table{width:100%;border-collapse:collapse;font-family:var(--p-sans);font-size:12.5px}',
      '.dspa-wb-table th{padding:9px 12px;background:var(--p-surface2);border-bottom:1px solid var(--p-line);font-size:11px;font-weight:500;color:var(--p-t3);text-align:left;letter-spacing:.04em;white-space:nowrap}',
      '.dspa-wb-table th:first-child,.dspa-wb-table td:first-child{padding-left:18px}',
      '.dspa-wb-table th:last-child,.dspa-wb-table td:last-child{padding-right:18px;text-align:right}',
      '.dspa-wb-table td{padding:11px 12px;border-bottom:1px solid #F1F3F5;vertical-align:middle;color:var(--p-ink2)}',
      '.dspa-wb-table tbody tr:last-child td{border-bottom:0}',
      '.dspa-wb-table tbody tr{cursor:pointer;transition:background .1s}',
      '.dspa-wb-table tbody tr:hover{background:var(--p-surface2)}',
      '.dspa-wb-table tbody tr:focus-visible{outline:2px solid rgba(168,58,33,.38);outline-offset:-2px}',
      '.dspa-td-task strong{display:block;font-size:13px;font-weight:600;line-height:1.5;color:var(--p-ink);overflow-wrap:anywhere}',
      '.dspa-td-note{display:block;margin-top:3px;font-size:11.5px;line-height:1.55;color:var(--p-ink2);overflow-wrap:anywhere}',
      '.dspa-td-note button{appearance:none;border:0;background:none;color:var(--p-accent);font-size:11.5px;padding:0;min-height:24px;cursor:pointer;margin-right:8px}',
      '.dspa-td-stream{font-size:12px;color:var(--p-ink2);white-space:nowrap}',
      '.dspa-td-acceptor{white-space:nowrap}',
      '.dspa-td-time{font-family:var(--p-mono);font-size:11px;color:var(--p-ink2);white-space:nowrap;text-align:right}',
      '.dspa-td-time .dspa-done-state{margin-left:6px;font-family:var(--p-sans);font-size:11px}',
      '.dspa-wb-empty{background:#fff;border:1px solid var(--p-line);border-radius:10px;padding:36px 20px;text-align:center}',
      '.dspa-wb-empty strong{display:block;font-size:13.5px;font-weight:600;color:var(--p-ink)}',
      '.dspa-wb-empty p{margin:5px 0 12px;font-size:12.5px;color:var(--p-ink2)}',
      '.dspa-modal-mask{position:fixed;inset:0;z-index:70;background:rgba(16,24,40,.32);display:flex;align-items:flex-start;justify-content:center;padding:48px 16px;overflow-y:auto}',
      '.dspa-modal{position:relative;width:min(600px,100%);background:#fff;border:1px solid var(--p-line);border-radius:10px;box-shadow:0 24px 64px -20px rgba(16,24,40,.35);padding:20px 20px 16px;max-height:calc(100vh - 96px);overflow-y:auto;box-sizing:border-box}',
      '.dspa-modal-close{position:absolute;top:10px;right:10px;z-index:2;appearance:none;width:28px;height:28px;border:0;border-radius:7px;background:transparent;color:var(--p-t3);font-size:18px;line-height:1;display:grid;place-items:center;cursor:pointer}',
      '.dspa-modal-close:hover{background:#F3F5F7;color:var(--p-ink)}',
      '.dspa-modal .dspa-detail{position:static;border:0;border-radius:0;box-shadow:none;padding:0 34px 0 0;background:transparent}',
      '.dspa-modal .dspa-detail-summary-title{font-size:16px;font-weight:600;color:var(--p-ink)}',
      '.dspa-modal .dspa-detail-toggle{border-radius:7px;border:1px solid var(--p-line2);background:#fff;color:var(--p-ink2);min-height:28px;padding:0 10px;font-size:12px}',
      '.dspa-modal .dspa-detail-toggle:hover,.dspa-modal .dspa-detail-toggle[aria-expanded="true"]{border-color:#C3CAD3;color:var(--p-ink);background:var(--p-surface2)}',
      '.dspa-modal .dspa-stage-box,.dspa-modal .dspa-need,.dspa-modal .dspa-card.compact{background:var(--p-surface2);border:1px solid #EEF1F5;border-radius:7px}',
      '.dspa-float-rail .dspa-rail-v2{gap:16px}',
      '.dspa-float-rail .dspa-rsec+.dspa-rsec{margin-top:0}',
      '/* wally 响应式 */',
      '@media (max-width:980px){.dspa-wb-list.is-two{grid-template-columns:1fr}.dspa-wb-stats{grid-template-columns:repeat(3,minmax(0,1fr));row-gap:12px}.dspa-wb-stat:nth-child(4){border-left:0}}',
      '@media (max-width:720px){.dspa-chrome{height:48px;padding:0 12px;gap:8px}.dspa-chrome-title{display:none}.dspa-chrome .dspa-tabs{flex:1 1 auto;overflow-x:auto}.dspa-chrome .dspa-open-chat{height:28px;padding:0 9px;font-size:11.5px}}@media (max-width:520px){.dspa-chrome .dspa-open-chat{width:30px;padding:0;justify-content:center;font-size:0}.dspa-chrome .dspa-open-chat::before{content:"←";font-size:14px}}',
      '@media (max-width:640px){.dspa-wb-head h2{font-size:22px}.dspa-wb-search input{width:180px}.dspa-wb-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.dspa-wb-stat:nth-child(odd){border-left:0}.dspa-wb-table th:nth-child(2),.dspa-wb-table td:nth-child(2){display:none}.dspa-chrome-title{display:none}.dspa-wb-verify{padding:12px 14px}.dspa-wb-group .dspa-wb-card{padding:14px}.dspa-wb-table th:first-child,.dspa-wb-table td:first-child{padding-left:12px}.dspa-wb-table th:last-child,.dspa-wb-table td:last-child{padding-right:12px}}',
      '@media (prefers-reduced-motion:reduce){.dspa-pulse::after{animation:none;opacity:.45}}',
      '.dspa-wb-group:first-of-type{margin-top:0}',
      '.dspa-wb-fold{margin-top:20px;min-width:0}',
      '.dspa-wb-fold>summary{cursor:pointer;list-style:none;display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;letter-spacing:.04em;color:var(--p-ink2);margin-bottom:8px;min-height:20px}',
      '.dspa-wb-fold>summary::-webkit-details-marker{display:none}',
      '.dspa-wb-fold[open]>summary .dspa-day-chev{transform:rotate(90deg)}',
      '.dspa-wb-fold .dspa-wb-list{margin-top:8px}',
      '.dspa-wb-verify-main{min-width:0;flex:1}',
      '.dspa-wb-verify .dspa-verify-note{margin-top:2px}',
      '.dspa-wb-suggest-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;align-items:stretch}',
      '.dspa-wb-suggest-list.is-one{grid-template-columns:minmax(0,1fr)}',
      '@media (max-width:980px){.dspa-wb-suggest-list{grid-template-columns:1fr}}',
      '.dspa-wb-effects .dspa-wb-card{display:block}',
      '.dspa-wb-text-btn{appearance:none;border:0;background:none;padding:0;font:inherit;color:inherit;text-align:left;cursor:pointer}',
      '.dspa-wb-dispatch-form{display:flex;flex-direction:column;gap:10px;margin-top:12px}',
      '.dspa-wb-dispatch-form input,.dspa-wb-dispatch-form textarea{width:100%;box-sizing:border-box;border:1px solid var(--p-line2);border-radius:7px;background:#fff;padding:8px 10px;font:13px/1.6 var(--p-sans);color:var(--p-ink);outline:none}',
      '.dspa-wb-dispatch-form input{height:36px}',
      '.dspa-wb-dispatch-form textarea{min-height:96px;resize:vertical}',
      '.dspa-wb-dispatch-form input:focus,.dspa-wb-dispatch-form textarea:focus{border-color:var(--p-accent);box-shadow:0 0 0 3px var(--p-accent-soft)}',
      '.dspa-wb-dispatch-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}',
      '.dspa-wb-dispatch-modal{width:min(480px,100%)}',
      '.dspa-wb-dispatch-modal h3{margin:0 0 4px;font-size:15px;font-weight:600;color:var(--p-ink)}',
      '.dspa-wb-dispatch-modal p{margin:0;font-size:12px;color:var(--p-ink2)}',
            '@media (prefers-reduced-motion:reduce){.dspa-root *{transition:none!important;animation:none!important}}',19586901958690
    ].join('')

    function pad2(n) { return (n < 10 ? '0' : '') + n }
    function isExpiredOf(s, a) {
      if (a.state !== 'pending' || !a.expiresAt) return false
      const ts = Date.parse(a.expiresAt)
      return Number.isFinite(ts) && Date.now() >= ts
    }
    function pendingApprovalsOf(s) { return s.approvals.filter(a => a.state === 'pending' && !isExpiredOf(s, a)) }
    function humanOpenOf(s) { return s.tasks.filter(t => t.owner === 'human' && (t.status === 'open' || t.status === undefined) && t.state !== 'done') }
    function suggestionBadgeLabel(t) { return t.kind === 'suggestion' ? '建议' : t.kind === 'decision' ? '要你决定' : '派给你的' }
    function newSuggestionCardOf(t) {
      const raw = t && t.card && typeof t.card === 'object' ? t.card : null
      if (!raw) return null
      const text = (v) => typeof v === 'string' ? v.trim() : ''
      if (!['title', 'action', 'why', 'evidence'].some(k => text(raw[k]))) return null
      return {
        title: text(raw.title) || text(t.title),
        action: text(raw.action) || text(t.detail),
        why: text(raw.why) || text(t.reason),
        evidence: text(raw.evidence) || text(t.suggestion && t.suggestion.evidence) || text(t.suggestion && t.suggestion.basis)
      }
    }
    const SUGGESTION_HIDDEN_OPTION_VALUES = ['later', 'never']
    function suggestionVisibleOptions(t, fallback) {
      const valid = (o) => o && typeof o === 'object' && typeof o.value === 'string' && o.value.trim()
      const raw = Array.isArray(t && t.options) ? t.options.filter(valid) : []
      const shown = raw.filter(o => !SUGGESTION_HIDDEN_OPTION_VALUES.includes(o.value)).map((o, i) => ({ value: o.value, label: o.value === 'reject' ? '不改' : o.value === 'accept' ? '采纳' : String(o.label || o.value || ('选项' + (i + 1))) }))
      return shown.length ? shown : (fallback || [{ value: 'accept', label: '采纳' }, { value: 'reject', label: '不改' }])
    }
    function pickRecommendOf(wanted, options) {
      if (options.some(o => o.value === wanted)) return wanted
      if (options.some(o => o.value === 'accept')) return 'accept'
      return options[0] ? options[0].value : wanted
    }
    function suggestionOptionsOf(t, card) {
      const valid = (o) => o && typeof o === 'object' && typeof o.value === 'string' && o.value.trim()
      const has = Array.isArray(t.options) && t.options.filter(valid).length > 0
      if (t && t.kind === 'suggestion') {
        const options = suggestionVisibleOptions(t)
        return { options, recommend: pickRecommendOf(t.recommend, options) }
      }
      if (has) return { options: t.options.filter(valid).map((o, i) => ({ value: o.value, label: String(o.label || o.value || ('选项' + (i + 1))) })), recommend: t.recommend }
      if (card) { const isSuggestion = t && t.kind === 'suggestion'; const options = isSuggestion ? [{ value: 'accept', label: '采纳' }, { value: 'reject', label: '不改' }] : [{ value: 'accept', label: '采纳' }, { value: 'later', label: '先放着' }, { value: 'reject', label: '不用' }]; return { options, recommend: pickRecommendOf(t.recommend || 'accept', options) } }
      return { options: [{ value: 'ok', label: '知道了' }], recommend: t.recommend }
    }
    let suggestionEvidenceSeq = 0
    function SuggestionEvidenceBlock({ why, evidence }) {
      const [open, setOpen] = useState(false)
      const idRef = useRef('')
      if (!idRef.current) idRef.current = 'dspa-evidence-' + (++suggestionEvidenceSeq)
      if (!why && !evidence) return null
      return h('div', { className: 'dspa-card-evidence-wrap' },
        h('button', { type: 'button', className: 'dspa-evidence-toggle', 'aria-expanded': open ? 'true' : 'false', 'aria-controls': idRef.current, onClick: () => setOpen((v) => !v) },
          '依据', h('span', { className: 'dspa-evidence-caret', 'aria-hidden': 'true' }, '▾')),
        open ? h('div', { id: idRef.current, className: 'dspa-card-why' },
          why ? h('div', { className: 'dspa-why-row' }, h('span', { className: 'dspa-evidence-label' }, '为什么'), h('p', null, why)) : null,
          evidence ? h('div', { className: 'dspa-why-row' }, h('span', { className: 'dspa-evidence-label' }, '证据 / 现状'), h('p', { className: 'dspa-card-evidence' }, evidence)) : null) : null)
    }
    function renderSuggestionCard(t, opts) {
      const { variant, disabled, onPick, onDismiss, legacy } = opts || {}
      const card = newSuggestionCardOf(t)
      if (!card) return legacy(t)
      const { options, recommend } = suggestionOptionsOf(t, card)
      const why = card.why
      const evidence = card.evidence && card.evidence !== why ? card.evidence : ''
      const className = (variant === 'rail' ? 'dspa-rail-card compact ask' : 'dspa-status-tab') + ' dspa-suggest-card dspa-wb-card'
      const hasBasis = !!(why || evidence)
      return h('div', { key: t.id, className },
        h('div', { className: 'dspa-card-head' },
          h('h3', { className: 'dspa-card-title' }, card.title),
          hasBasis ? h('details', { className: 'dspa-more-details' },
            h('summary', { 'aria-label': '展开依据', title: '依据' }, h('span', { className: 'dspa-chev', 'aria-hidden': 'true' }, '▾')),
            h('div', { className: 'dspa-evidence-pop' },
              why ? h('div', { className: 'dspa-why-row' }, h('span', { className: 'dspa-evidence-label' }, '为什么'), h('p', null, why)) : null,
              evidence ? h('div', { className: 'dspa-why-row' }, h('span', { className: 'dspa-evidence-label' }, '证据 / 现状'), h('p', { className: 'dspa-card-evidence' }, evidence)) : null)) : null),
        card.action ? h('p', { className: 'dspa-card-desc is-clamp dspa-suggest-action', title: card.action }, card.action) : null,
        h('div', { className: 'dspa-actions dspa-suggest-actions' }, options.map((o) => {
          const isRecommend = o.value === recommend
          return h('button', { key: o.value, type: 'button', disabled: !!disabled, className: 'dspa-btn small' + (isRecommend ? ' primary' : ''), 'data-recommended': isRecommend ? 'true' : undefined, onClick: () => onPick(o) }, o.label)
        }), onDismiss ? h('button', { key: 'dismiss', type: 'button', disabled: !!disabled, className: 'dspa-btn small dspa-suggest-dismiss', title: '收起这张卡，不发消息，也不记为拒绝', onClick: () => onDismiss(t) }, '收起') : null))
    }

    function queuedOf(s) { return s.tasks.filter(t => t && t.owner !== 'human' && t.state === 'doing' && t.flag === 'wait' && t.workerState === 'queued') }
    function aiRunningOf(s) { return s.tasks.filter(t => t.owner !== 'human' && t.state === 'doing' && t.flag === 'run' && t.flagText !== '到点复查') }
    function aiVerifyOf(s) { return s.tasks.filter(t => t.owner !== 'human' && t.state === 'doing' && t.flag === 'done') }
    function stalledOf(s) { return s.tasks.filter(t => t.owner !== 'human' && t.state === 'doing' && t.flag === 'wait' && t.flagText !== '等你' && t.flagText !== '等外部' && t.flagText !== '到点复查' && !(t.workerState === 'queued')) }
    function waitConditionOf(s) {
      const tasks = s && Array.isArray(s.tasks) ? s.tasks : []
      // 到点复查由后端 processWaits 写成 flag='run'、flagText='到点复查'（waitAt 已清空），所以不能只按 flag='wait' 取。
      return tasks.filter(t => t && t.owner !== 'human' && t.state === 'doing' && (t.flagText === '到点复查' || (t.flag === 'wait' && t.flagText === '等外部')) && t.workerState !== 'queued')
    }
    function waitCondReasonOf(t) { return String((t && t.waitFor) || '').trim() || '外部条件' }
    function waitCondTimeTextOf(t, now) {
      const at = Number(t && t.waitAt) || 0
      if (at > 0) {
        const d = new Date(at)
        const p2 = (n) => String(n).padStart(2, '0')
        const label = (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + p2(d.getHours()) + ':' + p2(d.getMinutes())
        return at <= (Number(now) || Date.now()) ? '到点复查：' + label + '（已到点）' : '到 ' + label + ' 复查'
      }
      if (t && t.flagText === '到点复查') return '已到点，等你决定要不要继续'
      return ''
    }
    function streamsOf(s) { return s.streams || [] }
    function streamNameOf(s, id) { const st = (s.streams || []).find(x => x.id === id); return st ? st.title : '' }
    /** 项目卡是纯事实快照：目标 + 最近已定结论 + 相关链接；旧数据的待定/下一步不再读。 */
    function briefOf(st) {
      if (!st) return { version: 0, goal: '', decisions: [], links: { sessions: [], files: [], tasks: [] } }
      const b = st.brief && typeof st.brief === 'object' ? st.brief : {}
      const facts = (x) => { const v = String(x && x.text || '').trim(); return v && !/^(?:无|无。|暂无|暂无。|（无）|\(无\)|未定|（还没定）|没有|待补|占位.*)$/.test(v) }
      const decisions = Array.isArray(b.decisions) ? b.decisions.filter(x => x && x.active !== false && facts(x)) : []
      return { version: Number(b.version) || 0, goal: b.goal || st.goal || '', decisions, links: b.links && typeof b.links === 'object' ? b.links : { sessions: [], files: [], tasks: [] } }
    }
    /** 项目活跃度只按任务活跃度算（不设状态字段）：有进行中/待验收任务或最近 3 天有任务或更新 = 活跃，否则休眠。 */
    function projectActiveOf(s, st, now) {
      const ts = (s.tasks || []).filter(t => t && t.streamId === st.id && t.owner !== 'human')
      const doing = ts.filter(t => t.state === 'doing').length
      const latest = ts.reduce((m, t) => Math.max(m, Number(t.acceptedAt || t.finishedAt || t.updatedAt || t.createdAt || 0), ...(t.events || []).map(e => Number(e.at) || 0)), 0)
      const b = briefOf(st)
      const last = Math.max(latest, Number((st.brief && st.brief.updatedAt) || st.updatedAt || 0))
      return doing > 0 || (last > 0 && (now || Date.now()) - last <= 3 * 24 * 3600 * 1000)
    }
    function badgeClass(flag) { return flag === 'wait' ? 'wait' : flag === 'done' ? 'done' : 'run' }
    function taskAcceptedOf(t) {
      if (!t || t.owner === 'human' || t.state !== 'done') return false
      if (Number(t.acceptedAt) > 0) return true
      return Array.isArray(t.events) && t.events.some(e => e && e.type === 'verified')
    }
    function taskEffectiveOf(t) {
      if (!taskAcceptedOf(t)) return false
      if (Number(t.effectiveAt) > 0) return true
      return !(Number(t.acceptedAt) > 0)
    }
    function taskLifecycleOf(t) {
      if (!t || t.owner === 'human') return { stage: '', label: t && t.flagText || '', note: '' }
      if (taskAcceptedOf(t)) {
        if (taskEffectiveOf(t)) return { stage: 'effective', label: '已生效', note: '已生效：生产已加载新代码。' }
        const method = t.effectiveMethod || ''
        return { stage: 'awaiting-effect', label: '已验收 · 待生效', note: '已验收，当前卡在生效：等人生搭子核对生产 8080 是否加载新代码。' + (method ? '（生效方式：' + method + '）' : '') }
      }
      if (t.state === 'doing' && t.flag === 'done') return { stage: 'verify', label: '待验收', note: '当前卡在验收：等你看 Worker 的产出。' }
      return { stage: '', label: t.flagText || '', note: '' }
    }
    function badgeOf(t) {
      const lc = taskLifecycleOf(t)
      if (lc.stage === 'effective') return 'run'
      if (lc.stage === 'awaiting-effect') return 'done'
      return badgeClass(t && t.flag)
    }
    function taskLabelOf(t) { const lc = taskLifecycleOf(t); return lc.stage ? lc.label : (t && t.flagText || '') }
    function deliveryKeyOf(t) { const v = String(t && (t.deliveryId || t.deliveryKey || t.acceptGroup || t.groupId) || '').trim(); return v || ('task:' + String(t && t.id || '')) }
    function verifyGroupsOf(tasks) {
      const map = new Map()
      for (const t of (tasks || []).filter(x => x && x.owner !== 'human' && x.state === 'doing' && x.flag === 'done')) {
        const k = deliveryKeyOf(t)
        if (!map.has(k)) map.set(k, [])
        map.get(k).push(t)
      }
      return Array.from(map.entries()).map(([key, items]) => ({ key, items, lead: items[0] }))
    }
    function taskStepsOf(t) {
      if (!t) return { steps: [], total: 0, current: 0, kind: 'none', done: false }
      const doneFlag = t.state === 'done' || t.flag === 'done' || t.flagText === '待验收' || t.flagText === '已完成'
      const raw = Array.isArray(t.steps) ? t.steps.map(s => String(s || '').replace(/\s+/g, ' ').trim()).filter(Boolean) : []
      if (raw.length) {
        let cur = Number.isFinite(Number(t.currentStep)) ? Math.floor(Number(t.currentStep)) : 0
        if (doneFlag) cur = raw.length
        else if (cur < 1 && t.state === 'doing' && t.flag === 'run') cur = 1
        cur = Math.max(0, Math.min(cur, raw.length))
        const steps = raw.map((text, i) => ({ text, state: doneFlag || i < cur - 1 ? 'done' : i === cur - 1 ? 'doing' : 'todo' }))
        return { steps, total: raw.length, current: cur, kind: 'steps', done: doneFlag }
      }
      const progress = Array.isArray(t.progress) ? t.progress.filter(p => p && String(p.text || '').trim()) : []
      if (progress.length) {
        const items = progress.slice(-4).map(p => String(p.text).replace(/\s+/g, ' ').trim().slice(0, 90))
        const cur = items.length
        const steps = items.map((text, i) => ({ text, state: doneFlag || i < cur - 1 ? 'done' : 'doing' }))
        return { steps, total: items.length, current: cur, kind: 'progress', done: doneFlag }
      }
      return { steps: [], total: 0, current: 0, kind: 'none', done: doneFlag }
    }
    function taskActionLine(t) {
      if (!t) return ''
      const note = String(t.stepNote || '').trim()
      if (note) return note
      const raw = Array.isArray(t.steps) ? t.steps.map(s => String(s || '').replace(/\s+/g, ' ').trim()).filter(Boolean) : []
      const cur = Math.floor(Number(t.currentStep) || 0)
      if (t.state === 'doing' && t.flag === 'run' && cur >= 1 && cur <= raw.length) {
        const step = raw[cur - 1]
        if (step) return /^正在/.test(step) ? step : '正在' + step
      }
      return String(t.currentActivity || t.sub || (t.detail || '').split('。')[0] || '').trim()
    }
    function fmtElapsed(ms) {
      const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000))
      const m = Math.floor(total / 60)
      return pad2(m) + ':' + pad2(total % 60)
    }
    function fmtClockTime(at) {
      const d = new Date(Number(at) || 0)
      return pad2(d.getHours()) + ':' + pad2(d.getMinutes())
    }
    function shouldResumePoll({ visible, hadFailure, inflight, lastFetchAt, now, throttleMs = 1000, intervalMs = 4000 }) {
      if (!visible || inflight) return false
      if (now - (Number(lastFetchAt) || 0) < throttleMs) return false
      return hadFailure || now - (Number(lastFetchAt) || 0) >= intervalMs
    }
    function shouldThrottlePoll({ inflight, lastFetchAt, now, throttleMs = 1000 }) {
      return !!inflight || now - (Number(lastFetchAt) || 0) < throttleMs
    }
    // Task total duration anchor: createdAt. Progress updates, repeated
    // dispatches, restart resumes and newer events never move it, so the
    // displayed time is wall-clock since creation and only ever increases.
    const taskClockState = new Map()
    function taskStartAt(t) {
      if (!t) return 0
      return Number(t.createdAt) || 0
    }
    const TASK_LONG_RUN_MS = 30 * 60 * 1000
    const TASK_LONG_WAIT_MS = 10 * 60 * 1000
    function taskProgressAt(t) {
      if (!t) return 0
      let at = Math.max(Number(t.lastProgressAt) || 0, Number(t.stepUpdatedAt) || 0)
      for (const p of (Array.isArray(t.progress) ? t.progress : [])) { const v = Number(p && p.at) || 0; if (v > at) at = v }
      for (const e of (Array.isArray(t.events) ? t.events : [])) { const v = Number(e && e.at) || 0; if (v > at) at = v }
      return at
    }
    function fmtSinceShort(ms) {
      const min = Math.floor(Math.max(0, Number(ms) || 0) / 60000)
      if (min < 1) return '刚刚'
      if (min < 60) return min + ' 分钟前'
      const h = Math.floor(min / 60)
      if (h < 24) return h + ' 小时前'
      return Math.floor(h / 24) + ' 天前'
    }
    function fmtWaitSpan(ms) {
      const min = Math.floor(Math.max(0, Number(ms) || 0) / 60000)
      if (min < 1) return '不到 1 分钟'
      if (min < 60) return min + ' 分钟'
      const h = Math.floor(min / 60)
      const rest = min % 60
      return h + ' 小时' + (rest ? ' ' + rest + ' 分钟' : '')
    }
    function taskProgressAgeOf(t, now) {
      const at = taskProgressAt(t)
      if (!at) return ''
      return '最近更新于 ' + fmtSinceShort((Number(now) || Date.now()) - at)
    }
    function isTaskLongRunning(t, now) {
      if (!t || t.owner === 'human' || t.state !== 'doing' || t.flag !== 'run') return false
      const start = taskStartAt(t)
      if (!start) return false
      return (Number(now) || Date.now()) - start >= TASK_LONG_RUN_MS
    }
    function taskStepPointerOf(t) {
      const p = taskStepsOf(t)
      return p.kind === 'steps' && p.total ? '阶段 ' + p.current + '/' + p.total : ''
    }
    function taskRailStepsOf(t) {
      const p = taskStepsOf(t)
      const live = !!(t && t.state === 'doing' && t.flag === 'run' && t.flagText === '运行中')
      const steps = p.steps.map((s) => {
        const loading = s.state === 'doing' && live
        const label = s.state === 'done' ? '已完成' : s.state === 'doing' ? (live ? '进行中' : '停在这一步') : '未开始'
        return { text: s.text, state: s.state, loading, label }
      })
      return { steps, total: p.total, current: p.current, kind: p.kind, done: p.done, live }
    }
    function taskHandoffAt(t) {
      if (!t) return 0
      const r = t.review || {}
      return Number(t.finishedAt) || Number(r.notifiedAt) || Number(r.startedAt) || Number(t.updatedAt) || Number(t.createdAt) || 0
    }
    function taskHandoffKind(t) {
      if (!t || t.owner === 'human') return ''
      if (t.state === 'doing' && t.flag === 'done') return 'verify'
      const rs = String((t.review && t.review.state) || '')
      if (t.state === 'doing' && t.flag === 'run' && (t.flagText === '秘书复核中' || ['checking', 'pending', 'notified', 'running', 'fixing', 'batched', 'delivered'].includes(rs))) return 'review'
      return ''
    }
    function taskHandoffNoteOf(t, now) {
      const kind = taskHandoffKind(t)
      if (!kind) return ''
      const since = taskHandoffAt(t)
      if (!since) return ''
      const span = fmtWaitSpan((Number(now) || Date.now()) - since)
      return kind === 'verify' ? '已等验收 ' + span : '已交回，待复核 ' + span
    }
    function taskWaitLongOf(t, now) {
      if (!taskHandoffKind(t)) return false
      return (Number(now) || Date.now()) - taskHandoffAt(t) >= TASK_LONG_WAIT_MS
    }
    function syncTaskClocks(tasks, now) {
      if (!Array.isArray(tasks)) return
      const alive = new Set()
      for (const t of tasks) {
        if (!t || !t.id) continue
        const id = String(t.id); alive.add(id)
        taskElapsedOf(t, now)
      }
      for (const id of taskClockState.keys()) if (!alive.has(id)) taskClockState.delete(id)
    }
    function taskElapsedOf(t, now) {
      if (!t) return 0
      const at = Number(now) || Date.now()
      const id = t.id ? String(t.id) : ''
      let entry = id ? taskClockState.get(id) : null
      if (!entry) {
        entry = { base: taskStartAt(t), shown: 0 }
        if (id) taskClockState.set(id, entry)
      }
      if (!entry.base) entry.base = taskStartAt(t)
      if (entry.base) entry.shown = Math.max(Number(entry.shown) || 0, Math.max(0, at - entry.base))
      return entry.shown
    }
    function taskRunStartOf(t, now) {
      taskElapsedOf(t, now)
      const entry = t && t.id ? taskClockState.get(String(t.id)) : null
      return entry ? entry.base : taskStartAt(t)
    }
    function taskRunProgressOf(t) { return taskActionLine(t) || t.sub || (t.detail || '').split('。')[0] || '' }
    function taskDotClass(t) { if (!t) return 'dspa-dot'; return t.state === 'doing' && t.flag === 'run' ? 'dspa-dot' : t.flag === 'wait' ? 'dspa-dot wait' : t.flag === 'done' ? 'dspa-dot done' : 'dspa-dot muted' }

    const PRESENTATION_TIER_LABEL = { silent: '静默', queryable: '可查', exception: '例外' }
    const TIER_FILTERS = [['all', '全部级别'], ['silent', '静默'], ['queryable', '可查'], ['exception', '例外']]
    const presentationTierOf = (x) => ['silent', 'queryable', 'exception'].includes(String(x && x.presentationTier)) ? String(x.presentationTier) : 'silent'
    const STATUS_LABEL = { delivered: '已告知', suppressed: '压掉了', deferred: '延后中', merged: '已合并' }
    const FILTERS = [['all', '全部'], ['delivered', '已告知'], ['suppressed', '已压掉'], ['deferred', '延后中'], ['merged', '已合并']]

    function PanelIcon({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M5 19V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v12' }),
        h('path', { d: 'M3 19h18M9 19v-5h6v5M9.5 9.5h5' }))
    }

    function WorkbenchIcon({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 4, y: 4, width: 7, height: 7, rx: 1.5 }),
        h('rect', { x: 13, y: 4, width: 7, height: 7, rx: 1.5 }),
        h('rect', { x: 4, y: 13, width: 7, height: 7, rx: 1.5 }),
        h('path', { d: 'M14 16.5h5M16.5 14v5' }))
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
    const layoutRef = { current: null }
    const CONSULT_LABEL = { psychology: '心理咨询' }
    const consultLabelOf = (id) => CONSULT_LABEL[id] || String(id || '专业咨询')
    const fmtClock = (ts) => { const d = new Date(Number(ts) || Date.now()); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') }
    const OPEN_TASK_KEY = 'dspa-open-task'
    function requestOpenTask(taskId) {
      if (!taskId) return
      try { localStorage.setItem(OPEN_TASK_KEY, String(taskId)) } catch (error) { /* storage optional */ }
      try { window.dispatchEvent(new CustomEvent('dspa-open-task', { detail: { id: String(taskId) } })) } catch (error) { /* event optional */ }
    }
    function doneTimeOf(task) {
      if (!task || task.state !== 'done') return 0
      const events = Array.isArray(task.events) ? task.events : []
      const maxAt = (type) => events.filter(e => e && e.type === type && Number(e.at)).map(e => Number(e.at)).sort((a, b) => b - a)[0] || 0
      return Number(task.acceptedAt) || maxAt('verified') || Number(task.answeredAt) || maxAt('answered') || Number(task.doneAt) || Number(task.finishedAt) || Number(task.updatedAt) || Number(task.createdAt) || 0
    }
    const donePlainText = (value) => String(value ?? '').replace(/\[([^\]]+)\]\(<[^>]+>\)/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
    const doneSentences = (text) => String(text).split(/(?<=[。！？])/).map(x => x.trim()).filter(Boolean)
    const doneClauses = (text) => String(text).replace(/[。！？]$/, '').split(/[；;]/).map(x => x.trim()).filter(Boolean)
    const DONE_TECH_NOISE = /node --check|node --test|node:test|test\/|evidence\/|\/data\/|\.mjs|\.cjs|\.json|\.log|\.png|console|8080|8081|单测|全量测试|语法检查|热加载|需要我定的|判官|合并检查|截图|重载|生效|额度|429|链路|注入|断言|脚本|日志|测试名|bundle|PID|state|字段/i
    const doneCleanSentence = (sentence) => doneClauses(sentence).map(clause => String(clause).split(/[,，]/).map(x => x.trim()).filter(x => x && !DONE_TECH_NOISE.test(x)).join('，')).filter(Boolean).join('；').replace(/[；;，,、\s]+$/, '')
    const doneDisplayTitleOf = (task) => (doneCleanSentence(doneSentences(donePlainText(task.review?.conclusion || ''))[0] || '') || donePlainText(task.title) || '未命名任务').slice(0, 120)
    const doneFixedLineOf = (text, label) => {
      const line = String(text || '').split(/\r?\n/).map(x => donePlainText(x)).find(x => x.startsWith(label))
      return line ? doneCleanSentence((line.slice(label.length).replace(/^[:：]\s*/, '').split(/(?<=[。！？])/)[0] || '')).slice(0, 120) : ''
    }
    const doneDecisionLabelOf = (task) => {
      const answer = donePlainText(task.answer || task.decision || task.answerValue || task.sub || '').replace(/^(?:你回了|已选|答复)[:：]?\s*/, '')
      const picked = (Array.isArray(task.options) ? task.options : []).find(x => x && String(x.value || '') === String(task.answerValue || ''))
      const value = doneCleanSentence(donePlainText(picked?.label || answer).split(/(?<=[。！？])/)[0] || '')
      return value.replace(/[。；;，,、\s]+$/, '').slice(0, 40)
    }
    const doneInferredConclusionOf = (task, state) => {
      const report = String(task.report || '')
      const fixed = doneFixedLineOf(report, '结论') || doneFixedLineOf(report, '一句话结论')
      if (fixed.length >= 6) return (fixed + '。').slice(0, 200)
      const summary = doneSentences(donePlainText(task.review?.summary || task.review?.verdict?.summary || '')).map(doneCleanSentence).filter(x => x.length >= 6)[0]
      if (summary) return (summary + '。').slice(0, 200)
      const decision = doneDecisionLabelOf(task)
      const parent = state && Array.isArray(state.tasks) ? state.tasks.find(x => x && x.id === task.parentTaskId) : null
      const parentConclusion = doneSentences(donePlainText(parent?.review?.conclusion || '')).map(doneCleanSentence).filter(x => x.length >= 6)[0] || ''
      if (task.owner === 'human' || decision) {
        const subject = (parentConclusion || doneCleanSentence(donePlainText(parent?.title || task.title || '').replace(/^(?:副本合并撞同一段，等你定|等你定)[:：]\s*/, '').split(/[：:？?]/)[0])).replace(/[。！？；;，,、\s]+$/, '').slice(0, 90)
        return ((decision ? '你定了「' + decision + '」' : '你已处理这张决策卡') + (subject ? '，' + subject : '') + '，按这个口径收口。').slice(0, 200)
      }
      const opening = doneCleanSentence(donePlainText(report.split(/\n\s*\n/)[0] || '').split(/(?<=[。！？])/)[0] || '').split(/[:：]/)[0]
      if (opening.length >= 6 && !DONE_TECH_NOISE.test(opening) && !/^(?:交付说明|证据|产出|报告)/.test(opening)) return (opening + '。').slice(0, 200)
      const title = doneCleanSentence(donePlainText(task.title || '')) || donePlainText(task.title || '')
      return title ? (title.replace(/[。；;，,、\s]+$/, '') + '已按任务要求完成。').slice(0, 200) : '这件事已经收口。'
    }
    const donePlainConclusionOf = (task, state = null) => { const parts = doneSentences(donePlainText(task.review?.conclusion || task.acceptNote || task.acceptComment || task.review?.summary || task.review?.verdict?.summary || '')).map(doneCleanSentence).filter(Boolean).slice(0, 2); return parts.length ? (parts.join('；') + '。').slice(0, 200) : doneInferredConclusionOf(task, state) }
    const doneFlowSentenceOf = (text, label) => {
      const exact = doneFixedLineOf(text, label)
      const inline = doneSentences(donePlainText(text)).filter(x => x.includes(label)).map(x => doneCleanSentence(x.slice(x.indexOf(label) + label.length).replace(/^[:：为是]\s*/, ''))).filter(x => x && !/原要求核对|本次要求内改动|顺手发现并修的问题/.test(x))
      return (exact || inline[0] || '').replace(/[。；;，,、\s]+$/, '').slice(0, 120)
    }
    const doneSubjectOf = (task) => {
      const conclusion = donePlainText(task.review?.conclusion || task.acceptNote || '')
      const first = doneSentences(conclusion).map(doneCleanSentence).filter(x => x.length >= 6)[0]
        || doneSentences(donePlainText(String(task.report || '').split(/\n\s*\n/)[0] || '')).map(doneCleanSentence).filter(x => x.length >= 6)[0]
      return (first || donePlainText(task.title) || '这件事').replace(/[。；;，,、\s]+$/, '').slice(0, 120)
    }
    const doneReportOf = (task, state, row) => {
      const parent = task.owner === 'human' && state && Array.isArray(state.tasks) ? state.tasks.find(x => x && x.id === task.parentTaskId) : null
      const material = parent || task
      const reportText = [material.report, material.review?.conclusion].filter(Boolean).join('\n')
      const artifacts = Array.isArray(row.artifacts) ? row.artifacts : []
      const place = artifacts.map(x => x.label).join('、')
      const verify = doneFlowSentenceOf(reportText, '验证方式') || doneFlowSentenceOf(reportText, '怎么验证')
      const effective = doneFlowSentenceOf(reportText, '生效方式')
      const category = row.sourceMark || ''
      const sections = [
        { label: '做了什么', text: doneSubjectOf(material) + '。' },
        { label: '结果/产出在哪', text: place ? '成果说明和证据已整理好，点下面的「' + place + '」就能查看。' : '结果已收口，这条任务没有额外的交付文件。' },
        { label: '怎么验证', text: verify ? verify + '。' : (task.owner === 'human' ? '你给出的答复已记入这条任务，按你的决定收口。' : '已按任务要求逐条核对完成。') },
        { label: '生效方式', text: effective ? effective + '。' : (task.owner === 'human' ? '这条由你直接处理，不需要启用插件或重启生产。' : '不需要额外启用插件或重启生产。') }
      ]
      return { title: '最终完成了什么', category, sections, conclusion: row.conclusion || '', artifacts }
    }
    const DONE_ARTIFACT_ROOTS = ['/data/ida/ai/secretary-workspace/evidence/']
    const doneArtifactPathOf = (path) => { const raw = String(path || '').trim().replace(/^<|>$/g, ''); const abs = raw.startsWith('/') ? raw : (raw.startsWith('evidence/') ? '/data/ida/ai/secretary-workspace/' + raw : ''); return abs && DONE_ARTIFACT_ROOTS.some(root => abs.startsWith(root)) ? abs.replace(/\/+$/, '') : '' }
    const doneArtifactsOf = (task) => {
      const text = String(task.report || '') + '\n' + String(task.review?.files || '')
      const out = []; const dirs = []
      const allowed = (p) => p && !/(?:^|\/)(?:test|node_modules)\//.test(p) && (!/\.[A-Za-z0-9]+$/.test(p) || /\.(md|txt|html|json|yml|yaml)$/i.test(p))
      const push = (label, path) => { const p = doneArtifactPathOf(path); if (allowed(p) && out.length < 2 && !out.some(x => x.path === p)) out.push({ label, path: p }) }
      for (const m of text.matchAll(/\[([^\]]{1,60})\]\(<\s*([^)>]+?)\s*>\)/g)) push(/\.(md|txt|html|json|yml|yaml)$/i.test(m[2]) ? '看交付说明' : '看报告', m[2])
      for (const m of text.matchAll(/(?:\/data\/ida\/ai\/secretary-workspace\/)?evidence\/[A-Za-z0-9._-]+\/?/g)) { const p = doneArtifactPathOf(m[0]); if (p) dirs.push(p) }
      for (const dir of dirs) { if (out.length >= 2) break; if (out.some(x => x.path.startsWith(dir))) continue; push('看证据目录', dir) }
      return out
    }
    const doneNoChangeOf = (task) => String(task.effectiveMethod || task.review?.effectiveMethod || task.review?.verdict?.effectiveMethod || '').trim() === 'no-change' || /(?:只读查因|只读调研|实验类|文档类|纯只读|无(?:插件)?(?:运行期)?代码改动|无需(?:加载新代码|重启|重载))/.test([task.effectiveEvidence, task.effectiveNote, task.review?.conclusion].filter(Boolean).join(' '))
    const doneTaskAdmissibleOf = (state, task) => {
      if (!task || task.state !== 'done') return false
      if (task.owner === 'human') return task.status === 'done'
      if (!(Number(task.acceptedAt) > 0)) return false
      const tasks = state && Array.isArray(state.tasks) ? state.tasks : []
      const cardId = String(task.review?.decisionCardId || '')
      if (tasks.some(x => x && x.owner === 'human' && x.status === 'open' && (x.parentTaskId === task.id || (cardId && x.id === cardId)))) return false
      return Number(task.effectiveAt) > 0 || doneNoChangeOf(task)
    }
    function doneRowOf(task, doneAt, state = null) {
      const events = Array.isArray(task.events) ? task.events : []
      const verified = !!(task.acceptedAt || events.some(e => e && e.type === 'verified'))
      const effective = task.owner === 'human' ? false : (Number(task.effectiveAt) > 0 || (verified && !(Number(task.acceptedAt) > 0)))
      const verifiedEv = events.filter(e => e && e.type === 'verified').slice(-1)[0]
      const acceptedBy = task.owner === 'human' ? '' : (task.acceptedBy === 'secretary' || task.acceptedBy === 'user' ? task.acceptedBy : (verifiedEv && verifiedEv.by === 'secretary' ? 'secretary' : (verified ? 'user' : '')))
      const rawComment = acceptedBy === 'secretary' ? (task.acceptNote || task.acceptComment || task.review?.verdict?.summary || task.review?.summary || verifiedEv?.why || '') : ''
      const comment = String(rawComment).replace(/\s+/g, ' ').trim().slice(0, 300)
      const conclusion = donePlainConclusionOf(task, state)
      const artifacts = doneArtifactsOf(task)
      const row = { id: task.id, title: doneDisplayTitleOf(task), doneAt: doneAt || doneTimeOf(task), owner: task.owner || 'ai', flagText: task.flagText || '', accepted: task.owner === 'human' ? task.status === 'done' : verified, effective, acceptedBy, comment, conclusion, artifacts }
      row.sourceMark = task.owner === 'human' ? '你已处理' : (acceptedBy === 'secretary' ? '秘书验收通过' : acceptedBy === 'user' ? '你验收通过' : '已验收')
      row.markTone = task.owner === 'human' ? 'is-human' : (acceptedBy === 'secretary' ? 'is-secretary' : 'is-you')
      row.report = doneReportOf(task, state, row)
      return row
    }
    function doneStatusOf(row) {
      if (!row) return ''
      if (row.owner === 'human') return row.sourceMark || row.flagText || '你已处理'
      if (!row.accepted) return row.flagText || '已完成'
      if (row.acceptedBy === 'secretary') return row.effective ? '秘书验收通过 · 已生效' : '秘书验收通过 · 待生效'
      if (row.acceptedBy === 'user') return row.effective ? '你验收通过 · 已生效' : '你验收通过 · 待生效'
      return row.effective ? '已生效' : '已验收 · 待生效'
    }
    function fmtDoneAt(ts) { const d = new Date(Number(ts) || 0); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) }
    function fmtDoneDay(ts) { const d = new Date(Number(ts) || 0); return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) }
    function fmtGateTime(g, now = new Date()) {
      const d = new Date(Number(g && g.at) || 0)
      if (!Number.isFinite(d.getTime())) return String((g && g.time) || '')
      const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
      return (sameDay ? '今天 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) : fmtDoneDay(d.getTime()))
    }
    function groupDoneDays(rows) {
      const groups = new Map()
      const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
      for (const row of (Array.isArray(rows) ? rows : [])) {
        const d = new Date(Number(row && row.doneAt) || 0)
        const key = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
        let g = groups.get(key)
        if (!g) { g = { date: key, label: (d.getMonth() + 1) + '月' + d.getDate() + '日', weekday: weekdays[d.getDay()], rows: [] }; groups.set(key, g) }
        g.rows.push(row)
      }
      return [...groups.entries()].sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0)).map(([, g]) => ({ ...g, count: g.rows.length }))
    }
    function normalizeDoneGroups(raw) {
      const today = Array.isArray(raw && raw.today) ? raw.today : []
      const earlier = Array.isArray(raw && raw.earlier) ? raw.earlier : []
      const serverDays = Array.isArray(raw && raw.days) && raw.days.length ? raw.days.filter(g => g && Array.isArray(g.rows) && g.rows.length).map(g => ({ date: String(g.date || ''), label: String(g.label || g.date || ''), weekday: String(g.weekday || ''), rows: g.rows, count: g.rows.length })) : null
      const days = serverDays && serverDays.length ? serverDays : groupDoneDays(earlier)
      const pastCount = earlier.length || days.reduce((n, g) => n + g.count, 0)
      return { today, earlier, days, total: today.length + pastCount }
    }
    function localDoneGroups(state, now) {
      const d = new Date(now || Date.now())
      const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
      const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
      const rows = ((state && state.tasks) || []).filter(t => t && doneTaskAdmissibleOf(state, t)).map(t => ({ task: t, doneAt: doneTimeOf(t) })).filter(x => x.doneAt > 0).sort((a, b) => b.doneAt - a.doneAt).map(x => doneRowOf(x.task, x.doneAt, state))
      return normalizeDoneGroups({ today: rows.filter(x => x.doneAt >= start && x.doneAt < end), earlier: rows.filter(x => x.doneAt < start) })
    }
    function RecentDoneSection({ state, onOpen }) {
      const [open, setOpen] = useState(true)
      const [loading, setLoading] = useState(false)
      const [error, setError] = useState('')
      const [data, setData] = useState(null)
      const [openIds, setOpenIds] = useState(() => new Set())
      const [artifactView, setArtifactView] = useState(null)
      const [reportRow, setReportRow] = useState(null)
      const aliveRef = useRef(true)
      useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false } }, [])
      const openArtifact = async (row, artifact) => {
        setArtifactView({ rowId: row.id, loading: true, title: artifact.label, text: '', items: [], error: '' })
        try {
          const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'doneArtifact', id: row.id, path: artifact.path, label: artifact.label }) })
          const body = await res.json()
          if (!body || body.ok === false) throw new Error((body && body.error) || '打不开')
          if (aliveRef.current) setArtifactView({ rowId: row.id, loading: false, title: body.title || artifact.label, text: body.text || '', items: Array.isArray(body.items) ? body.items : [], error: '' })
        } catch (err) { if (aliveRef.current) setArtifactView({ rowId: row.id, loading: false, title: artifact.label, text: '', items: [], error: String((err && err.message) || err) }) }
      }
      const artifactPanel = (row) => {
        const view = artifactView && artifactView.rowId === row.id ? artifactView : null
        if (!view) return null
        return h('div', { className: 'dspa-done-artifact-view', role: 'region', 'aria-label': '产物位置' },
          h('button', { type: 'button', 'aria-label': '关闭原始交付说明', onClick: (e) => { e.stopPropagation(); setArtifactView(null) } }, '关闭'),
          ' ',
          view.loading ? '正在打开…' : null,
          view.error ? '没打开：' + view.error : null,
          view.text || null,
          (view.items || []).map(x => h('button', { key: x.path, type: 'button', onClick: () => { if (x.isFile) void openArtifact(row, { label: x.name, path: x.path }); else void openArtifact(row, { label: '看证据目录', path: x.path }) } }, x.name)))
      }
      const load = async () => {
        setLoading(true); setError('')
        try {
          const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'doneTasks' }) })
          const body = await res.json()
          if (!body || body.ok === false || !Array.isArray(body.today)) throw new Error((body && body.error) || '读不到最近完成的任务')
          if (!aliveRef.current) return
          setData(normalizeDoneGroups(body))
        } catch (err) {
          if (!aliveRef.current) return
          if (state && Array.isArray(state.tasks)) setData(localDoneGroups(state))
          else setError(String((err && err.message) || err))
        } finally { if (aliveRef.current) setLoading(false) }
      }
      useEffect(() => { if (open) void load() }, [])
      const toggle = () => {
        const next = !open
        setOpen(next)
        if (next) { setData(null); load() }
      }
      const toggleComment = (id) => {
        setOpenIds(prev => {
          const next = new Set(prev)
          if (next.has(id)) next.delete(id); else next.add(id)
          return next
        })
      }
      const base = { margin: 0, minWidth: 0 }
      const rows = (list, kind) => list.map((row) => {
        const isSec = row.accepted && row.acceptedBy === 'secretary'
        const isYou = row.accepted && row.acceptedBy === 'user'
        const palette = doneMarkToneOf(row)
        const expanded = openIds.has(row.id)
        const mark = doneSourceMarkOf(row)
        const acceptor = mark ? h('span', { className: 'dspa-acceptor ' + palette }, h('span', { className: 'dspa-acceptor-mark', 'aria-hidden': 'true' }, isSec ? '秘' : '你'), mark) : null
        const metaLine = h('span', { className: 'dspa-done-meta' },
          acceptor,
          acceptor ? h('span', { className: 'dspa-dot-sep', 'aria-hidden': 'true' }, '·') : null,
          h('time', null, fmtClock(row.doneAt)))
        const artifacts = Array.isArray(row.artifacts) ? row.artifacts : []
        return h('div', { key: row.id, className: 'dspa-done-item' },
          h('button', { type: 'button', className: 'dspa-done-row', title: row.title, 'aria-expanded': expanded ? 'true' : 'false', 'aria-controls': 'dspa-done-conclusion-' + row.id, onClick: () => toggleComment(row.id) },
            h('h4', null, row.title), metaLine),
          expanded ? h('div', { id: 'dspa-done-conclusion-' + row.id, role: 'region', 'aria-label': '给人看的结论', className: 'dspa-sec-note' },
            row.conclusion || '这件事已经收口。',
            doneReportButton(row, setReportRow),
            doneSourceLinks(row, openArtifact),
            artifactPanel(row)) : null)
      })
      const days = data && Array.isArray(data.days) ? data.days : []
      const total = data ? (Number.isFinite(data.total) ? data.total : (data.today.length + data.earlier.length)) : 0
      return h('div', { style: base, 'data-dspa-recent-done': '1' },
        reportRow ? h(DoneReportModal, { row: reportRow, onClose: () => setReportRow(null), onOpenArtifact: (r, a) => { setArtifactView({ rowId: r.id, loading: true, title: a.label, text: '', items: [], error: '' }); void openArtifact(r, a) } }) : null,
        h('div', { className: 'dspa-rsec-head dspa-done-head' },
          h('button', { type: 'button', className: 'dspa-wb-text-btn dspa-rsec-head-left', 'aria-expanded': open ? 'true' : 'false', 'aria-label': '最近完成的任务', onClick: toggle },
            h('span', { className: 'dspa-eb-dot is-gray', 'aria-hidden': 'true' }),
            h('h3', null, '最近完成的任务')),
          h('span', { className: 'dspa-rsec-count' }, data ? ('今天 ' + data.today.length + ' 项 · 共 ' + total + ' 项') : (loading ? '读取中…' : (open ? '收起' : '展开')))),
        open ? h('div', { style: { minWidth: 0 } },
          loading && !data ? h('p', { className: 'dspa-reasy-empty' }, '正在读取…') : null,
          error ? h('p', { className: 'dspa-reasy-empty', style: { color: 'var(--p-accent)' } }, '没读到最近完成的任务：' + error) : null,
          data ? h(React.Fragment, null,
            data.today.length ? h('div', { className: 'dspa-done-card', 'aria-label': '今天完成的任务' }, rows(data.today, 'today')) : h('p', { className: 'dspa-reasy-empty' }, '今天还没有完成的任务。'),
            days.length ? h('div', { 'aria-label': '过去完成的任务' },
              days.map(g => h('details', { key: g.date, className: 'dspa-day-group' },
                h('summary', { className: 'dspa-day-toggle' },
                  h('span', null, g.label, h('span', { className: 'dspa-day-weekday' }, g.weekday)),
                  h('span', { className: 'dspa-day-meta' }, h('span', { className: 'dspa-day-count' }, g.count + ' 项'), h('span', { className: 'dspa-day-chev', 'aria-hidden': 'true' }, '▸'))),
                h('div', { className: 'dspa-day-body' }, h('div', { className: 'dspa-done-card' }, rows(g.rows, 'earlier')))))) : null) : null) : null)
    }

    function openNativeSession(sessionId) {
      if (!sessionId) return false
      try {
        const ctx = ctxRef.current
        const ws = ctx && typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : null
        if (ws && typeof ws.openSession === 'function') { ws.openSession(sessionId); return true }
      } catch (error) { /* ignore */ }
      return false
    }

    const STATUS_TAB_ID = 'dsh-personal-agent-status'
    const STATUS_KIND = 'personal-agent-status'
    function SecretaryStatusTab(props) {
      const [st, setSt] = useState(null)
      const [err, setErr] = useState('')
      const [busy, setBusy] = useState('')
      const [lastUpdatedAt, setLastUpdatedAt] = useState(0)
      const [pollClock, setPollClock] = useState(0)
      const pollRef = useRef({ inflight: false, lastFetchAt: 0, hadFailure: false, timer: null })
      const load = async (force = false) => {
        const poll = pollRef.current
        if (poll.inflight) return
        const now = Date.now()
        if (!force && shouldThrottlePoll({ inflight: poll.inflight, lastFetchAt: poll.lastFetchAt, now })) return
        poll.inflight = true
        poll.lastFetchAt = now
        try {
          const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'state' }) })
          const body = await res.json()
          if (body && body.state) {
            const recovered = poll.hadFailure
            setSt(body.state); setLastUpdatedAt(Date.now()); setErr(''); poll.hadFailure = false
            if (recovered) setTimeout(() => void load(true), 1000)
          }
          else { setErr('读不到任务状态'); poll.hadFailure = true }
        } catch (error) { poll.hadFailure = true; setErr(String((error && error.message) || error)) }
        finally { poll.inflight = false }
      }
      useEffect(() => {
        const poll = pollRef.current
        const stop = () => { if (poll.timer) { clearInterval(poll.timer); poll.timer = null } }
        const start = () => { if (!poll.timer) poll.timer = setInterval(() => { void load() }, 4000) }
        const onVisibility = () => {
          if (document.visibilityState !== 'visible') { stop(); return }
          const now = Date.now()
          if (shouldResumePoll({ visible: true, hadFailure: poll.hadFailure, inflight: poll.inflight, lastFetchAt: poll.lastFetchAt, now })) void load(true)
          start()
        }
        void load()
        if (document.visibilityState === 'visible') start()
        document.addEventListener('visibilitychange', onVisibility)
        return () => { stop(); document.removeEventListener('visibilitychange', onVisibility) }
      }, [])
      useEffect(() => { if (!lastUpdatedAt) return; const timer = setInterval(() => setPollClock((n) => n + 1), 1000); return () => clearInterval(timer) }, [lastUpdatedAt > 0])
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
      const optBtn = (t, o, rec) => h('button', { key: o.value, type: 'button', disabled: !!busy, style: o.value === (rec || t.recommend) ? btnP : btn, onClick: () => act('humanAnswer', { id: t.id, value: o.value }) }, o.label)
      const humanCard = (t) => renderSuggestionCard(t, {
        variant: 'status',
        disabled: !!busy,
        onPick: (o) => act('humanAnswer', { id: t.id, value: o.value }),
        onDismiss: (task) => act('humanTaskDismiss', { id: task.id }),
        legacy: (task) => {
          const isSuggestion = task.kind === 'suggestion'
          const opts = isSuggestion ? suggestionVisibleOptions(task) : ((task.options && task.options.length) ? task.options : [{ value: 'ok', label: '知道了' }])
          const rec = isSuggestion ? pickRecommendOf(task.recommend, opts) : task.recommend
          return h('div', { key: task.id, style: card },
            h('div', { style: { fontWeight: 600 } }, task.title),
            task.detail ? h('div', { style: sub }, task.detail) : null,
            task.reason && task.reason !== task.detail ? h('div', { style: sub }, '理由：' + task.reason) : null,
            h('div', null, opts.map(o => optBtn(task, o, rec)), task.kind === 'suggestion' ? h('button', { key: 'dismiss', type: 'button', disabled: !!busy, style: btn, title: '收起这张卡，不发消息，也不记为拒绝', onClick: () => act('humanTaskDismiss', { id: task.id }) }, '收起') : null))
        }
      })
      const approvalCard = (a) => h('div', { key: a.id, style: card },
        h('div', { style: { fontWeight: 600 } }, a.title),
        h('div', { style: sub }, '会改变外部或他人可见状态，需要你点头'),
        h('div', null, h('button', { type: 'button', disabled: !!busy, style: btn, onClick: () => act('reject', { id: a.id }) }, '驳回')))
      const runCard = (t) => {
        const now = Date.now()
        const pointer = taskStepPointerOf(t)
        const age = taskProgressAgeOf(t, now)
        const longRun = isTaskLongRunning(t, now)
        const meta = [pointer, age].filter(Boolean).join(' · ') + (longRun ? ' · 已较久' : '')
        return h('div', { key: t.id, style: card }, h('div', { style: { fontWeight: 600 } }, t.title), h('div', { style: sub }, t.currentActivity || t.sub || ''), meta ? h('div', { style: { ...sub, fontSize: '11.5px', color: longRun ? '#92400E' : undefined }, 'data-step-pointer': pointer ? '1' : undefined, 'data-progress-age': age ? '1' : undefined, 'data-long-run': longRun ? '1' : undefined, title: '阶段进度与最近更新时间' }, meta) : null)
      }
      const verifyGroups = verifyGroupsOf(aiVer)
      const awaitingEffect = tasks.filter(t => taskAcceptedOf(t) && !taskEffectiveOf(t))
      const verifyCard = (g) => h('div', { key: g.key, style: card },
        h('div', { style: { fontWeight: 600 } }, g.lead.title),
        g.items.length > 1 ? h('div', { style: { ...sub, fontSize: '11.5px' } }, '共 ' + g.items.length + ' 项，同一次验收') : null,
        taskHandoffNoteOf(g.lead, Date.now()) ? h('div', { style: { ...sub, fontSize: '11.5px', color: taskWaitLongOf(g.lead, Date.now()) ? '#92400E' : undefined }, 'data-verify-wait': '1' }, taskHandoffNoteOf(g.lead, Date.now())) : null,
        h('div', null, h('button', { type: 'button', disabled: !!busy, style: btnP, onClick: () => act('acceptTask', { id: g.lead.id }) }, g.items.length > 1 ? '一次验收通过 ' + g.items.length + ' 项' : '验收通过')))
      const effectCard = (t) => h('div', { key: 'eff-' + t.id, style: card },
        h('div', { style: { fontWeight: 600 } }, t.title),
        h('div', { style: sub }, '已验收 · 待生效：等人生搭子核对生产 8080 是否加载新代码'),
        t.effectiveMethod ? h('div', { style: sub }, '生效方式：' + t.effectiveMethod) : null)
      void pollClock
      const updatedAge = lastUpdatedAt ? Math.max(0, Date.now() - lastUpdatedAt) : 0
      const updatedText = lastUpdatedAt ? '上次更新 ' + fmtElapsed(updatedAge) : '还没更新'
      return h('div', { style: box, 'aria-label': '秘书任务状态' },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, h('strong', { style: { fontSize: '13px' } }, '任务状态'), h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, h('span', { 'data-status-updated': String(lastUpdatedAt), 'data-status-age': String(updatedAge), className: 'dspa-status-updated', style: { ...sub, fontSize: '11.5px', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }, title: lastUpdatedAt ? '上次成功拉取于 ' + fmtClockTime(lastUpdatedAt) : '还没成功拉取过状态' }, updatedText), h('button', { type: 'button', style: { ...btn, marginRight: 0 }, onClick: () => void load(true) }, '刷新'))),
        err ? h('p', { style: { color: '#a83a21' } }, err) : null,
        verifyGroups.length ? h('section', { key: 'sec-verify', style: sec }, verifyGroups.map(verifyCard)) : null,
        h('section', { style: sec }, h('h3', { style: title }, '等你处理（' + (humans.length + approvals.length) + '）'), (humans.length + approvals.length) === 0 ? h('p', { style: empty }, '现在没有要你决定的事。') : null, humans.map(humanCard), approvals.map(approvalCard)),
        h('section', { style: sec }, h('h3', { style: title }, 'AI 正在做（' + aiRun.length + '）'), aiRun.length === 0 ? h('p', { style: empty }, '现在没有在跑的事。') : null, aiRun.map(runCard)),
        (() => { const map = new Map(); for (const t of awaitingEffect) { const k = deliveryKeyOf(t); if (!map.has(k)) map.set(k, []); map.get(k).push(t) } return Array.from(map.entries()).map(([k, items]) => h('section', { key: 'eff-' + k, style: sec }, h('h3', { style: title }, '已验收 · 待生效（' + items.length + '）'), h('p', { style: empty }, '这些任务已验收，等人生搭子核对生产 8080 是否加载新代码；确认后才会标已生效。'), items.map(effectCard))) })(),
        h(RecentDoneSection, { state: st, onOpen: (id) => { requestOpenTask(id); try { const layout = layoutRef.current; if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(WORKBENCH_ID) } catch (error) { /* layout optional */ } } }))
    }
    function FloatingStatusRail({ useSessions, usePanelInfo }) {
      const conversationShown = usePanelInfo((info) => info.activePanelId === null)
      const currentId = useSessions((state) => {
        for (const id of Object.keys(state.byId)) if ((state.byId[id].retainedBy.mainView ?? 0) > 0) return id
        return ''
      })
      const [st, setSt] = useState(null)
      const [sid, setSid] = useState('')
      const [err, setErr] = useState('')
      const [busy, setBusy] = useState('')
      const [railOpen, setRailOpen] = useState({})
      const [railTaskOpen, setRailTaskOpen] = useState({})
      const [quickNote, setQuickNote] = useState('')
      const [quickHint, setQuickHint] = useState('')
      const [railHint, setRailHint] = useState('')
      const [railSheet, setRailSheet] = useState(false)
      const [noteBusy, setNoteBusy] = useState('')
      const railHintTimer = useRef(null)
      const [railNoteEdit, setRailNoteEdit] = useState(null) // { id, text }
      const railNoteEditRef = useRef(null)
      const [drag, setDrag] = useState(false)
      const [railW, setRailW] = useState(() => { try { const v = Number(localStorage.getItem('dspa-rail-w')); return v >= 300 && v <= 1200 ? v : 420 } catch (error) { return 420 } })
      const railWRef = useRef(railW); railWRef.current = railW
      const railRef = useRef(null)
      const [railProjectOpen, setRailProjectOpen] = useState({})
      const briefCacheRef = useRef({})
      const [rightbarW, setRightbarW] = useState(0)
      const [narrow, setNarrow] = useState(typeof window !== 'undefined' && window.innerWidth <= 980)
      const baseVisible = conversationShown && !!sid && currentId === sid && !!st
      const visible = baseVisible && rightbarW <= 0
      const [clockTick, setClockTick] = useState(0)
      const [lastUpdatedAt, setLastUpdatedAt] = useState(0)
      const pollRef = useRef({ inflight: false, lastFetchAt: 0, hadFailure: false, timer: null })
      const hasAiRun = !!(st && Array.isArray(st.tasks) && st.tasks.some(t => t && t.owner !== 'human' && t.state === 'doing' && t.flag === 'run'))
      const railClockShown = visible && (!narrow || railSheet) && (hasAiRun || lastUpdatedAt > 0)
      useEffect(() => {
        if (!railClockShown) return
        const timer = setInterval(() => setClockTick((n) => n + 1), 1000)
        return () => clearInterval(timer)
      }, [railClockShown])
      useEffect(() => {
        const root = document.querySelector('[data-shell-overlay]')?.parentElement || document.body
        let col = root.querySelector('[class*="rightbarCol"]')
        const measure = () => {
          if (!col) col = document.querySelector('[class*="rightbarCol"]')
          const w = col ? Math.round(col.getBoundingClientRect().width) : 0
          setRightbarW(w)
          setNarrow(window.innerWidth <= 980)
        }
        measure()
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
        if (ro) { ro.observe(document.body); if (col) ro.observe(col) }
        const timer = setInterval(measure, 500)
        window.addEventListener('resize', measure)
        return () => { if (ro) ro.disconnect(); clearInterval(timer); window.removeEventListener('resize', measure) }
      }, [])
      useEffect(() => {
        const root = document.querySelector('[data-shell-overlay]')?.parentElement || document.body
        const center = root.querySelector('[class*="centerCol"]')
        if (!center) return
        center.style.transition = 'margin-right .16s cubic-bezier(.4,0,.2,1)'
        if (!visible || narrow) { center.style.marginRight = ''; return }
        center.style.marginRight = (railW + 28) + 'px'
        return () => { center.style.marginRight = '' }
      }, [visible, railW, rightbarW, narrow])
      const load = async (force = false) => {
        const poll = pollRef.current
        if (poll.inflight) return
        const now = Date.now()
        if (!force && shouldThrottlePoll({ inflight: poll.inflight, lastFetchAt: poll.lastFetchAt, now })) return
        poll.inflight = true
        poll.lastFetchAt = now
        try {
          const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'state' }) })
          const body = await res.json()
          if (body && body.state) {
            const recovered = poll.hadFailure
            setSt(body.state); setSid(body.secretarySessionId || body.state.secretarySessionId || ''); setLastUpdatedAt(Date.now()); setErr(''); poll.hadFailure = false
            if (recovered) setTimeout(() => void load(true), 1000)
          }
          else { poll.hadFailure = true; setErr('读不到任务状态') }
        } catch (error) { poll.hadFailure = true; /* transient poll errors are ignored */ }
        finally { poll.inflight = false }
      }
      useEffect(() => {
        const poll = pollRef.current
        const stop = () => { if (poll.timer) { clearInterval(poll.timer); poll.timer = null } }
        const start = () => { if (!poll.timer) poll.timer = setInterval(() => { void load() }, 4000) }
        const onVisibility = () => {
          if (document.visibilityState !== 'visible') { stop(); return }
          if (shouldResumePoll({ visible: true, hadFailure: poll.hadFailure, inflight: poll.inflight, lastFetchAt: poll.lastFetchAt, now: Date.now() })) void load(true)
          start()
        }
        void load()
        if (document.visibilityState === 'visible') start()
        document.addEventListener('visibilitychange', onVisibility)
        return () => { stop(); document.removeEventListener('visibilitychange', onVisibility) }
      }, [])
      useEffect(() => { if (railNoteEdit && railNoteEditRef.current) { try { railNoteEditRef.current.focus(); railNoteEditRef.current.setSelectionRange(railNoteEdit.text.length, railNoteEdit.text.length) } catch (error) { /* optional */ } } }, [railNoteEdit && railNoteEdit.id])
      const showRailHint = (text) => { setRailHint(text); if (railHintTimer.current) clearTimeout(railHintTimer.current); railHintTimer.current = setTimeout(() => setRailHint(''), text === '已记下' ? 2200 : 3600) }
      const act = async (action, payload) => {
        setBusy((payload && payload.id) || 'x')
        let ok = false
        try {
          const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...payload }) })
          const body = await res.json()
          if (body && body.state) setSt(body.state)
          if (!body || body.ok === false) setErr((body && body.error) || '操作没成功')
          else { ok = true; setErr('') }
        } catch (error) { setErr((error && error.message) || String(error)) } finally { setBusy('') }
        return ok
      }
      const saveRailNoteEdit = async (n) => {
        if (!railNoteEdit || railNoteEdit.id !== n.id) return
        const text = railNoteEdit.text.trim()
        if (!text) { showRailHint('写点什么再保存'); return }
        setNoteBusy(n.id)
        try {
          const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'noteEdit', id: n.id, text: railNoteEdit.text }) })
          const body = await res.json()
          if (body && body.state) setSt(body.state)
          if (!body || !body.ok) { showRailHint((body && body.error) || '没保存成功'); return }
          setRailNoteEdit(null); setErr(''); showRailHint('已改好')
        } catch (error) { showRailHint('没保存成功：' + String((error && error.message) || error)) } finally { setNoteBusy('') }
      }
      const removeRailNote = async (n) => {
        setNoteBusy(n.id)
        try {
          const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'noteRemove', id: n.id }) })
          const body = await res.json()
          if (body && body.state) setSt(body.state)
          if (!body || !body.ok) { showRailHint((body && body.error) || '没删掉'); return }
          setRailNoteEdit((cur) => (cur && cur.id === n.id ? null : cur)); setErr(''); showRailHint('已删掉')
        } catch (error) { showRailHint('没删掉：' + String((error && error.message) || error)) } finally { setNoteBusy('') }
      }
      const saveQuickNote = async () => {
        const text = String(quickNote || '').trim()
        if (!text) { setQuickHint('写点什么再记下'); return }
        try {
          const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'noteAdd', text, source: 'user' }) })
          const body = await res.json()
          if (body && body.state) setSt(body.state)
          if (body && body.ok) { setQuickNote(''); setQuickHint(''); showRailHint(body.duplicate ? '这条已经记过了' : '已记下') } else setQuickHint((body && body.error) || '没记下')
        } catch (error) { setQuickHint('没记下：' + String((error && error.message) || error)) }
      }
      const goWorkbench = (tabName) => {
        fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'tab', tab: tabName }) }).catch(() => {})
        try { const layout = layoutRef.current; if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(WORKBENCH_ID) } catch (error) { /* layout optional */ }
      }
      if (!visible) return null
      const startDrag = (e) => {
        e.preventDefault()
        const startX = e.clientX
        const startW = railW
        setDrag(true)
        const move = (ev) => {
          const max = Math.max(300, Math.min(760, window.innerWidth - 140))
          const w = Math.max(300, Math.min(max, startW - (ev.clientX - startX)))
          setRailW(w)
        }
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setDrag(false); try { localStorage.setItem('dspa-rail-w', String(Math.round(railWRef.current))) } catch (error) { /* storage optional */ } }
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
      }
      const humans = humanOpenOf(st)
      const approvals = pendingApprovalsOf(st)
      const activeConsults = (st.consultations || []).filter(c => c.status === 'active' && c.sessionId)
      const endConsult = (c) => {
        if (typeof window !== 'undefined' && !window.confirm('确认结束「' + c.topic + '」这次' + consultLabelOf(c.specialty) + '吗？结束后回执会交给人生搭子。')) return
        act('consultEnd', { id: c.id })
      }
      const consultItems = activeConsults.map((c) => h('div', { key: c.id, className: 'dspa-rail-card compact consult' },
        h('div', { className: 'dspa-rail-row' }, h('h3', null, c.topic), h('span', { className: 'dspa-badge run' }, '进行中')),
        h('p', { className: 'rec-line' }, consultLabelOf(c.specialty) + ' · 自 ' + fmtClock(c.startedAt || c.createdAt)),
        h('div', { className: 'dspa-actions' },
          h('button', { type: 'button', disabled: !!busy, className: 'dspa-btn primary small', onClick: () => { if (!openNativeSession(c.sessionId)) setErr('暂时无法直接跳转，请在左侧会话列表里找到这场咨询') } }, '继续咨询'),
          h('button', { type: 'button', disabled: !!busy, className: 'dspa-btn small', onClick: () => endConsult(c) }, '结束咨询'))))
      const aiRun = aiRunningOf(st)
      const aiVer = aiVerifyOf(st)
      const queuedNow = queuedOf(st)
      const stalledNow = stalledOf(st)
      const queuedItems = queuedNow.map((t) => h('div', { key: t.id, className: 'dspa-wb-card dspa-run-row' },
        h('span', { className: 'dspa-pulse is-idle', 'aria-hidden': 'true' }), h('div', { className: 'dspa-run-main' }, h('h4', null, t.title), h('p', { className: 'dspa-card-desc' }, t.sub || '同一交付的前一个任务完成后自动开始'))))
      const humanAnswer = (t, value) => act('humanAnswer', { id: t.id, value })
      const accept = (t) => act('acceptTask', { id: t.id })
      const humanItems = humans.map((t) => renderSuggestionCard(t, {
        variant: 'rail',
        disabled: !!busy,
        onPick: (o) => humanAnswer(t, o.value),
        onDismiss: (task) => act('humanTaskDismiss', { id: task.id }),
        legacy: (task) => {
          const isSuggestion = task.kind === 'suggestion'
          const opts = isSuggestion ? suggestionVisibleOptions(task) : ((task.options && task.options.length) ? task.options : [{ value: 'ok', label: '知道了' }])
          const rec = isSuggestion ? pickRecommendOf(task.recommend, opts) : task.recommend
          return h('div', { key: task.id, className: 'dspa-rail-card compact ask dspa-wb-card' },
            h('div', { className: 'dspa-card-head' }, h('h3', { className: 'dspa-card-title' }, task.title)),
            task.detail ? h('p', { className: 'dspa-card-desc' }, task.detail) : null,
            task.reason && task.reason !== task.detail ? h('p', { className: 'dspa-card-desc' }, '理由：' + task.reason) : null,
            h('div', { className: 'dspa-actions' }, opts.map((o) => h('button', { key: o.value, type: 'button', disabled: !!busy, className: 'dspa-btn small' + (o.value === rec ? ' primary' : ''), onClick: () => humanAnswer(task, o.value) }, o.label)), task.kind === 'suggestion' ? h('button', { key: 'dismiss', type: 'button', disabled: !!busy, className: 'dspa-btn small dspa-suggest-dismiss', title: '收起这张卡，不发消息，也不记为拒绝', onClick: () => act('humanTaskDismiss', { id: task.id }) }, '收起') : null))
        }
      }))
      const clockNow = Date.now()
      syncTaskClocks(st.tasks, clockNow)
      const waitCond = waitConditionOf(st)
      const waitCondItems = waitCond.map((t) => {
        const atText = waitCondTimeTextOf(t, clockNow)
        return h('div', { key: t.id, className: 'dspa-waitcond-card dspa-wb-card', 'data-wait-cond': '1' },
          h('span', { className: 'dspa-pulse is-idle', 'aria-hidden': 'true' }),
          h('div', { className: 'dspa-run-main' },
            h('h4', null, t.title),
            h('p', { className: 'dspa-card-desc dspa-waitcond-reason' }, '在等：' + waitCondReasonOf(t)),
            atText ? h('p', { className: 'dspa-waitcond-at' }, atText) : null))
      })
      const runningRow = (t) => {
        const elapsed = taskElapsedOf(t, clockNow)
        const longRun = isTaskLongRunning(t, clockNow)
        const pointer = taskStepPointerOf(t)
        const ageText = taskProgressAgeOf(t, clockNow)
        const open = !!railTaskOpen[t.id]
        const stepsId = 'dspa-run-steps-' + String(t.id || '').replace(/[^a-zA-Z0-9_-]/g, '-')
        const toggle = () => setRailTaskOpen((prev) => ({ ...prev, [t.id]: !prev[t.id] }))
        const stepInfo = taskRailStepsOf(t)
        const stepsPanel = open ? h('div', { className: 'dspa-run-steps', id: stepsId },
          h('div', { className: 'dspa-run-steps-head' },
            h('strong', null, stepInfo.kind === 'progress' ? '最近进度' : '要做的步骤'),
            stepInfo.total ? h('span', { className: 'dspa-run-steps-count' }, '第 ' + stepInfo.current + ' 步 / 共 ' + stepInfo.total + ' 步') : null),
          stepInfo.total ? h('ol', { className: 'dspa-run-step-list' }, stepInfo.steps.map((s, i) => h('li', { key: i, className: 'dspa-run-step is-' + s.state + (s.loading ? ' is-loading' : ''), 'data-step-state': s.state, 'data-step-loading': s.loading ? '1' : '0' },
            h('span', { className: 'dspa-run-step-mark', 'aria-hidden': 'true', role: s.loading ? 'progressbar' : undefined, 'aria-label': s.loading ? '正在做' : undefined }, s.loading ? null : s.state === 'done' ? '✓' : s.state === 'todo' ? '○' : '●'),
            h('span', { className: 'dspa-run-step-text' }, s.text),
            h('span', { className: 'dspa-run-step-state' }, s.label))))
            : h('p', { className: 'dspa-run-steps-empty' }, stepInfo.done ? '没有留下的步骤记录。' : 'Worker 还没上报阶段进度' + (t.sub ? '：' + t.sub : '')),
          stepInfo.kind === 'progress' ? h('p', { className: 'dspa-run-steps-more' }, '这次没有分阶段记录，先按最近动作展示。') : null,
          stepInfo.kind === 'steps' && t.stepNote ? h('p', { className: 'dspa-run-steps-more' }, '当前：' + t.stepNote) : null) : null
        return h('div', { key: t.id, className: 'dspa-run-item' + (open ? ' is-open' : '') },
          h('div', { className: 'dspa-wb-card dspa-run-row', role: 'button', tabIndex: 0, 'aria-expanded': open ? 'true' : 'false', 'aria-controls': stepsId, 'aria-label': 'AI 正在做：' + t.title, onClick: toggle, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); toggle() } } },
            h('span', { className: 'dspa-pulse' + (t.flagText === '等外部' || t.flagText === '到点复查' ? ' is-idle' : ''), 'aria-hidden': 'true' }),
            h('div', { className: 'dspa-run-main' }, h('h4', null, t.title), taskRunProgressOf(t) ? h('p', { className: 'dspa-card-desc' }, taskRunProgressOf(t)) : null,
              (pointer || ageText || longRun || taskHandoffNoteOf(t, clockNow)) ? h('div', { className: 'dspa-run-meta-line' },
                pointer ? h('span', { 'data-step-pointer': '1' }, pointer) : null,
                ageText ? h('span', { className: 'dspa-progress-age' + (longRun ? ' is-long' : ''), 'data-progress-age': '1', title: '最近一次进度更新的时间' }, ageText) : null,
                longRun ? h('span', { className: 'dspa-long-tag', 'data-long-run': '1', title: '已运行超过 30 分钟，仍在进行中' }, '已较久') : null,
                taskHandoffNoteOf(t, clockNow) ? h('span', { className: 'dspa-verify-wait' + (taskWaitLongOf(t, clockNow) ? ' is-long' : ''), 'data-handoff-wait': '1' }, taskHandoffNoteOf(t, clockNow)) : null) : null),
            h('span', { className: 'dspa-elapsed' + (longRun ? ' is-long' : ''), 'aria-label': '已持续 ' + fmtElapsed(elapsed), 'title': longRun ? '任务总持续时长（已超过 30 分钟）' : '任务总持续时长（从创建至今）', 'data-created-at': String(taskStartAt(t)), 'data-elapsed-ms': String(elapsed) }, fmtElapsed(elapsed))),
          stepsPanel)
      }
      // 右栏轻分组：同一项目的在跑任务收在一张项目小标题下；只有一条或未挂项目的不分组，保持原样。
      const runGroups = (() => {
        const map = new Map()
        for (const t of aiRun) { const k = t.streamId && streamsOf(st).some(x => x.id === t.streamId) ? t.streamId : '__none__'; if (!map.has(k)) map.set(k, []); map.get(k).push(t) }
        const out = []
        for (const [k, items] of map) {
          if (k === '__none__') { for (const t of items) out.push(runningRow(t)) }
          else if (items.length === 1) out.push(runningRow(items[0]))
          else { const pr = streamsOf(st).find(x => x.id === k); const pb = briefOf(pr); out.push(h('div', { key: 'pg-' + k, className: 'dspa-rail-pgroup', role: 'group', 'aria-label': '项目：' + pr.title }, h('button', { type: 'button', className: 'dspa-rail-pgroup-head', 'aria-expanded': railProjectOpen[k] ? 'true' : 'false', title: '看这个项目的底稿', onClick: () => setRailProjectOpen((prev) => ({ ...prev, [k]: !prev[k] })) }, h('span', { className: 'dspa-rail-pgroup-name' }, pr.title), h('span', { className: 'dspa-rail-pgroup-n' }, items.length + ' 项')), railProjectOpen[k] ? h('div', { className: 'dspa-rail-pcard' }, h('p', { className: 'dspa-rail-pcard-line' }, h('strong', null, '目标'), pb.goal || '（还没定）'), pb.decisions.length ? h('p', { className: 'dspa-rail-pcard-line' }, h('strong', null, '最近已定结论'), pb.decisions.slice(-4).map(x => x.text).join('；')) : null) : null, h('div', { className: 'dspa-rail-pgroup-list' }, items.map(runningRow)))) }
        }
        return out
      })()
      const runningItems = runGroups
      const approvalItems = approvals.map((a) => h('div', { key: a.id, className: 'dspa-rail-card ask compact dspa-wb-card' },
        h('div', { className: 'dspa-card-head' }, h('h3', { className: 'dspa-card-title' }, a.title)),
        h('p', { className: 'dspa-card-desc' }, '会改变外部或他人可见状态，需要你点头 · ' + (a.expires || '') + '前有效'),
        h('div', { className: 'dspa-actions' }, h('button', { type: 'button', disabled: !!busy, className: 'dspa-btn primary small', onClick: () => goWorkbench('approvals') }, '看内容并批准'), h('button', { type: 'button', disabled: !!busy, className: 'dspa-btn small', onClick: () => act('reject', { id: a.id }) }, '驳回'))))
      const stalledItems = stalledNow.map((t) => h('div', { key: t.id, className: 'dspa-rail-card compact stalled dspa-wb-card' },
        h('div', { className: 'dspa-card-head' },
          h('h3', { className: 'dspa-card-title' }, t.title),
          h('details', { className: 'dspa-more-details' },
            h('summary', { 'aria-haspopup': 'true', 'aria-label': '更多操作', title: '更多操作' }, h('span', { className: 'dspa-chev', 'aria-hidden': 'true' }, '▾')),
            h('div', { className: 'dspa-more-menu' },
              h('button', { type: 'button', className: 'dspa-more-item', onClick: () => goWorkbench('tasks') }, '看详情'),
              h('button', { type: 'button', disabled: !!busy, className: 'dspa-more-item', onClick: () => act('shelveTask', { id: t.id }) }, '先搁置')))),
        h('p', { className: 'dspa-card-desc is-clamp' }, t.error || t.sub || t.flagText || 'Worker 没能正常做完'),
        h('div', { className: 'dspa-actions' }, h('button', { type: 'button', disabled: !!busy, className: 'dspa-btn primary small', onClick: () => act('rerunTask', { id: t.id }) }, '重新执行'))))
      const railVerifyGroups = verifyGroupsOf(aiVer)
      const awaitEffect = (st.tasks || []).filter(t => taskAcceptedOf(t) && !taskEffectiveOf(t))
      const verifyItems = railVerifyGroups.map((g) => {
        const pid = g.lead.streamId && aiVer.filter(t => t.streamId === g.lead.streamId).length > 1 ? g.lead.streamId : ''
        const pst = pid ? streamsOf(st).find(x => x.id === pid) : null
        return h('div', { key: g.key, className: 'dspa-rail-card compact verify dspa-wb-card dspa-verify-card' },
          h('div', { className: 'dspa-wb-verify-main' },
            pst ? h('p', { className: 'dspa-rail-pgroup-tag' }, '项目 · ' + pst.title) : null,
            h('h4', null, g.lead.title),
            g.items.length > 1 ? h('p', { className: 'dspa-verify-note' }, '共 ' + g.items.length + ' 项，同一次验收') : null,
            taskHandoffNoteOf(g.lead, clockNow) ? h('p', { className: 'dspa-verify-wait' + (taskWaitLongOf(g.lead, clockNow) ? ' is-long' : ''), 'data-verify-wait': '1', title: 'Worker 交回后到现在等的时间' }, taskHandoffNoteOf(g.lead, clockNow)) : null),
          h('button', { type: 'button', disabled: !!busy, className: 'dspa-btn primary small', onClick: () => accept(g.lead) }, g.items.length > 1 ? '一次验收通过 ' + g.items.length + ' 项' : '验收通过'))
      })
      const noteOpen = (st.notes || []).filter(n => n && n.status !== 'done' && n.status !== 'tasked' && n.status !== 'delegated')
      const sec = (key, title, countText, children, tone, dotClass) => h('section', { key, className: 'dspa-rsec' + (tone ? ' tone-' + tone : '') },
        h('div', { className: 'dspa-rsec-head' },
          dotClass ? h('span', { className: 'dspa-eb-dot ' + dotClass, 'aria-hidden': 'true' }) : null,
          h('h3', null, title),
          countText != null ? h('span', { className: 'dspa-rsec-count' }, countText) : null),
        children)
      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', { ref: railRef, className: 'dspa-float-rail' + (railSheet ? ' sheet-open' : ''), style: narrow ? { width: 'calc(100vw - 20px)' } : { width: (railW + 16) + 'px' } },
          h('button', { key: 'rail-sheet-toggle', type: 'button', className: 'dspa-mrail-toggle', 'aria-expanded': railSheet ? 'true' : 'false', onClick: () => setRailSheet((v) => !v) }, railSheet ? '收起状态栏' : ('速记本 · ' + noteOpen.length + ' 条')),
          h('div', { className: 'dspa-resizer dspa-float-resizer' + (drag ? ' active' : ''), role: 'separator', 'aria-orientation': 'vertical', 'aria-label': '拖动调整状态屏宽度', 'aria-valuenow': railW, 'aria-valuemin': 300, 'aria-valuemax': 760, tabIndex: 0, onPointerDown: startDrag }),
          h('aside', { className: 'dspa-panel dspa-rail dspa-float-panel dspa-rail-v2', 'aria-label': '助理任务栏' },
            h('header', { key: 'head', className: 'dspa-rhead' },
              h('div', { className: 'dspa-rhead-title' }, h('h2', null, '助理任务栏')),
              h('span', { 'data-status-updated': String(lastUpdatedAt), 'data-status-age': String(lastUpdatedAt ? Math.max(0, Date.now() - lastUpdatedAt) : 0), className: 'dspa-status-updated', style: { marginLeft: 'auto', flex: 'none', fontSize: '11.5px', color: 'var(--p-muted, #46544b)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }, title: lastUpdatedAt ? '上次成功拉取于 ' + fmtClockTime(lastUpdatedAt) : '还没成功拉取过状态' }, lastUpdatedAt ? '上次更新 ' + fmtElapsed(Math.max(0, Date.now() - lastUpdatedAt)) : '还没更新')),
            railHint ? h('p', { key: 'rail-hint', className: 'dspa-rhint', role: 'status' }, railHint) : null,
            err ? h('p', { key: 'err', className: 'dspa-rerror', role: 'alert' }, err) : null,
            sec('sec-notes', '速记本', null,
              h('div', { className: 'dspa-rnote-card dspa-card' },
                h('form', { className: 'dspa-rnote-form', onSubmit: (e) => { e.preventDefault(); void saveQuickNote() } },
                  h('input', { type: 'text', value: quickNote, maxLength: 280, placeholder: '想到什么，记一句…', 'aria-label': '记一笔内容', onChange: (e) => { setQuickNote(e.target.value); setQuickHint('') } }),
                  h('button', { type: 'submit', className: 'dspa-rnote-add', disabled: !quickNote.trim() }, '记一笔')),
                quickHint ? h('p', { className: 'dspa-rnote-hint', role: 'status' }, quickHint) : null,
                noteOpen.length === 0
                  ? h('p', { className: 'dspa-reasy-empty' }, '还没有速记。想到什么随手记下，不催你办。')
                  : h('div', { className: 'dspa-rnotes' }, noteOpen.slice().sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)).slice(0, 12).map((n) => {
                      const editing = !!railNoteEdit && railNoteEdit.id === n.id
                      const rowBusy = noteBusy === n.id
                      const railBusy = noteBusy === 'rail'
                      if (editing) return h('div', { key: n.id, className: 'dspa-rnote dspa-rnote-editing', 'data-rail-note-id': n.id },
                        h('textarea', { ref: railNoteEditRef, className: 'dspa-rnote-edit-input', rows: 1, maxLength: 280, value: railNoteEdit.text, 'aria-label': '修改速记内容', placeholder: '改一下这句…', onChange: (e) => setRailNoteEdit((cur) => (cur && cur.id === n.id ? { ...cur, text: e.target.value } : cur)), onKeyDown: (e) => { if (e.key === 'Escape') { e.preventDefault(); setRailNoteEdit(null) } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) { e.preventDefault(); void saveRailNoteEdit(n) } } }),
                        h('div', { className: 'dspa-rnote-edit-actions' },
                          h('span', { className: 'dspa-rnote-edit-tip' }, '回车保存 · Esc 取消'),
                          h('button', { type: 'button', className: 'dspa-rnote-edit-cancel', disabled: rowBusy, onClick: () => setRailNoteEdit(null) }, '取消'),
                          h('button', { type: 'button', className: 'dspa-rnote-edit-save', disabled: rowBusy || !railNoteEdit.text.trim(), onClick: () => { void saveRailNoteEdit(n) } }, rowBusy ? '正在保存…' : '保存')))
                      return h('div', { key: n.id, className: 'dspa-rnote', 'data-rail-note-id': n.id },
                        h('span', { className: 'dspa-rnote-text', title: n.text }, n.text),
                        h('div', { className: 'dspa-rnote-acts' },
                          h('button', { type: 'button', className: 'dspa-rnote-act', disabled: rowBusy || railBusy, 'aria-label': '编辑：' + n.text, title: '编辑', onClick: () => { setRailNoteEdit({ id: n.id, text: n.text }) } }, '编辑'),
                          h('button', { type: 'button', className: 'dspa-rnote-act dspa-rnote-del', disabled: rowBusy || railBusy, 'aria-label': '删除：' + n.text, title: '删除', onClick: () => { void removeRailNote(n) } }, '删除'),
                          h('button', { type: 'button', className: 'dspa-rnote-go', disabled: railBusy || rowBusy, 'aria-label': '去做', title: '去做', onClick: () => { setNoteBusy('rail'); void act('noteDelegate', { id: n.id }).then((ok) => { setNoteBusy(''); if (ok) showRailHint('已交给搭子，它会在对话里接着办') }) } }, h('span', { className: 'dspa-rnote-check', 'aria-hidden': 'true' }, '✓'), ' 去做')))
                  }))), '', 'is-gray'),
            sec('sec-human', '等你处理', (humans.length + approvalItems.length) + ' 项', humans.length === 0 && approvalItems.length === 0 ? h('p', { className: 'dspa-reasy-empty' }, '现在没有要你决定的事。') : h('div', { className: 'dspa-rlist' }, humanItems, approvalItems), '', 'is-amber'),
            stalledNow.length ? sec('sec-stalled', '卡住了', stalledNow.length + ' 项', h('div', { className: 'dspa-rlist' }, stalledItems), 'attention', 'is-red') : null,
            activeConsults.length ? sec('sec-consult', '进行中的咨询', activeConsults.length + ' 场', h('div', { className: 'dspa-rlist' }, consultItems)) : null,
            aiRun.length ? sec('sec-run', 'AI 正在做', aiRun.length + ' 项', h('div', { className: 'dspa-rlist' }, runningItems), '', 'is-blue') : null,
            waitCond.length ? sec('sec-waitcond', '等条件', waitCond.length + ' 项', h('div', { className: 'dspa-rlist' }, waitCondItems), '', 'is-gray') : null,
            queuedNow.length ? sec('sec-queued', '排队中', queuedNow.length + ' 项', h('div', { className: 'dspa-rlist' }, queuedItems)) : null,
            railVerifyGroups.length ? h('section', { key: 'sec-verify', className: 'dspa-rsec' }, h('div', { className: 'dspa-rlist' }, verifyItems)) : null,
            awaitEffect.length ? sec('sec-effect', '已验收 · 等生效', awaitEffect.length + ' 项', h('div', { className: 'dspa-rlist' }, awaitEffect.map((t) => h('button', { key: 'eff-' + t.id, type: 'button', className: 'dspa-effect-row', onClick: () => { requestOpenTask(t.id); goWorkbench('tasks') } }, h('h4', null, t.title), h('p', null, (Number(t.acceptedAt) > 0 ? fmtClock(t.acceptedAt) + ' ' : '') + (t.acceptedBy === 'user' ? '你' : '秘书') + '已验收通过，等 8080 加载新版后生效。')))), '', 'is-amber') : null,
            h(RecentDoneSection, { key: 'recent-done', state: st, onOpen: (id) => { requestOpenTask(id); goWorkbench('tasks') } }),
            )))
    }

    function App({ panelMode }) {
      const [state, setState] = useState(null)
      const [loadError, setLoadError] = useState(null)
      const [tab, setTab] = useState('tasks')
      const [toast, setToast] = useState('')
      const [secretarySid, setSecretarySid] = useState('')
      const toastTimer = useRef(null)
      const [busy, setBusy] = useState(false)
      const [selectedTask, setSelectedTask] = useState('')
      const [expandedTask, setExpandedTask] = useState('')
      const [gateFilter, setGateFilter] = useState('all')
      const [gateTier, setGateTier] = useState('all')
      const [noteDraft, setNoteDraft] = useState('')
      const [noteBusy, setNoteBusy] = useState('')
      const [noteEdit, setNoteEdit] = useState(null) // { id, text }
      const noteEditRef = useRef(null)
      const [qa, setQa] = useState(null)
      const [qaBusy, setQaBusy] = useState('')
      const [schedules, setSchedules] = useState({ loading: false, items: [], error: null })
      const [wsInput, setWsInput] = useState('')
      const [modelCatalog, setModelCatalog] = useState(null)
      const [modelCatalogErr, setModelCatalogErr] = useState('')
      const modelOptsLoadingRef = useRef(false)
      const [wmForm, setWmForm] = useState({ provider: '', model: '', reasoningEffort: '', preset: '' })
      const [wmConfigured, setWmConfigured] = useState(false)
      const [insight, setInsight] = useState(null)
      const [insightErr, setInsightErr] = useState(null)
      const [streamEdit, setStreamEdit] = useState(null) // { id, title, goal }
      const [taskFilter, setTaskFilter] = useState('all')
      const [taskQuery, setTaskQuery] = useState('')
      const [taskStatusFilter, setTaskStatusFilter] = useState('all')
      const [taskModal, setTaskModal] = useState('')
      const [dispatchOpen, setDispatchOpen] = useState(false)
      const [dispatchForm, setDispatchForm] = useState({ title: '', detail: '', projectId: '' })
      const [projectCardOpen, setProjectCardOpen] = useState({})
      const [dispatchBusy, setDispatchBusy] = useState(false)
      const [doneData, setDoneData] = useState(null)
      const [doneLoading, setDoneLoading] = useState(false)
      const [doneError, setDoneError] = useState('')
      const [doneOpenIds, setDoneOpenIds] = useState(() => new Set())
      const [doneArtifactView, setDoneArtifactView] = useState(null)
      const [doneReportRow, setDoneReportRow] = useState(null)
      const [waitForm, setWaitForm] = useState({ id: '', text: '', at: '' })
      const splitRef = useRef(null)
      const openSessionRef = useRef(() => {})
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
      const run = async (action, payload, okText) => {
        try { const r = await api(action, payload); if (okText) showToast(okText); return r } catch (error) { showToast('没成功：' + (error.message || String(error))); return null }
      }

      useEffect(() => {
        let alive = true
        api('state').then((body) => { if (alive) { setState(body.state); setSecretarySid(body.secretarySessionId || (body.state && body.state.secretarySessionId) || ''); const t0 = body.state.activeTab; setTab(['activity','tasks','notes','consultations','routines','approvals','gate','qa','authorizations','settings'].includes(t0) ? t0 : 'tasks') } })
          .catch((error) => { if (alive) setLoadError(error.message || String(error)) })
        try { const right = ctxRef.current && typeof ctxRef.current.get === 'function' ? ctxRef.current.get('sidebarRight') : null; if (right && typeof right.openTab === 'function') right.openTab(STATUS_KIND) } catch (error) { /* sidebar optional */ }
        return () => { alive = false }
      }, [])
      useEffect(() => {
        const openTask = (id) => { if (!id) return; setSelectedTask(String(id)); setExpandedTask(String(id)); setTaskModal(String(id)); setTab('tasks'); try { localStorage.removeItem(OPEN_TASK_KEY) } catch (error) { /* storage optional */ } }
        try { const pending = localStorage.getItem(OPEN_TASK_KEY); if (pending) openTask(pending) } catch (error) { /* storage optional */ }
        const onOpen = (e) => { try { openTask(e && e.detail && e.detail.id) } catch (error) { /* ignore */ } }
        window.addEventListener('dspa-open-task', onOpen)
        return () => window.removeEventListener('dspa-open-task', onOpen)
      }, [])
      useEffect(() => { if (state && !insight && !insightErr) loadInsight() }, [state !== null])
      useEffect(() => { if (tab === 'settings' && state && !modelCatalog && !modelCatalogErr) void loadModelOpts() }, [tab, state !== null, modelCatalog, modelCatalogErr])
      useEffect(() => { if (tab === 'tasks' && state) void loadDoneTasks() }, [tab, state]) // refresh completed table
      useEffect(() => {
        if (!taskModal && !dispatchOpen) return
        const onKey = (e) => { if (e.key === 'Escape') { if (dispatchOpen && !dispatchBusy) setDispatchOpen(false); else if (taskModal) setTaskModal('') } }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [taskModal, dispatchOpen, dispatchBusy])
      useEffect(() => {
        if (noteEdit && noteEditRef.current) { try { noteEditRef.current.focus(); noteEditRef.current.setSelectionRange(noteEdit.text.length, noteEdit.text.length) } catch (error) { /* optional */ } }
      }, [noteEdit && noteEdit.id])
      const hasRunning = !!(state && state.tasks && state.tasks.some(t => t.state === 'doing' && (t.flag === 'run' || t.flagText === '等外部' || t.waitAt)))
      useEffect(() => {
        if (!hasRunning) return
        const timer = setInterval(() => { api('state').catch(() => {}) }, 3000)
        return () => clearInterval(timer)
      }, [hasRunning])

      const [, setBenchClockTick] = useState(0)
      const hasBenchTimers = tab === 'tasks' && !!(state && Array.isArray(state.tasks) && state.tasks.some(t => t && t.owner !== 'human' && t.state === 'doing' && t.flag === 'run'))
      useEffect(() => {
        if (!hasBenchTimers) return
        const timer = setInterval(() => setBenchClockTick((n) => n + 1), 1000)
        return () => clearInterval(timer)
      }, [hasBenchTimers])
      if (loadError) return h('div', { className: 'dspa-root' }, h('style', null, CSS), h('div', { className: 'dspa-loading' }, '加载失败：' + loadError + '。刷新页面再试一次。'))
      if (!state) return h('div', { className: 'dspa-root' }, h('style', null, CSS), h('div', { className: 'dspa-loading' }, '正在打开…'))

      const g = state.gateSettings
      const streams = streamsOf(state)
      const nowD = new Date()
      const nowLabel = '今天 ' + pad2(nowD.getHours()) + ':' + pad2(nowD.getMinutes())

      const loadInsight = async () => {
        try { const r = await api('insight', {}); setInsight(r.insight); setInsightErr(r.error || null) } catch (error) { setInsightErr(error.message || String(error)) }
      }
      const loadSchedules = async () => {
        setSchedules((s) => ({ ...s, loading: true, error: null }))
        try { const r = await api('scheduleList'); setSchedules({ loading: false, items: r.ok ? r.items : [], error: r.ok ? null : (r.error || '读不到 DSH 日程') }) } catch (error) { setSchedules({ loading: false, items: [], error: error.message || String(error) }) }
      }
      const formOfModel = (m) => ({ provider: (m && m.provider) || '', model: (m && m.model) || '', reasoningEffort: (m && m.reasoningEffort) || '', preset: (m && m.preset) || '' })
      const loadModelOpts = async () => {
        if (modelOptsLoadingRef.current) return
        modelOptsLoadingRef.current = true
        try {
          const r = await api('modelOptions')
          setModelCatalog({ groups: r.catalog || [], presets: r.presets || [], source: r.catalogSource || '' }); setModelCatalogErr('')
          setWmForm(formOfModel(r.workerCurrent || r.current)); setWmConfigured(!!(r.workerCurrent && r.workerCurrent.configured))
        } catch (error) { setModelCatalogErr(error.message || String(error)); setModelCatalog({ groups: [], presets: [] }) }
        finally { modelOptsLoadingRef.current = false }
      }
      const saveWorkerModel = async () => {
        try {
          const r = await api('workerModelSave', { provider: wmForm.provider, model: wmForm.model, reasoningEffort: wmForm.reasoningEffort, preset: wmForm.preset })
          setState(r.state); setWmForm(formOfModel(r.workerCurrent)); setWmConfigured(true)
          showToast('Worker 模型设置已保存：' + wmForm.provider + ' / ' + wmForm.model + ' / ' + (wmForm.reasoningEffort || '默认') + ' / ' + wmForm.preset + '；之后新派的 Worker 生效')
        } catch (error) { showToast('没保存成功：' + (error.message || String(error))) }
      }
      const pickInCatalog = (form, setForm, field, value) => {
        const groups = (modelCatalog && modelCatalog.groups) || []
        if (field === 'preset') { setForm((f) => ({ ...f, preset: value })); return }
        const next = { ...form, [field]: value }
        if (field === 'provider') { const g = groups.find(x => x.id === value); next.model = (g && g.models[0] && g.models[0].id) || ''; next.reasoningEffort = '' }
        if (field === 'model') { next.reasoningEffort = '' }
        setForm(next)
      }
      const modelControls = (form, setForm, prefix, save) => {
        const groups = (modelCatalog && modelCatalog.groups) || []
        const provider = form.provider; const g = groups.find(x => x.id === provider) || null
        const model = g ? (g.models.find(m => m.id === form.model) || null) : null
        if (!groups.length) return h('p', { className: 'dspa-gate-note' }, modelCatalogErr ? '读不到可选项：' + modelCatalogErr : '正在读取可选模型…')
        const effortOptions = (() => {
          if (!model) return []
          const efforts = model.efforts || []
          if (!efforts.length) return []
          const withDefault = model.defaultEffort === '' && model.providerDefault
          const opts = withDefault ? [{ value: '', label: '默认' }] : []
          return opts.concat(efforts.map(e => ({ value: e.id, label: e.name || e.id })))
        })()
        const effortValue = effortOptions.some(o => o.value === form.reasoningEffort) ? form.reasoningEffort : '';
        return h('div', { className: 'dspa-gate-defaults' },
          h(Dropdown, { label: prefix + '提供方', value: provider, options: groups.map(x => ({ value: x.id, label: x.name || x.id })), onChange: (v) => pickInCatalog(form, setForm, 'provider', v) }),
          h(Dropdown, { label: prefix + '模型', value: form.model, options: (g ? g.models : []).map(m => ({ value: m.id, label: m.name || m.id })), disabled: !g, onChange: (v) => pickInCatalog(form, setForm, 'model', v) }),
          h(Dropdown, { label: prefix + '思考强度', value: effortValue, options: effortOptions.length ? effortOptions : [{ value: '', label: '该模型没有可选思考档位' }], disabled: !effortOptions.length, onChange: (v) => setForm((f) => ({ ...f, reasoningEffort: v })) }),
          h('button', { type: 'button', className: 'dspa-btn small', onClick: save }, '保存'))
      }
      const saveWorkspace = async () => { const w = wsInput.trim(); if (!w) return; const r = await api('settings', { workspace: w }); if (r.ok) { showToast('工作区已保存：' + w); setWsInput('') } else showToast('没保存成功：' + (r.error || '')) }
      const startDrag = (e) => {
        e.preventDefault()
        const startX = e.clientX
        const startW = railW
        const total = splitRef.current ? splitRef.current.getBoundingClientRect().width : 1200
        setDrag(true)
        const move = (ev) => {
          const max = Math.max(300, Math.min(900, total - 360))
          const w = Math.max(300, Math.min(max, startW - (ev.clientX - startX)))
          setRailW(w)
        }
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setDrag(false); try { localStorage.setItem('dspa-rail-w', String(Math.round(railWRef.current))) } catch (error) { /* storage optional */ } }
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
      }
      const switchTab = (next) => { setTab(next); api('tab', { tab: next }).catch(() => {}); if (next === 'activity') loadInsight(); if (next === 'routines') loadSchedules(); if (next === 'qa') api('qaReport').then((r0) => setQa(r0)).catch(() => {}) }

      const accept = async (t) => { const res = await run('acceptTask', { id: t.id }, '已验收：' + t.title + '（待核对生产生效）'); return res }
      const acceptBtnText = (t) => { const n = (t && t.owner !== 'human' && t.state === 'doing' && t.flag === 'done') ? (state.tasks || []).filter(x => x && x.owner !== 'human' && x.state === 'doing' && x.flag === 'done' && deliveryKeyOf(x) === deliveryKeyOf(t)).length : 1; return n > 1 ? '验收通过全部 ' + n + ' 项' : '验收通过' }
      const openSession = (sessionId) => {
        try {
          const ui = ctxRef.current
          let ws = null
          try { ws = ui && typeof ui.get === 'function' ? ui.get('uiWorkspace') : null } catch {}
          if (ws && typeof ws.openSession === 'function') { ws.openSession(sessionId); return }
        } catch (error) { /* fall through to toast */ }
        showToast('暂时无法直接跳转，可在左侧会话列表里找到这个任务')
      }
      openSessionRef.current = openSession

      const resumeLabelOf = (t) => { const n = Number(t && t.resilience && t.resilience.resumeCount) || 0; return n > 0 ? '重启后已自动续上，续跑第 ' + n + ' 次' : '' }
      const reviewLineOf = (t) => {
        const r = t && t.review
        if (!r || !r.state || (r.state === 'running' && t.flagText === '秘书复核中')) return ''
        if (r.state === 'checking') return '交付已全部完成，正在跑合并检查（语法 + 全量单测）'
        if (r.state === 'fixing') return '合并检查未通过，已回原 Worker 修复（第 ' + (r.fixRounds || r.fixRound || 1) + ' 次）'
        if (r.state === 'batched') return '同一交付最后一个任务通过合并检查后一起交秘书复核'
        if (r.state === 'merge-failed') return '合并检查多次未通过，等你决定：' + (r.reason || '')
        if (r.state === 'delivered') return '这一步已完成，等同一交付的后续任务做完再统一复核'
        if (r.state === 'skipped') return '同一交付还有任务未完成或异常，先交回本任务'
        if (r.state === 'running' || r.state === 'pending' || r.state === 'notified') return '秘书复核中：已请秘书看证据判断，等秘书回复'
        if (r.state === 'failed') return '复核通知没送到秘书，待你验收'
        if (r.state === 'accepted' || r.state === 'accept') return '秘书已验收并收尾：' + (r.summary || '')
        if (r.state === 'advise') return '秘书拿不准，带建议等你定：' + (r.summary || '')
        if (r.state === 'rework') return '建议返工，已回原 Worker：' + (r.verdict?.reworkItems || []).join('；')
        return '复核跳过，待你验收'
      }
      const taskCard = (t) => {
        const running = t.state === 'doing' && t.flag === 'run'
        const line = taskActionLine(t)
        return h('button', { key: t.id, type: 'button', className: 'dspa-task', 'aria-pressed': t.id === selectedTask ? 'true' : 'false', onClick: () => { setSelectedTask(t.id); setExpandedTask(t.id) } },
          h('div', { className: 'dspa-task-head' }, running ? h('i', { className: 'dspa-dot', 'aria-hidden': 'true' }) : null, h('h4', null, t.title)),
          h('div', { className: 'dspa-task-meta' }, h('span', { className: 'dspa-task-state' }, line || t.sub || ''), h('span', { className: 'dspa-badge ' + badgeOf(t) }, taskLabelOf(t))),
          reviewLineOf(t) ? h('div', { className: 'dspa-hint', style: { fontSize: '12px', marginTop: '2px' } }, reviewLineOf(t)) : null,
          resumeLabelOf(t) ? h('div', { className: 'dspa-hint', style: { fontSize: '12px', marginTop: '2px' } }, resumeLabelOf(t)) : null)
      }

      const consultationsView = () => {
        const list = (state.consultations || []).slice().sort((a, b) => {
          if ((a.status === 'active') !== (b.status === 'active')) return a.status === 'active' ? -1 : 1
          return (b.startedAt || b.createdAt || 0) - (a.startedAt || a.createdAt || 0)
        })
        const fmtDT = (ts) => { if (!ts) return ''; const d = new Date(ts); return (d.getMonth() + 1) + '-' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) }
        const endConsult = (c) => {
          if (typeof window !== 'undefined' && !window.confirm('确认结束「' + c.topic + '」这次' + consultLabelOf(c.specialty) + '吗？结束后回执会交给人生搭子。')) return
          run('consultEnd', { id: c.id }).then((r) => { if (r) showToast(r.pendingNotice ? '咨询已结束，但回执还没送到人生搭子；恢复后会自动补发' : '咨询已结束，回执已交给人生搭子') })
        }
        const go = (c) => { if (!openNativeSession(c.sessionId)) showToast('暂时无法直接跳转，请在左侧会话列表里找到这场咨询') }
        return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '咨询'), h('p', null, '和秘书约的专业咨询：进行中的可以回去继续，结束后的回执留在这里')),
          h('div', { className: 'dspa-brief-lead', style: { marginBottom: '14px' } },
            h('h3', null, '想约一场咨询？'),
            h('p', null, '回到对话里说“我想做心理咨询”，人生搭子会帮你约好顾问并建好会话。目前只支持心理咨询；聊完在会话顶部点「结束咨询」，或直接说结束。')),
          !list.length
            ? h('div', { className: 'dspa-card compact' }, h('p', { style: { margin: 0, color: 'var(--p-muted)' } }, '还没有咨询记录。在对话里说“我想做个心理咨询”，人生搭子会帮你约好。'))
            : h('div', { className: 'dspa-stack' }, list.map((c) => {
              const last = (c.minutes || [])[(c.minutes || []).length - 1]
              return h('div', { key: c.id, className: 'dspa-card compact' },
                h('div', { className: 'dspa-ask-top' },
                  h('span', { className: 'dspa-eyebrow' }, consultLabelOf(c.specialty) + ' · ' + (c.status === 'active' ? '进行中' : '已结束')),
                  h('span', { className: 'dspa-ask-due' }, fmtDT(c.startedAt || c.createdAt) + (c.endedAt ? ' – ' + fmtDT(c.endedAt) : ''))),
                h('h3', null, c.topic || consultLabelOf(c.specialty)),
                last ? h('p', { className: 'rec-line' }, '回执：' + String(last.text || '')) : null,
                c.status === 'ended' && c.notifiedAt == null ? h('p', { className: 'dspa-hint' }, '回执还没送到人生搭子；恢复后会自动补发。') : null,
                h('div', { className: 'dspa-actions' },
                  c.status === 'ended' && c.notifiedAt == null ? h('button', { type: 'button', className: 'dspa-btn small', onClick: () => run('consultNoticeRetry', {}, '已重试补发咨询回执') }, '立即补发') : null,
                  c.status === 'active'
                    ? h('button', { type: 'button', className: 'dspa-btn primary small', onClick: () => go(c) }, '继续咨询')
                    : h('button', { type: 'button', className: 'dspa-btn small', onClick: () => go(c) }, '打开原会话'),
                  c.status === 'active' ? h('button', { type: 'button', className: 'dspa-btn small', onClick: () => endConsult(c) }, '结束咨询') : null))
            })))
      }

      const detailPane = (t, stateLabel, acts, inModal = false) => ((() => {
                const isExpanded = inModal || expandedTask === t.id
                const toggleExpand = () => setExpandedTask(isExpanded ? '' : t.id)
                const prog = taskStepsOf(t)
                const actionLine = taskActionLine(t)
                const review = t.review || {}
                const openStatusRail = () => { try { const right = ctxRef.current && typeof ctxRef.current.get === 'function' ? ctxRef.current.get('sidebarRight') : null; if (right && typeof right.openTab === 'function') right.openTab(STATUS_KIND) } catch (error) { /* optional */ } }
                const pendingApprovalsOfTask = (state.approvals || []).filter(a => a && a.state === 'pending' && !isExpiredOf(state, a) && (a.taskId === t.id || a.execTaskId === t.id || (a.boundTitle && (a.boundTitle === t.title || t.title.includes(a.boundTitle) || a.boundTitle.includes(t.title)))))
                const openHumanKids = (state.tasks || []).filter(x => x && x.owner === 'human' && x.status === 'open' && x.parentTaskId === t.id)
                const linkedDecisions = (state.decisions || []).filter(d => d && d.taskId === t.id && (d.status === 'open' || d.status === 'parked') && !openHumanKids.some(k => k.decisionId === d.id))
                const needs = []
                if (t.owner === 'human') { if ((t.status === 'open' || t.status === undefined) && t.state !== 'done') needs.push({ kind: 'human', task: t }) }
                else {
                  if (t.state === 'doing' && t.flag === 'done') needs.push({ kind: 'verify', task: t })
                  for (const a of pendingApprovalsOfTask) needs.push({ kind: 'approval', approval: a })
                  for (const ht of openHumanKids) needs.push({ kind: 'human', task: ht })
                  for (const d of linkedDecisions) needs.push({ kind: 'decision', decision: d })
                  if (!needs.length && t.flagText === '等你' && t.waiting && t.waiting.on === 'human') needs.push({ kind: 'waiting', task: t })
                }
                const optionButtons = (options, recommend, onPick) => h('div', { className: 'dspa-actions' }, (options && options.length ? options : [{ value: 'ok', label: '知道了' }]).map(o => h('button', { key: o.value, type: 'button', disabled: !!busy, className: 'dspa-btn small' + (o.value === recommend ? ' primary' : ''), onClick: () => onPick(o) }, o.label)))
                const needItems = needs.map((n, i) => {
                  if (n.kind === 'human') {
                    const ht = n.task
                    return h('div', { key: 'need-h' + i, className: 'dspa-need-item' },
                      h('p', null, h('strong', null, ht.title || '需要你决定')),
                      ht.detail && ht.detail !== ht.title ? h('p', { className: 'dspa-need-sub' }, ht.detail) : null,
                      ht.reason ? h('p', { className: 'dspa-hint', style: { margin: '2px 0 4px' } }, '理由：' + ht.reason) : null,
                      (() => { const isSuggestion = ht.kind === 'suggestion'; const opts = isSuggestion ? suggestionVisibleOptions(ht) : ht.options; const rec = isSuggestion ? pickRecommendOf(ht.recommend, opts) : ht.recommend; return optionButtons(opts, rec, (o) => run('humanAnswer', { id: ht.id, value: o.value }, '已回复：' + o.label)) })(),
                      ht.kind === 'suggestion' ? h('div', { className: 'dspa-actions' }, h('button', { type: 'button', disabled: !!busy, className: 'dspa-btn small dspa-suggest-dismiss', title: '收起这张卡，不发消息，也不记为拒绝', onClick: () => run('humanTaskDismiss', { id: ht.id }, '已收起') }, '收起')) : null)
                  }
                  if (n.kind === 'decision') {
                    const d = n.decision
                    return h('div', { key: 'need-d' + i, className: 'dspa-need-item' },
                      h('p', null, h('strong', null, d.title || '需要你决定')),
                      d.desc && d.desc !== d.title ? h('p', { className: 'dspa-need-sub' }, d.desc) : null,
                      optionButtons(d.options, d.recommend, (o) => run('decide', { id: d.id, value: o.value }, '已回复：' + o.label)))
                  }
                  if (n.kind === 'approval') {
                    const a = n.approval
                    return h('div', { key: 'need-a' + i, className: 'dspa-need-item' },
                      h('p', null, '待审批：' + (a.title || '这个动作')),
                      a.reason ? h('p', { className: 'dspa-need-sub' }, a.reason) : null,
                      h('div', { className: 'dspa-actions' },
                        h('button', { type: 'button', className: 'dspa-btn primary small', onClick: () => switchTab('approvals') }, '查看并批准'),
                        h('button', { type: 'button', disabled: !!busy, className: 'dspa-btn small', onClick: () => run('reject', { id: a.id }, '已驳回') }, '驳回')))
                  }
                  if (n.kind === 'verify') {
                    return h('div', { key: 'need-v' + i, className: 'dspa-need-item' },
                      h('p', null, '做完了，等你验收。'),
                      h('div', { className: 'dspa-actions' }, h('button', { type: 'button', className: 'dspa-btn primary small', onClick: () => accept(t) }, acceptBtnText(t))),
                      h('form', { className: 'dspa-feedback', onSubmit: async (e) => { e.preventDefault(); const el = e.currentTarget.querySelector('input'); const v = (el.value || '').trim(); if (!v) return; const r = await run('taskFeedback', { id: t.id, text: v }, '已把反馈发给 Worker，它会继续改'); if (r) el.value = '' } },
                        h('input', { type: 'text', placeholder: '不满意？写一句反馈让 Worker 继续改…', 'aria-label': '给 Worker 的反馈' }),
                        h('button', { type: 'submit', className: 'dspa-btn small' }, '让 Worker 改')))
                  }
                  return h('div', { key: 'need-w' + i, className: 'dspa-need-item' },
                    h('p', null, '这件事在等你处理。'),
                    h('div', { className: 'dspa-actions' }, h('button', { type: 'button', className: 'dspa-btn small', onClick: openStatusRail }, '打开状态屏')))
                })
                const stageNow = Date.now()
                const stageAge = taskProgressAgeOf(t, stageNow)
                const stageLong = isTaskLongRunning(t, stageNow)
                const stageBox = h('div', { className: 'dspa-stage-box' },
                  h('div', { className: 'dspa-stage-head' }, h('strong', null, prog.kind === 'progress' ? '最近进度' : '阶段进度'), prog.total ? h('span', { className: 'dspa-stage-count' }, '第 ' + prog.current + ' 步 / 共 ' + prog.total + ' 步') : null),
                  (stageAge || stageLong || taskHandoffNoteOf(t, stageNow)) ? h('div', { className: 'dspa-stage-meta' },
                    stageAge ? h('span', { className: stageLong ? 'is-long' : '', 'data-detail-progress-age': '1', title: '最近一次进度更新的时间' }, stageAge) : null,
                    stageLong ? h('span', { className: 'dspa-long-tag', 'data-detail-long-run': '1', title: '已运行超过 30 分钟，仍在进行中' }, '已较久') : null,
                    taskHandoffNoteOf(t, stageNow) ? h('span', { className: 'dspa-verify-wait' + (taskWaitLongOf(t, stageNow) ? ' is-long' : ''), 'data-detail-handoff-wait': '1' }, taskHandoffNoteOf(t, stageNow)) : null) : null,
                  prog.total ? h('ol', { className: 'dspa-stage-list' }, prog.steps.map((s, i) => h('li', { key: i, className: 'dspa-stage-item ' + s.state },
                    h('span', { className: 'dspa-stage-mark', 'aria-hidden': 'true' }, s.state === 'done' ? '✓' : s.state === 'doing' ? '●' : '○'),
                    h('span', null, s.text),
                    h('span', { className: 'dspa-stage-state' }, s.state === 'done' ? '已完成' : s.state === 'doing' ? (t.state === 'doing' && t.flag === 'run' && t.flagText === '运行中' ? '进行中' : '停在这一步') : '未开始')))) : h('p', { className: 'dspa-hint', style: { margin: '0' } }, t.owner === 'human' ? '这是派给你的任务，暂时没有阶段进度。' : prog.done ? '没有留下的步骤记录。' : 'Worker 还没上报阶段进度' + (t.sub ? '：' + t.sub : '')),
                  prog.kind === 'progress' ? h('p', { className: 'dspa-hint dspa-stage-more' }, '这次没有分阶段记录，先按最近动作展示。') : null,
                  prog.kind === 'steps' && t.stepNote ? h('p', { className: 'dspa-hint dspa-stage-more' }, '当前：' + t.stepNote) : null)
                const rawDetails = h('details', { className: 'dspa-detail-raw' },
                  h('summary', null, '任务说明与原始日志'),
                  t.goal ? h('p', { style: { fontSize: '13px', lineHeight: 1.7, margin: '4px 0 8px' } }, h('strong', null, '目标：'), t.goal) : null,
                  t.plan ? h('div', { style: { margin: '4px 0 8px' } }, h('span', { className: 'dspa-eyebrow' }, '讨论定下的方案'), h('p', { style: { fontSize: '13px', lineHeight: 1.8, margin: '4px 0 0', whiteSpace: 'pre-wrap' } }, t.plan)) : null,
                  (t.writeScopeWaitFor || t.queueBlockedBy) ? h('p', { style: { fontSize: '13px', lineHeight: 1.75, margin: '4px 0 8px', overflowWrap: 'anywhere' } }, h('strong', null, '排队等待：'), '等任务 ' + String(t.writeScopeWaitFor || t.queueBlockedBy) + (t.sub ? '（' + t.sub + '）' : '')) : null,
                  (t.card && typeof t.card === 'object') ? h('div', { style: { margin: '4px 0 8px' } }, h('span', { className: 'dspa-eyebrow' }, '任务卡（用户确认过）'), [['what', '要做什么'], ['problem', '要解决什么'], ['definitionOfDone', '怎么算做完'], ['boundary', '不做什么 / 边界'], ['verification', '怎么验证'], ['decisions', '需要你定的'], ['assumptions', '默认假设']].filter(([k]) => String(t.card[k] || '').trim()).map(([k, label]) => h('p', { key: k, style: { fontSize: '13px', lineHeight: 1.75, margin: '4px 0 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, h('strong', null, label + '：'), String(t.card[k])))) : null,
                  t.detail ? h('p', { className: 'detail-desc', style: { fontSize: '13px', lineHeight: 1.75 } }, t.detail) : null,
                  t.source && t.source.ref ? h('p', { className: 'dspa-hint', style: { margin: '0 0 6px' } }, '来自讨论会话：' + t.source.ref) : null,
                  t.evidence && t.evidence !== '证据：无' ? h('p', { className: 'dspa-hint', style: { margin: '0 0 6px' } }, '依据：' + t.evidence.replace(/^证据：/, '')) : null,
                  (t.progress && t.progress.length) ? h('div', { style: { marginTop: '8px' } }, h('span', { className: 'dspa-eyebrow' }, '原始执行日志'), t.progress.slice().reverse().map((p, i) => h('p', { key: i, className: 'dspa-hint', style: { fontSize: '12px', margin: '3px 0 0', overflowWrap: 'anywhere' } }, (new Date(p.at).getHours() < 10 ? '0' : '') + new Date(p.at).getHours() + ':' + (new Date(p.at).getMinutes() < 10 ? '0' : '') + new Date(p.at).getMinutes() + ' · ' + p.text))) : null,
                  t.autoAnswers && t.autoAnswers.length ? h('div', { style: { marginTop: '8px' } }, h('span', { className: 'dspa-eyebrow' }, '秘书代你回答过的问题'), t.autoAnswers.map((a, i) => h('p', { key: i, style: { fontSize: '12px', lineHeight: 1.7, margin: '4px 0 0' } }, '问：' + a.question.replace(/\n/g, ' ') + ' → 答：' + (a.answers || []).map(x => (x.selected || []).join('、') || x.custom || '').join('；') + (a.why ? '（' + a.why + '）' : '')))) : null,
                  t.retries ? h('p', { className: 'dspa-hint', style: { margin: '6px 0 0' } }, '这个任务 Worker 自动重试过 ' + t.retries + ' 次（第一次报错会先自己再试一次）。') : null,
                  t.retro ? h('div', { style: { marginTop: '8px' } }, h('span', { className: 'dspa-eyebrow' }, '复盘'), t.retro.error ? h('p', { className: 'dspa-hint' }, '复盘没跑成：' + t.retro.error + '（可点下面再跑一次）') : null, (!t.retro.findings || !t.retro.findings.length) ? h('p', { style: { fontSize: '13px', margin: '4px 0 0' } }, '这次没有发现值得改的点。') : t.retro.findings.map((f, i) => h('div', { key: i, style: { marginTop: '6px', fontSize: '13px', lineHeight: 1.7 } }, h('strong', null, f.dimension + ' · ' + f.type + '：'), f.suggestion, f.evidence ? h('div', { className: 'dspa-hint', style: { fontSize: '12px' } }, '依据：' + f.evidence) : null))) : null,
                  (t.learning && t.learning.length) ? h('div', { style: { marginTop: '8px' } }, h('span', { className: 'dspa-eyebrow' }, '学到的'), t.learning.map((l, i) => h('p', { key: i, style: { fontSize: '12px', margin: '4px 0 0' } }, (l.applied ? '已自动应用' : '已派任务等你确认') + '：' + l.target + (l.ref ? ' · ' + l.ref : ''), (l.applied && l.name) ? h('button', { type: 'button', className: 'dspa-btn small', style: { marginLeft: '6px' }, onClick: () => run('revertLearning', { name: l.name }, '已回退') }, '回退') : null))) : null,
                  t.approvalId ? h('p', { className: 'dspa-hint', style: { margin: '6px 0 0' } }, '这个任务在执行你批准的审批，结果会回写到审批页。') : null)
                const projectCard = (() => {
                  const pst = t.streamId ? streams.find(x => x.id === t.streamId) : null
                  if (!pst) return null
                  const pb = briefOf(pst)
                  const open = !!projectCardOpen[t.id]
                  const move = async (e) => { await run('taskSetStream', { id: t.id, streamId: e.target.value, by: 'user' }, e.target.value ? '已改归属' : '已设为不挂项目') }
                  return h('div', { className: 'dspa-project-card dspa-card compact', style: { margin: '0 0 12px', background: 'var(--p-surface2)' } },
                    h('div', { className: 'dspa-project-card-head' }, h('strong', null, '所属项目 · ' + pst.title), h('button', { type: 'button', className: 'dspa-btn small', onClick: () => setProjectCardOpen((prev) => ({ ...prev, [t.id]: !prev[t.id] })) }, open ? '收起项目卡' : '看项目卡')),
                    h('p', { className: 'dspa-project-card-line' }, h('strong', null, '目标：'), pb.goal || '（还没定）'),
                    open ? h('div', { className: 'dspa-project-card-body' },
                      pb.decisions.length ? h('div', null, h('span', { className: 'dspa-eyebrow' }, '最近已定结论'), pb.decisions.slice(-4).map((x, i) => h('p', { key: 'pd' + i, className: 'dspa-project-card-item' }, x.text + (x.source ? '（' + x.source + '）' : '')))) : null,
                      (pb.links && pb.links.files || []).length ? h('p', { className: 'dspa-project-card-line' }, h('strong', null, '相关文件：'), pb.links.files.slice(-4).join('、')) : null) : null,
                    h('div', { className: 'dspa-project-move' }, h('span', { className: 'dspa-hint' }, '改归属：'), h('select', { value: pst.id, 'aria-label': '改任务归属项目', onChange: move }, h('option', { value: '' }, '不挂项目'), streams.map((x) => h('option', { key: x.id, value: x.id }, x.title)))))
                })()
                const secondaryActs = h('div', { className: 'dspa-secondary' },
                  acts,
                  (t.owner !== 'human' && (t.state === 'done' || t.state === 'shelved')) ? h('button', { type: 'button', className: 'dspa-btn small', onClick: () => run('retroRun', { id: t.id }, '已重新复盘') }, t.retro ? '重新复盘' : '复盘') : null,
                  t.sessionId ? h('button', { type: 'button', className: 'dspa-btn small', onClick: () => openSession(t.sessionId) }, '打开执行这个任务的会话') : null)
                return h(React.Fragment, null,
                  h('div', { className: 'dspa-detail-summary' },
                    h('i', { className: taskDotClass(t), 'aria-hidden': 'true' }),
                    h('div', { className: 'dspa-detail-summary-main' },
                      h('div', { className: 'dspa-detail-summary-title' }, t.title),
                      h('p', { className: 'dspa-detail-summary-action' }, taskLifecycleOf(t).note || actionLine || stateLabel),
                      t.state !== 'doing' || t.flag !== 'run' ? h('span', { className: 'dspa-badge ' + badgeOf(t), style: { display: 'inline-block', marginTop: '4px' } }, taskLabelOf(t) || stateLabel) : null),
                    inModal ? null : h('button', { type: 'button', className: 'dspa-detail-toggle', 'aria-expanded': isExpanded ? 'true' : 'false', onClick: toggleExpand }, isExpanded ? '收起' : '展开详情')),
                  isExpanded ? h('div', { className: 'dspa-detail-body' },
                    t.error ? h('div', { className: 'dspa-card compact', style: { margin: '0 0 12px', background: '#fff4ef', borderColor: '#e8a08a' } },
                      h('span', { className: 'dspa-eyebrow' }, '出问题了'),
                      h('p', { style: { fontSize: '13px', lineHeight: 1.7, margin: '4px 0 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, t.error),
                      h('p', { className: 'dspa-hint', style: { margin: '6px 0 0' } }, '可以点下方「重新执行」让 Worker 重做，或打开它的会话看看卡在哪。')) : null,
                    stageBox,
                    review.mergeCheck ? h('div', { className: 'dspa-card compact', style: { margin: '0 0 12px', background: 'var(--p-surface2)' } },
                      h('span', { className: 'dspa-eyebrow' }, '交付合并检查'),
                      h('p', { style: { fontSize: '13px', lineHeight: 1.7, margin: '4px 0 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, review.mergeCheck)) : null,
                    review.state && !['running', 'pending', 'notified', 'checking'].includes(review.state) ? h('div', { className: 'dspa-card compact', style: { margin: '0 0 12px', background: 'var(--p-surface2)' } },
                      h('span', { className: 'dspa-eyebrow' }, reviewLineOf(t) || '秘书复核'),
                      review.verdict?.summary ? h('p', { style: { fontSize: '13px', lineHeight: 1.7, margin: '4px 0 0' } }, review.verdict.summary) : null,
                      review.confidence ? h('p', { className: 'dspa-hint', style: { margin: '4px 0 0' } }, '置信度：' + review.confidence + ' · 风险：' + (review.risk || '') + ' · 复核 id：' + (review.id || '')) : null,
                      (review.verdict?.evidence || []).length ? h('p', { className: 'dspa-hint', style: { margin: '4px 0 0' } }, '判定依据：' + review.verdict.evidence.join('；')) : null,
                      (review.verdict?.reworkItems || []).length ? h('p', { className: 'dspa-hint', style: { margin: '4px 0 0' } }, '返工点：' + review.verdict.reworkItems.join('；')) : null,
                      review.verdict?.nextSuggestion ? h('p', { className: 'dspa-hint', style: { margin: '4px 0 0' } }, '下一步建议：' + review.verdict.nextSuggestion) : null) : null,
                    t.report ? (() => {
                      const rs = reportSectionsOf(t.report)
                      const bodyStyle = { fontSize: '13px', lineHeight: 1.7, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }
                      return h('div', { className: 'dspa-card compact', style: { margin: '0 0 12px', background: 'var(--p-surface2)' } },
                        h('span', { className: 'dspa-eyebrow' }, 'Worker 汇报'),
                        rs.main.length ? h('div', { key: 'main' }, rs.main.map((it, i) => reportSectionLine(it, 'm' + i, { ...bodyStyle, margin: '4px 0 0' }))) : null,
                        rs.checks.length ? h('div', { key: 'checks', style: { margin: '8px 0 0' } },
                          h('span', { className: 'dspa-eyebrow' }, '原要求核对'),
                          rs.checks.map((it, i) => reportSectionLine(it, 'c' + i, bodyStyle))) : null,
                        rs.inScope.length ? h('div', { key: 'in-scope', style: { margin: '8px 0 0' } },
                          h('span', { className: 'dspa-eyebrow' }, '本次要求内改动'),
                          rs.inScope.map((it, i) => reportSectionLine(it, 's' + i, bodyStyle))) : null,
                        rs.incidental.length ? h('div', { key: 'incidental', style: { margin: '8px 0 0' } },
                          h('span', { className: 'dspa-eyebrow' }, '顺手发现并修的问题'),
                          rs.incidental.map((it, i) => reportSectionLine(it, 'i' + i, bodyStyle))) : null)
                    })() : null,
                    resumeLabelOf(t) ? h('p', { className: 'dspa-hint', style: { margin: '0 0 8px' } }, resumeLabelOf(t) + (t.resilience && t.resilience.lastResumedAt ? '（' + new Date(t.resilience.lastResumedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + '）' : '') + (t.resilience && t.resilience.maxAutoResumes ? ' · 同一任务最多自动续跑 ' + t.resilience.maxAutoResumes + ' 次' : '')) : null,
                    t.state === 'doing' && t.flagText !== '等外部' ? h('button', { type: 'button', className: 'dspa-link-btn', onClick: () => setWaitForm(waitForm.id === t.id ? { id: '', text: '', at: '' } : { id: t.id, text: t.waitFor || '', at: '' }) }, waitForm.id === t.id ? '收起' : '在等外部？设个提醒') : null,
                    waitForm.id === t.id ? h('form', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', margin: '0 0 10px' }, onSubmit: async (e) => { e.preventDefault(); const at = waitForm.at ? new Date(waitForm.at).getTime() : 0; if (!waitForm.text.trim()) return; await run('setWait', { id: t.id, waitFor: waitForm.text.trim(), waitAt: at }, at ? '到点会在状态屏提醒你复查' : '已记下在等什么'); setWaitForm({ id: '', text: '', at: '' }) } },
                      h('input', { type: 'text', value: waitForm.text, placeholder: '在等什么，如等环境恢复、等评审回复', 'aria-label': '在等什么', onChange: (e) => setWaitForm({ ...waitForm, text: e.target.value }), style: { flex: '1 1 180px', minWidth: 0 } }),
                      h(DateTimeField, { label: '复查时间', value: waitForm.at, onChange: (v) => setWaitForm({ ...waitForm, at: v }) }),
                      h('button', { type: 'submit', className: 'dspa-btn primary small' }, '记下并在到点时提醒'),
                      h('button', { type: 'button', className: 'dspa-btn small', onClick: () => setWaitForm({ id: '', text: '', at: '' }) }, '取消')) : null,
                    t.flagText === '等外部' ? h('p', { className: 'dspa-hint', style: { margin: '0 0 8px' } }, '在等：' + (t.waitFor || '外部条件') + '。' + (t.waitAt ? '到 ' + new Date(t.waitAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' 会在状态屏提醒你复查。' : '没设复查时间。')) : null,
                    t.flagText === '到点复查' ? h('div', { className: 'dspa-actions', style: { margin: '0 0 10px' } },
                      h('button', { type: 'button', className: 'dspa-btn primary small', onClick: () => run('waitContinue', { id: t.id }, '已让 Worker 继续') }, '继续执行'),
                      h('button', { type: 'button', className: 'dspa-btn small', onClick: () => run('setWait', { id: t.id, waitFor: t.waitFor || '外部条件', waitAt: Date.now() + 24 * 3600 * 1000 }, '好，明天再提醒') }, '延后一天'),
                      h('button', { type: 'button', className: 'dspa-btn small', onClick: () => run('shelveTask', { id: t.id }, '已搁置') }, '先搁置')) : null,
                    secondaryActs,
                    t.sessionId ? h('p', { className: 'dspa-hint', style: { margin: '0 0 8px' } }, '打开会话能看到 Worker 的全部过程与工具调用。') : null,
                    projectCard,
                    rawDetails,
                    h('div', { className: 'dspa-need' },
                      h('div', { className: 'dspa-need-title' }, '需要你做的'),
                      needs.length ? needItems : h('p', { className: 'dspa-need-idle' }, '暂时不用你做什么')))
                  : null)
              })())

      const fmtTaskWhen = (ts) => { const ms = Number(ts) || 0; if (!ms) return ''; const d = new Date(ms); const now = new Date(); const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate(); return (sameDay ? '今天 ' : ((d.getMonth() + 1) + '月' + d.getDate() + '日 ')) + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) }
      const taskStreamLabelOf = (t) => { if (!t) return ''; const st = streams.find(x => x.id === t.streamId); return (st && st.title) || t.streamTitle || '' }
      const taskWhenOf = (t) => Number(t && (t.updatedAt || t.createdAt)) || 0
      const taskWaitingKindOf = (t) => {
        if (!t) return ''
        if (t.owner === 'human') { if ((t.status === 'open' || t.status === undefined) && t.state !== 'done') return 'wait'; return '' }
        if (t.state === 'doing' && t.flag === 'done') return 'verify'
        if (stalledOf({ tasks: [t] }).length) return 'stuck'
        if (t.state === 'doing' && t.flag === 'run') return 'doing'
        if (taskAcceptedOf(t) && !taskEffectiveOf(t)) return 'effect'
        if (t.state === 'done') return 'done'
        return ''
      }
      const taskStuckReasonOf = (t) => String(t && (t.error || t.sub || t.flagText) || 'Worker 没能正常做完').replace(/\s+/g, ' ').trim()
      const loadDoneTasks = async () => {
        setDoneLoading(true); setDoneError('')
        try {
          const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'doneTasks' }) })
          const body = await res.json()
          if (!body || body.ok === false || !Array.isArray(body.today)) throw new Error((body && body.error) || '读不到最近完成的任务')
          setDoneData(normalizeDoneGroups(body))
        } catch (err) {
          if (state && Array.isArray(state.tasks)) setDoneData(localDoneGroups(state))
          else setDoneError(String((err && err.message) || err))
        } finally { setDoneLoading(false) }
      }
      const toggleDoneComment = (id) => {
        setDoneOpenIds(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
      }
      const openDoneArtifact = async (row, artifact) => {
        setDoneArtifactView({ rowId: row.id, loading: true, title: artifact.label, text: '', items: [], error: '' })
        try {
          const body = await api('doneArtifact', { id: row.id, path: artifact.path, label: artifact.label })
          setDoneArtifactView({ rowId: row.id, loading: false, title: body.title || artifact.label, text: body.text || '', items: Array.isArray(body.items) ? body.items : [], error: '' })
        } catch (err) { setDoneArtifactView({ rowId: row.id, loading: false, title: artifact.label, text: '', items: [], error: String((err && err.message) || err) }) }
      }
      const doneArtifactPanel = (row) => {
        const view = doneArtifactView && doneArtifactView.rowId === row.id ? doneArtifactView : null
        if (!view) return null
        return h('div', { className: 'dspa-done-artifact-view', role: 'region', 'aria-label': '产物位置' },
          h('button', { type: 'button', 'aria-label': '关闭原始交付说明', onClick: (e) => { e.stopPropagation(); setDoneArtifactView(null) } }, '关闭'),
          ' ',
          view.loading ? '正在打开…' : null,
          view.error ? '没打开：' + view.error : null,
          view.text || null,
          (view.items || []).map(x => h('button', { key: x.path, type: 'button', onClick: (e) => { e.stopPropagation(); void openDoneArtifact(row, { label: x.name, path: x.path }) } }, x.name)))
      }
      const submitDispatch = async () => {
        const title = dispatchForm.title.trim(); const detail = dispatchForm.detail.trim()
        if (!title) { showToast('先写一句要办什么'); return }
        setDispatchBusy(true)
        try {
          const r0 = await api('ingest', { source: 'user', title, detail: detail || title, mode: 'todo', ...(dispatchForm.projectId ? { projectId: dispatchForm.projectId } : {}) })
          setDispatchOpen(false); setDispatchForm({ title: '', detail: '', projectId: '' })
          if (r0 && r0.task && r0.task.id) setSelectedTask(r0.task.id)
          showToast(dispatchForm.projectId ? '已派一件事，归入所选项目，放入待办' : '已派一件事，放入待办')
        } catch (error) { showToast('没派成功：' + (error.message || String(error))) } finally { setDispatchBusy(false) }
      }
      const tasksView = () => {
        const all = Array.isArray(state.tasks) ? state.tasks : []
        const matchStream = (t) => taskFilter === 'all' || (taskFilter === 'none' ? !t.streamId : t.streamId === taskFilter)
        const q = taskQuery.trim().toLowerCase()
        const matchQuery = (t) => !q || [t.title, t.detail, t.goal, t.sub, t.error, t.stepNote, t.acceptNote, t.acceptComment, taskStreamLabelOf(t)].some(v => String(v || '').toLowerCase().includes(q))
        const statusGroups = {
          stuck: all.filter(t => t.owner !== 'human' && t.state === 'doing' && t.flag === 'wait' && t.flagText !== '等你' && t.flagText !== '等外部' && t.flagText !== '到点复查' && t.workerState !== 'queued' && matchStream(t) && matchQuery(t)),
          verify: all.filter(t => t.owner !== 'human' && t.state === 'doing' && t.flag === 'done' && matchStream(t) && matchQuery(t)),
          doing: all.filter(t => t.owner !== 'human' && t.state === 'doing' && t.flag === 'run' && matchStream(t) && matchQuery(t)),
          effect: all.filter(t => taskAcceptedOf(t) && !taskEffectiveOf(t) && matchStream(t) && matchQuery(t)),
        }
        // wait: apply both stream and query uniformly
        statusGroups.wait = all.filter(t => ((t.owner === 'human' && (t.status === 'open' || t.status === undefined) && t.state !== 'done') || (t.state === 'doing' && t.flag === 'wait' && (t.owner === 'human' || t.flagText === '等你'))) && matchStream(t) && matchQuery(t))
        const todo = all.filter(t => t.state === 'todo' && matchStream(t) && matchQuery(t))
        const queued = all.filter(t => t && t.owner !== 'human' && t.state === 'doing' && t.flag === 'wait' && t.workerState === 'queued' && matchStream(t) && matchQuery(t))
        const shelved = all.filter(t => t.state === 'shelved' && matchStream(t) && matchQuery(t))
        const rawDone = all.filter(t => doneTaskAdmissibleOf(state, t) && matchStream(t) && matchQuery(t)).sort((a, b) => (Number(b.effectiveAt) || Number(b.acceptedAt) || Number(b.updatedAt) || Number(b.createdAt) || 0) - (Number(a.effectiveAt) || Number(a.acceptedAt) || Number(a.updatedAt) || Number(a.createdAt) || 0))
        const doneFromServer = doneData ? [...normalizeDoneGroups(doneData).today, ...doneData.earlier].map((row) => ({ row, t: all.find(x => x.id === row.id) || { id: row.id, title: row.title, streamTitle: '' } })) : null
        const doneRows = doneFromServer || rawDone.map(t => ({ t, row: doneRowOf(t, doneTimeOf(t), state) }))
        const t = all.find(x => x.id === (taskModal || selectedTask)) || (taskModal ? all.find(x => x.id === taskModal) : null) || statusGroups.verify[0] || statusGroups.stuck[0] || todo[0] || statusGroups.doing[0] || all[0]
        const stateLabel = !t ? '' : t.state === 'done' ? '已完成' : t.state === 'todo' ? '待办' : t.state === 'shelved' ? '已搁置' : '进行中'
        const acts = []
        if (t) {
          if (t.state === 'todo') acts.push(h('button', { key: 'start', type: 'button', className: 'dspa-btn primary small', onClick: () => run('startTask', { id: t.id }, '已开始') }, '开始'))
          if (t.state === 'doing') {
            if (t.flag === 'done') acts.push(h('button', { key: 'accept', type: 'button', className: 'dspa-btn primary small', onClick: () => accept(t) }, acceptBtnText(t)))
            acts.push(h('button', { key: 'rerun', type: 'button', className: 'dspa-btn small', onClick: () => run('rerunTask', { id: t.id }, '已重新执行') }, '重新执行'))
            if (t.flag === 'wait' && t.flagText !== '等你') acts.push(h('button', { key: 'shelve', type: 'button', className: 'dspa-btn small', onClick: () => run('shelveTask', { id: t.id }, '已搁置，先放一放') }, '先搁置'))
          }
          if (t.state === 'shelved') {
            if (t.owner === 'human') acts.push(h('button', { key: 'restore', type: 'button', className: 'dspa-btn primary small', onClick: () => run('humanTaskRestore', { id: t.id }, '已恢复，回到等你处理') }, '恢复待处理'))
            else acts.push(h('button', { key: 'rerun', type: 'button', className: 'dspa-btn primary small', onClick: () => run('rerunTask', { id: t.id }, '已重新执行') }, '重新执行'))
          }
          if (t.state === 'done') acts.push(h('button', { key: 'reopen', type: 'button', className: 'dspa-btn small', onClick: () => run('reopenTask', { id: t.id }, '已重新打开') }, '重新打开'))
          if (t.review?.state === 'accepted' && t.acceptedBy === 'secretary') acts.push(h('button', { key: 'review-reject', type: 'button', className: 'dspa-btn small', onClick: () => { if (typeof window !== 'undefined' && !window.confirm('驳回这次收尾，并要求同标题任务以后先问你？')) return; run('reviewReject', { id: t.id, reason: '你要求这类任务以后先问你' }, '已驳回收尾，同类任务以后会先问你') } }, '以后这类先问我'))
        }
        const todayCount = doneRows.filter(({ row }) => { const d = new Date(Number(row.doneAt) || 0); const n = new Date(); return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate() }).length
        const totalToday = (doneData ? doneData.today.length : todayCount)
        const openTaskModal = (id) => { setTaskModal(String(id)); setSelectedTask(String(id)); setExpandedTask(String(id)) }
        const closeTaskModal = () => setTaskModal('')
        const chipDefs = [ ['all', '全部', all.length], ['verify', '等你验收', statusGroups.verify.length], ['wait', '等你处理', statusGroups.wait.length], ['stuck', '卡住了', statusGroups.stuck.length], ['doing', 'AI 正在做', statusGroups.doing.length], ['effect', '等生效', statusGroups.effect.length], ['done', '已完成', doneFromServer ? (doneFromServer.length) : rawDone.length] ]
        const chipOk = (id) => taskStatusFilter === 'all' || taskStatusFilter === id
        const shown = { verify: taskStatusFilter === 'all' || taskStatusFilter === 'verify', wait: taskStatusFilter === 'all' || taskStatusFilter === 'wait', stuck: taskStatusFilter === 'all' || taskStatusFilter === 'stuck', doing: taskStatusFilter === 'all' || taskStatusFilter === 'doing', effect: taskStatusFilter === 'all' || taskStatusFilter === 'effect', done: taskStatusFilter === 'all' || taskStatusFilter === 'done' }
        const anyVisible = todo.length + queued.length + shelved.length + Object.keys(shown).reduce((n, k) => n + (shown[k] ? (k === 'done' ? doneRows.length : statusGroups[k].length) : 0), 0)
        const resetFilters = () => { setTaskStatusFilter('all'); setTaskQuery('') }
        const groupHead = (dotClass, title, count) => h('div', { className: 'dspa-wb-group-head' }, h('span', { className: 'dspa-eb-dot ' + dotClass, 'aria-hidden': 'true' }), h('h2', null, title), h('span', { className: 'dspa-wb-count' }, count))
        const dotFor = { verify: 'is-amber', wait: 'is-amber', stuck: 'is-red', doing: 'is-blue', effect: 'is-amber', done: 'is-gray' }
        const stuckCards = statusGroups.stuck.map((task) => h('div', { key: task.id, className: 'dspa-wb-card dspa-card' },
          h('div', { className: 'dspa-card-head' },
            h('h4', { className: 'dspa-card-title' }, task.title),
            h('details', { className: 'dspa-more-details' },
              h('summary', { 'aria-haspopup': 'true', 'aria-label': '更多操作', title: '更多操作' }, h('span', { className: 'dspa-chev', 'aria-hidden': 'true' }, '▾')),
              h('div', { className: 'dspa-more-menu' },
                h('button', { type: 'button', className: 'dspa-more-item', onClick: () => openTaskModal(task.id) }, '看详情'),
                h('button', { type: 'button', disabled: !!busy, className: 'dspa-more-item', onClick: () => run('shelveTask', { id: task.id }, '已搁置，先放一放') }, '先搁置')))),
          h('p', { className: 'dspa-card-desc' }, taskStuckReasonOf(task)),
          h('div', { className: 'dspa-tcard-foot' },
            h('div', { className: 'dspa-meta-line' }, taskStreamLabelOf(task) ? h('span', { className: 'dspa-meta-strong' }, taskStreamLabelOf(task)) : null, taskStreamLabelOf(task) && taskWhenOf(task) ? h('span', { className: 'dspa-meta-dot', 'aria-hidden': 'true' }, '·') : null, taskWhenOf(task) ? h('span', null, fmtTaskWhen(taskWhenOf(task))) : null),
            h('div', { className: 'dspa-actions' }, h('button', { type: 'button', disabled: !!busy, className: 'dspa-btn primary small', onClick: () => run('rerunTask', { id: task.id }, '已重新执行') }, '重新执行')))))
        const legacySuggestion = (x) => {
          const isSuggestion = x.kind === 'suggestion'
          const opts = isSuggestion ? suggestionVisibleOptions(x) : ((x.options && x.options.length) ? x.options : [{ value: 'ok', label: '知道了' }])
          const rec = isSuggestion ? pickRecommendOf(x.recommend, opts) : x.recommend
          return h('div', { key: x.id, className: 'dspa-wb-card dspa-card' },
            h('h4', { className: 'dspa-card-title' }, x.title),
            x.detail ? h('p', { className: 'dspa-card-desc is-clamp' }, x.detail) : null,
            h('div', { className: 'dspa-actions' },
              opts.map((o) => h('button', { key: o.value, type: 'button', disabled: !!busy, className: 'dspa-btn small' + (o.value === rec ? ' primary' : ''), onClick: () => run('humanAnswer', { id: x.id, value: o.value }, '已回复：' + o.label) }, o.label)),
              x.kind === 'suggestion' ? h('button', { key: 'dismiss', type: 'button', disabled: !!busy, className: 'dspa-btn small dspa-suggest-dismiss', title: '收起这张卡，不发消息，也不记为拒绝', onClick: () => run('humanTaskDismiss', { id: x.id }, '已收起') }, '收起') : null))
        }
        const humanWaitNodes = statusGroups.wait.filter(task => task.owner === 'human').map((task) => ({ key: task.id, node: renderSuggestionCard(task, { variant: 'workbench', disabled: !!busy, onPick: (o) => run('humanAnswer', { id: task.id, value: o.value }, '已回复：' + o.label), onDismiss: (x) => run('humanTaskDismiss', { id: x.id }, '已收起'), legacy: legacySuggestion }) }))
        const approvalNodes = (state.approvals || []).filter(a => a && a.state === 'pending' && !isExpiredOf(state, a)).map((a) => ({ key: a.id, node: h('div', { key: a.id, className: 'dspa-wb-card dspa-card' },
          h('div', { className: 'dspa-card-head' }, h('h4', { className: 'dspa-card-title' }, a.title)),
          h('p', { className: 'dspa-card-desc is-clamp' }, '会改变外部或他人可见状态，需要你点头' + (a.expires ? ' · ' + a.expires + ' 前有效' : '')),
          h('div', { className: 'dspa-actions' }, h('button', { type: 'button', disabled: !!busy, className: 'dspa-btn primary small', onClick: () => switchTab('approvals') }, '看内容并批准'), h('button', { type: 'button', disabled: !!busy, className: 'dspa-btn small', onClick: () => run('reject', { id: a.id }, '已驳回') }, '驳回'))) }))
        const plainWaitNodes = statusGroups.wait.filter(task => task.owner !== 'human').map((task) => ({ key: task.id, node: h('div', { key: task.id, className: 'dspa-wb-card dspa-card' },
          h('div', { className: 'dspa-card-head' }, h('h4', { className: 'dspa-card-title' }, task.title)),
          task.detail ? h('p', { className: 'dspa-card-desc is-clamp' }, task.detail) : null,
          h('div', { className: 'dspa-actions' }, h('button', { type: 'button', className: 'dspa-btn small', onClick: () => openTaskModal(task.id) }, '看详情'))) }))
        const suggestList = [ ...humanWaitNodes, ...approvalNodes, ...plainWaitNodes ]
        const verifyCards = verifyGroupsOf(statusGroups.verify).map((g) => h('div', { key: g.key, className: 'dspa-wb-verify' },
          h('div', { className: 'dspa-wb-verify-main' }, h('h4', null, g.lead.title), g.items.length > 1 ? h('p', { className: 'dspa-verify-note' }, '共 ' + g.items.length + ' 项，同一次验收') : null,
            taskHandoffNoteOf(g.lead, Date.now()) ? h('p', { className: 'dspa-verify-wait' + (taskWaitLongOf(g.lead, Date.now()) ? ' is-long' : ''), 'data-verify-wait': '1', title: 'Worker 交回后到现在等的时间' }, taskHandoffNoteOf(g.lead, Date.now())) : null),
          h('button', { type: 'button', disabled: !!busy, className: 'dspa-btn primary small', onClick: () => accept(g.lead) }, g.items.length > 1 ? '一次验收通过 ' + g.items.length + ' 项' : '验收通过')))
        const benchNow = Date.now()
        syncTaskClocks(state.tasks, benchNow)
        const runningCards = statusGroups.doing.map((task) => h('div', { key: task.id, className: 'dspa-wb-card dspa-wb-running', role: 'group', 'aria-label': 'AI 正在做：' + task.title },
          h('span', { className: 'dspa-pulse' + (task.flagText === '等外部' || task.flagText === '到点复查' ? ' is-idle' : ''), 'aria-hidden': 'true' }),
          h('div', { className: 'dspa-run-main' },
            h('h4', null, task.title),
            taskRunProgressOf(task) ? h('p', { className: 'dspa-card-desc' }, taskRunProgressOf(task)) : null,
            h('div', { className: 'dspa-meta-line' }, taskStreamLabelOf(task) ? h('span', { className: 'dspa-meta-strong' }, taskStreamLabelOf(task)) : null, taskStreamLabelOf(task) ? h('span', { className: 'dspa-meta-dot', 'aria-hidden': 'true' }, '·') : null, h('span', null, fmtClock(taskRunStartOf(task, benchNow)) + ' 开始'), h('span', { className: 'dspa-meta-dot', 'aria-hidden': 'true' }, '·'), h('span', { 'data-elapsed-ms': String(taskElapsedOf(task, benchNow)), className: isTaskLongRunning(task, benchNow) ? 'is-long' : '' }, '已跑 ' + fmtElapsed(taskElapsedOf(task, benchNow))),
              taskStepPointerOf(task) ? h('span', { className: 'dspa-meta-dot', 'aria-hidden': 'true' }, '·') : null, taskStepPointerOf(task) ? h('span', { 'data-step-pointer': '1' }, taskStepPointerOf(task)) : null,
              taskProgressAgeOf(task, benchNow) ? h('span', { className: 'dspa-meta-dot', 'aria-hidden': 'true' }, '·') : null, taskProgressAgeOf(task, benchNow) ? h('span', { className: 'dspa-progress-age' + (isTaskLongRunning(task, benchNow) ? ' is-long' : ''), 'data-progress-age': '1', title: '最近一次进度更新的时间' }, taskProgressAgeOf(task, benchNow)) : null,
              isTaskLongRunning(task, benchNow) ? h('span', { className: 'dspa-long-tag', 'data-long-run': '1', title: '已运行超过 30 分钟，仍在进行中' }, '已较久') : null,
              taskHandoffNoteOf(task, benchNow) ? h('span', { className: 'dspa-verify-wait' + (taskWaitLongOf(task, benchNow) ? ' is-long' : ''), 'data-handoff-wait': '1' }, taskHandoffNoteOf(task, benchNow)) : null))))
        const effectCards = statusGroups.effect.map((task) => h('div', { key: task.id, className: 'dspa-wb-card dspa-card' },
          h('div', { className: 'dspa-card-head' },
            h('h4', { className: 'dspa-card-title' }, task.title),
            h('details', { className: 'dspa-more-details' },
              h('summary', { 'aria-haspopup': 'true', 'aria-label': '更多操作', title: '更多操作' }, h('span', { className: 'dspa-chev', 'aria-hidden': 'true' }, '▾')),
              h('div', { className: 'dspa-more-menu' }, h('button', { type: 'button', className: 'dspa-more-item', onClick: () => openTaskModal(task.id) }, '看生效记录')))),
          h('p', { className: 'dspa-card-desc' }, '已验收通过，等 8080 加载新版后生效。'),
          h('div', { className: 'dspa-tcard-foot' },
            h('div', { className: 'dspa-meta-line' }, h('span', { className: 'dspa-acceptor ' + (task.acceptedBy === 'secretary' ? 'is-secretary' : 'is-you') }, h('span', { className: 'dspa-acceptor-mark', 'aria-hidden': 'true' }, task.acceptedBy === 'secretary' ? '秘' : '你'), (task.acceptedBy === 'secretary' ? '秘书' : '你') + '验收通过'), h('span', { className: 'dspa-meta-dot', 'aria-hidden': 'true' }, '·'), h('span', null, fmtTaskWhen(Number(task.acceptedAt) || taskWhenOf(task))), taskStreamLabelOf(task) ? h('span', { className: 'dspa-meta-dot', 'aria-hidden': 'true' }, '·') : null, taskStreamLabelOf(task) ? h('span', null, taskStreamLabelOf(task)) : null))))
        const doneTable = h('div', { className: 'dspa-wb-table-card' }, h('table', { className: 'dspa-wb-table' },
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, '任务'), h('th', { scope: 'col' }, '主线'), h('th', { scope: 'col' }, '验收人'), h('th', { scope: 'col' }, '完成时间'))),
          h('tbody', null, doneRows.map(({ t: task, row }) => {
            const isSec = row.accepted && row.acceptedBy === 'secretary'; const isYou = row.accepted && row.acceptedBy === 'user'; const palette = doneMarkToneOf(row); const mark = doneSourceMarkOf(row)
            const d = new Date(Number(row.doneAt) || 0)
            const timeText = pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
            const artifacts = Array.isArray(row.artifacts) ? row.artifacts : []
            return h('tr', { key: row.id, tabIndex: 0, onClick: () => toggleDoneComment(row.id), onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleDoneComment(row.id) } } },
              h('td', null, h('div', { className: 'dspa-td-task' }, h('strong', null, row.title),
                doneOpenIds.has(row.id) ? h('span', { className: 'dspa-td-note', role: 'region', 'aria-label': '给人看的结论' }, row.conclusion || '这件事已经收口。',
                  doneReportButton(row, setDoneReportRow),
                  doneSourceLinks(row, openDoneArtifact),
                  doneArtifactPanel(row)) : null)),
              h('td', { className: 'dspa-td-stream' }, taskStreamLabelOf(task) || '—'),
              h('td', { className: 'dspa-td-acceptor' }, mark ? h('span', { className: 'dspa-acceptor ' + palette }, h('span', { className: 'dspa-acceptor-mark', 'aria-hidden': 'true' }, isSec ? '秘' : '你'), mark) : h('span', null, '—')),
              h('td', { className: 'dspa-td-time' }, timeText))
          }))))
        return h('div', { className: 'dspa-wb' },
          doneReportRow ? h(DoneReportModal, { row: doneReportRow, onClose: () => setDoneReportRow(null), onOpenArtifact: (r, a) => { setDoneArtifactView({ rowId: r.id, loading: true, title: a.label, text: '', items: [], error: '' }); void openDoneArtifact(r, a) } }) : null,
          h('div', { className: 'dspa-wb-head' },
            h('h2', null, '任务'),
            h('div', { className: 'dspa-wb-tools' },
              h('label', { className: 'dspa-wb-search' }, h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', 'aria-hidden': 'true' }, h('circle', { cx: 11, cy: 11, r: 6.5 }), h('path', { d: 'M16 16l4.5 4.5' })), h('input', { type: 'search', value: taskQuery, placeholder: '搜任务标题或批语…', 'aria-label': '搜任务', onChange: (e) => setTaskQuery(e.target.value) })),
              h('button', { type: 'button', className: 'dspa-btn primary', onClick: () => setDispatchOpen(true) }, '+ 派一件事'))),
          h('section', { className: 'dspa-wb-stats', 'aria-label': '今日概览' },
            [['is-amber', '等你验收', statusGroups.verify.length], ['is-amber', '等你处理', statusGroups.wait.length], ['is-red', '卡住了', statusGroups.stuck.length], ['is-blue', 'AI 正在做', statusGroups.doing.length], ['is-amber', '等生效', statusGroups.effect.length], ['is-gray', '今天完成', totalToday]].map(([dot, label, n]) => h('div', { key: label, className: 'dspa-wb-stat' }, h('span', { className: 'dspa-wb-stat-label' }, h('span', { className: 'dspa-eb-dot ' + dot, 'aria-hidden': 'true' }), label), h('span', { className: 'dspa-wb-stat-num' }, String(n))))),
          h('div', { className: 'dspa-wb-filter' },
            h('div', { className: 'dspa-wb-chips', role: 'group', 'aria-label': '按状态筛选' }, chipDefs.map(([id, label, n]) => h('button', { key: id, type: 'button', className: 'dspa-wb-chip', 'aria-pressed': taskStatusFilter === id ? 'true' : 'false', onClick: () => setTaskStatusFilter(id) }, label, h('span', { className: 'dspa-wb-chip-n' }, String(n))))),
            h('span', { className: 'dspa-wb-sort' }, '按最近更新排序')),
          h('div', { className: 'dspa-wb-streams' },
            h('span', { className: 'dspa-wb-streams-label' }, '项目'),
            h('button', { type: 'button', className: 'dspa-btn small' + (taskFilter === 'all' ? ' primary' : ''), onClick: () => setTaskFilter('all') }, '全部'),
            streams.map((st) => { const pb = briefOf(st); const act = projectActiveOf(state, st, Date.now()); return h('button', { key: st.id, type: 'button', className: 'dspa-btn small' + (taskFilter === st.id ? ' primary' : ''), title: (pb.goal || '') + (act ? '' : '（休眠）'), onClick: () => setTaskFilter(st.id) }, st.title + (act ? '' : ' · 休眠')) }),
            h('button', { type: 'button', className: 'dspa-btn small' + (taskFilter === 'none' ? ' primary' : ''), onClick: () => setTaskFilter('none') }, '未归类'),
            h('details', { className: 'dspa-wb-streams-more' }, h('summary', null, '管理项目', h('span', { className: 'dspa-chev', 'aria-hidden': 'true' }, '▸')),
              h('button', { type: 'button', className: 'dspa-link-btn', onClick: () => setStreamEdit(streamEdit ? null : { id: '', title: '', goal: '' }) }, streamEdit && !streamEdit.id ? '收起' : '＋ 新增项目'),
              streams.map((st) => { const pb = briefOf(st); return h('div', { key: st.id, className: 'dspa-wb-stream-info' }, h('strong', null, st.title), h('span', null, '目标：' + (pb.goal || '未定')), h('span', null, '已定结论 ' + pb.decisions.length + ' 条'), h('span', null, '在跑 ' + state.tasks.filter(x => x.streamId === st.id && x.state === 'doing' && x.flag === 'run').length + ' · 待验收 ' + state.tasks.filter(x => x.streamId === st.id && x.state === 'doing' && x.flag === 'done').length), h('button', { type: 'button', className: 'dspa-btn small', onClick: () => setStreamEdit({ id: st.id, title: st.title, goal: pb.goal || '' }) }, '编辑')) }),
              streamEdit ? h('form', { className: 'dspa-wb-stream-form', onSubmit: async (e) => { e.preventDefault(); const r = await run('streamSave', streamEdit, streamEdit.id ? '项目已更新' : '项目已创建'); if (r && r.ok) setStreamEdit(null) } },
                h('input', { type: 'text', value: streamEdit.title, placeholder: '项目名，如「DSH token 优化」', 'aria-label': '项目名', disabled: !!streamEdit.id, onChange: (e) => setStreamEdit({ ...streamEdit, title: e.target.value }) }),
                h('input', { type: 'text', value: streamEdit.goal, placeholder: '目标（一句话，写进项目底稿）', 'aria-label': '项目目标', onChange: (e) => setStreamEdit({ ...streamEdit, goal: e.target.value }) }),
                h('button', { type: 'submit', className: 'dspa-btn primary small' }, streamEdit.id ? '保存' : '创建'),
                h('button', { type: 'button', className: 'dspa-btn small', onClick: () => setStreamEdit(null) }, '取消')) : null)),
          !anyVisible ? h('div', { className: 'dspa-wb-empty', role: 'status' }, h('strong', null, all.length ? '没有符合条件的任务' : '还没有任务'), h('p', null, all.length ? '换个关键词，或者清掉状态筛选再看看。' : '在对话里让搭子派一件事，或者点右上角「+ 派一件事」。'), all.length ? h('button', { type: 'button', className: 'dspa-btn small', onClick: resetFilters }, '清空筛选') : null) : null,
          shown.verify && verifyCards.length ? h('section', { className: 'dspa-wb-group', 'aria-label': '等你验收' }, groupHead(dotFor.verify, '等你验收', statusGroups.verify.length), h('div', { className: 'dspa-wb-list' }, verifyCards)) : null,
          shown.wait && suggestList.length ? h('section', { className: 'dspa-wb-group', 'aria-label': '等你处理' }, groupHead(dotFor.wait, '等你处理', suggestList.length), h('div', { className: 'dspa-wb-suggest-list' + (suggestList.length === 1 ? ' is-one' : '') }, suggestList.map((x) => x.node))) : null,
          shown.stuck && statusGroups.stuck.length ? h('section', { className: 'dspa-wb-group', 'aria-label': '卡住了' }, groupHead(dotFor.stuck, '卡住了', statusGroups.stuck.length), h('div', { className: 'dspa-wb-list' }, stuckCards)) : null,
          shown.doing && runningCards.length ? h('section', { className: 'dspa-wb-group', 'aria-label': 'AI 正在做' }, groupHead(dotFor.doing, 'AI 正在做', statusGroups.doing.length), h('div', { className: 'dspa-wb-list' }, runningCards)) : null,
          shown.effect && effectCards.length ? h('section', { className: 'dspa-wb-group', 'aria-label': '已验收，等生效' }, groupHead(dotFor.effect, '已验收 · 等生效', statusGroups.effect.length), h('div', { className: 'dspa-wb-list' }, effectCards)) : null,
          shown.done && doneRows.length ? h('section', { className: 'dspa-wb-group', 'aria-label': '最近完成' }, groupHead(dotFor.done, '最近完成', doneRows.length), doneTable) : null,
          todo.length ? h('details', { className: 'dspa-wb-fold', open: true }, h('summary', null, h('span', { className: 'dspa-chev', 'aria-hidden': 'true' }, '▸'), '待办', h('span', { className: 'dspa-wb-count' }, todo.length)), h('div', { className: 'dspa-wb-list' }, todo.map((task) => h('button', { key: task.id, type: 'button', className: 'dspa-wb-plain-card', onClick: () => openTaskModal(task.id) }, h('strong', null, task.title), h('small', null, '待办'))))) : null,
          queued.length ? h('details', { className: 'dspa-wb-fold' }, h('summary', null, h('span', { className: 'dspa-chev', 'aria-hidden': 'true' }, '▸'), '排队中', h('span', { className: 'dspa-wb-count' }, queued.length)), h('div', { className: 'dspa-wb-list' }, queued.map((task) => h('button', { key: task.id, type: 'button', className: 'dspa-wb-plain-card', onClick: () => openTaskModal(task.id) }, h('strong', null, task.title), h('small', null, task.sub || '排队中'))))) : null,
          shelved.length ? h('details', { className: 'dspa-wb-fold' }, h('summary', null, h('span', { className: 'dspa-chev', 'aria-hidden': 'true' }, '▸'), '已搁置', h('span', { className: 'dspa-wb-count' }, shelved.length)), h('div', { className: 'dspa-wb-list' }, shelved.map((task) => h('button', { key: task.id, type: 'button', className: 'dspa-wb-plain-card', onClick: () => openTaskModal(task.id) }, h('strong', null, task.title), h('small', null, '已搁置'))))) : null,
          taskModal && t ? h('div', { className: 'dspa-modal-mask', role: 'presentation', onClick: (e) => { if (e.target === e.currentTarget) closeTaskModal() } },
            h('div', { className: 'dspa-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '任务详情：' + t.title },
              detailPane(t, stateLabel, acts, true),
              h('button', { type: 'button', className: 'dspa-modal-close', 'aria-label': '关闭', title: '关闭', onClick: closeTaskModal }, '×'))) : null,
          dispatchOpen ? h('div', { className: 'dspa-modal-mask', role: 'presentation', onClick: (e) => { if (e.target === e.currentTarget && !dispatchBusy) setDispatchOpen(false) } },
            h('div', { className: 'dspa-modal dspa-wb-dispatch-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '派一件事' },
              h('button', { type: 'button', className: 'dspa-modal-close', 'aria-label': '关闭', title: '关闭', disabled: dispatchBusy, onClick: () => setDispatchOpen(false) }, '×'),
              h('h3', null, '派一件事'),
              h('p', null, '写清要办什么，先放进待办，由你确认后开始。'),
              h('form', { className: 'dspa-wb-dispatch-form', onSubmit: (e) => { e.preventDefault(); void submitDispatch() } },
                h('input', { type: 'text', value: dispatchForm.title, maxLength: 80, placeholder: '要办什么，一句话', 'aria-label': '任务标题', autoFocus: true, onChange: (e) => setDispatchForm({ ...dispatchForm, title: e.target.value }) }),
                h('textarea', { value: dispatchForm.detail, maxLength: 1200, placeholder: '补充细节（可选）：做到什么程度、有什么要求', 'aria-label': '任务说明', onChange: (e) => setDispatchForm({ ...dispatchForm, detail: e.target.value }) }),
                h('select', { value: dispatchForm.projectId || '', 'aria-label': '归入项目', className: 'dspa-wb-project-select', onChange: (e) => setDispatchForm({ ...dispatchForm, projectId: e.target.value }) }, h('option', { value: '' }, '不挂项目（一次性任务）'), streams.map((st) => { const pb = briefOf(st); return h('option', { key: st.id, value: st.id }, '归入项目：' + st.title + (pb.goal ? '（' + String(pb.goal).slice(0, 18) + '）' : '')) })),
                h('div', { className: 'dspa-wb-dispatch-actions' }, h('button', { type: 'button', className: 'dspa-btn small', disabled: dispatchBusy, onClick: () => setDispatchOpen(false) }, '取消'), h('button', { type: 'submit', className: 'dspa-btn primary small', disabled: dispatchBusy || !dispatchForm.title.trim() }, dispatchBusy ? '正在派…' : '派给搭子'))))) : null)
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
          !schedules.loading && !schedules.error && schedules.items.length === 0 ? emptyState('还没有例程', '例程就是 DSH 自己的定时任务。你可以在 DSH 里新建自动化，或在对话里让秘书帮你建一个。', '回到对话', () => openSession(secretarySid)) : null,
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
        state.approvals.length === 0 ? emptyState('没有等你批准的事', '需要你点头的动作（推送、发布、删除等）才会出现在这里；批准前不会执行。') : null,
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
        const list = state.gate.filter(x => (gateFilter === 'all' || x.status === gateFilter) && (gateTier === 'all' || presentationTierOf(x) === gateTier))
        const field = (key, label, min, max) => h('div', { key, className: 'dspa-gate-field' }, label,
          h(NumberStepper, { label, value: g[key], min, max, onChange: (v) => { api('settings', { [key]: v }).catch(() => {}) } }))
        return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '通知记录')),
          h('div', { className: 'dspa-gate-grid' },
            h('div', null,
              h('div', { className: 'dspa-clock-row' }, h('span', null, '现在：', h('strong', null, nowLabel), '（真实时间，自动走）')),
              h('div', { className: 'dspa-gate-filters', role: 'group', 'aria-label': '按处理结果筛选' },
                FILTERS.map(([key, label]) => h('button', { key, type: 'button', className: 'dspa-gate-filter', 'aria-pressed': gateFilter === key ? 'true' : 'false', onClick: () => setGateFilter(key) }, label))),
              h('div', { className: 'dspa-gate-filters', role: 'group', 'aria-label': '按呈现级别筛选' },
                TIER_FILTERS.map(([key, label]) => h('button', { key, type: 'button', className: 'dspa-gate-filter', 'aria-pressed': gateTier === key ? 'true' : 'false', onClick: () => setGateTier(key) }, label))),
              h('div', { className: 'dspa-stack' },
                list.length === 0 ? h('p', { className: 'dspa-gate-empty' }, '这个分类下暂时没有记录。') : list.map((x) => h('div', { key: x.id, className: 'dspa-gate-card' + (x.status === 'suppressed' ? ' suppressed' : '') },
                  h('div', { className: 'dspa-gate-top' },
                    h('span', { className: 'dspa-tier ' + presentationTierOf(x) }, PRESENTATION_TIER_LABEL[presentationTierOf(x)]),
                    h('span', { className: 'dspa-badge ' + (x.status === 'delivered' ? 'run' : x.status === 'deferred' ? 'wait' : 'done') }, x.statusLabel || STATUS_LABEL[x.status] || x.status),
                    h('span', { className: 'dspa-gate-time' }, fmtGateTime(x, nowD))),
                  h('h3', null, x.title),
                  h('details', { className: 'dspa-gate-more' },
                    h('summary', null, x.reason),
                    h('div', { className: 'dspa-gate-more-body' },
                      x.source ? h('p', { className: 'dspa-gate-source' }, '来自：' + x.source) : null,
                      x.evidence ? h('p', { className: 'dspa-gate-ev' }, x.evidence) : null)))))
            ),
            h('div', { className: 'dspa-stack' },
              h('div', { className: 'dspa-card' },
                h('h3', null, '三级，不是四档'),
                h('p', { className: 'dspa-gate-legend' }, h('span', { className: 'dspa-tier silent' }, '静默'), '常规完成、验收通过、生效核对、退回补缺口：只写账本与通知记录，最近完成可查；不弹窗、不唤醒前台聊天会话、不占主动提醒额度。'),
                h('p', { className: 'dspa-gate-legend' }, h('span', { className: 'dspa-tier queryable' }, '可查'), '你点最近完成或问「那件事怎么样」时，直接读状态快照与给人看的结论回答，不另做推送。'),
                h('p', { className: 'dspa-gate-legend' }, h('span', { className: 'dspa-tier exception' }, '例外'), '需你拍板、口径范围变化或合并检查多轮未过：一事一张决策卡，按既有 key 去重，也不弹窗、不发聊天提示。')),
              h('div', { className: 'dspa-card' },
                h('h3', null, '闸门设置'),
                h('p', { className: 'dspa-gate-note', style: { margin: '0 0 10px' } }, '改了立刻生效：安静时段或超过每日上限时，右栏和“今天”先不弹问题，只留一句“到点再说”，到点自动恢复；每天 0 点重置提醒计数。'),
                field('quietStart', '安静时段开始', 0, 23),
                field('quietEnd', '安静时段结束', 0, 23),
                field('cooldownMin', '两次提醒至少隔', 0, 1440),
                field('dailyLimit', '一天最多主动弹', 0, 100),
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

      const reloadQa = async () => { try { const r0 = await api('qaReport'); setQa(r0) } catch (error) { setQa({ ok: false, error: error.message || String(error), reports: [] }) } }
      const runQaNow = async (payload, okText) => {
        setQaBusy(payload && payload.key ? String(payload.key) : 'all')
        try { const r0 = await api('qaRun', payload || {}); if (r0 && r0.reports) await reloadQa(); if (okText) showToast(okText) } catch (error) { showToast('没成功：' + (error.message || String(error))) } finally { setQaBusy('') }
      }
      const decideHandbook = async (id, decision) => {
        try { const r0 = await api('handbookDecide', { id, decision }); if (r0 && r0.handbook) setQa(q => ({ ...(q || {}), handbook: r0.handbook })); showToast(decision === 'accept' ? (r0 && r0.unchanged ? '手册里已经有这一条了' : '已写进手册') : '已忽略') } catch (error) { showToast('没成功：' + (error.message || String(error))) }
      }
      const emptyState = (title, desc, actionLabel, onAction) => h('div', { className: 'dspa-empty-state' },
        h('div', { className: 'dspa-empty-mark', 'aria-hidden': 'true' }, '✓'),
        h('strong', null, title),
        h('p', null, desc),
        actionLabel ? h('button', { type: 'button', className: 'dspa-btn small', onClick: onAction }, actionLabel) : null)
      const delegateNote = async (n) => {
        setNoteBusy(n.id)
        try {
          const r0 = await api('noteDelegate', { id: n.id })
          if (r0 && r0.state) setState(r0.state)
          showToast('已交给搭子，它会在对话里接着办')
        } catch (error) { showToast('没送到搭子：' + (error.message || String(error))) } finally { setNoteBusy('') }
      }
      const startEditNote = (n) => { setNoteEdit({ id: n.id, text: n.text }); showToast('改完点保存，或按回车') }
      const saveEditNote = async (n) => {
        if (!noteEdit || noteEdit.id !== n.id) return
        const text = noteEdit.text.trim()
        if (!text) { showToast('写点什么再保存'); return }
        setNoteBusy(n.id)
        try {
          const r0 = await api('noteEdit', { id: n.id, text: noteEdit.text })
          if (r0 && r0.state) setState(r0.state)
          setNoteEdit(null)
          showToast('已改好')
        } catch (error) { showToast('没保存成功：' + (error.message || String(error))) } finally { setNoteBusy('') }
      }
      const notesView = () => {
        const notes = (state.notes || []).filter(n => n && n.status !== 'done' && n.status !== 'tasked' && n.status !== 'delegated')
        const shown = notes.slice().sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
        const add = async () => {
          const text = noteDraft.trim()
          if (!text) { showToast('写点什么再记下'); return }
          const r0 = await run('noteAdd', { text }, '')
          if (r0 && r0.ok) { setNoteDraft(''); showToast(r0.duplicate ? '这条已经记过了' : '已记下') }
        }
        return h('div', { className: 'dspa-notes-page' },
          h('div', { className: 'dspa-page-head' },
            h('h2', null, '速记本'),
            h('p', null, '暂存一句话的地方。不提醒、不派活；想做了，点「do it」。')),
          h('section', { className: 'dspa-note-compose', 'aria-label': '记一笔' },
            h('div', { className: 'dspa-note-compose-row' },
              h('input', { className: 'dspa-note-input', type: 'text', value: noteDraft, placeholder: '突然想到什么？记一句，回车保存…', 'aria-label': '速记内容', maxLength: 280, onChange: (e) => setNoteDraft(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter' && !e.nativeEvent?.isComposing) { e.preventDefault(); void add() } } }),
              h('button', { type: 'button', className: 'dspa-btn primary', disabled: !noteDraft.trim(), onClick: () => { void add() } }, '记一笔'))),
          shown.length === 0
            ? emptyState('速记本还是空的', '想到什么，先在上面记一句。不用先想清楚属于哪类。')
            : h('div', { className: 'dspa-notes-list' }, shown.map(n => {
              const editing = !!noteEdit && noteEdit.id === n.id
              if (editing) return h('div', { key: n.id, className: 'dspa-note dspa-note-editing', 'data-note-id': n.id },
                h('textarea', { ref: noteEditRef, className: 'dspa-note-edit-input', rows: 1, maxLength: 280, value: noteEdit.text, 'aria-label': '修改速记内容', placeholder: '改一下这句…', onChange: (e) => setNoteEdit((cur) => (cur && cur.id === n.id ? { ...cur, text: e.target.value } : cur)), onKeyDown: (e) => { if (e.key === 'Escape') { e.preventDefault(); setNoteEdit(null) } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) { e.preventDefault(); void saveEditNote(n) } } }),
                h('div', { className: 'dspa-note-edit-actions' },
                  h('span', { className: 'dspa-note-compose-tip', style: { margin: '0 auto 0 0' } }, '回车保存 · Esc 取消'),
                  h('button', { type: 'button', className: 'dspa-btn small', onClick: () => setNoteEdit(null) }, '取消'),
                  h('button', { type: 'button', className: 'dspa-btn primary small', disabled: noteBusy === n.id || !noteEdit.text.trim(), onClick: () => { void saveEditNote(n) } }, noteBusy === n.id ? '正在保存…' : '保存')))
              return h('div', { key: n.id, className: 'dspa-note', 'data-note-id': n.id },
                h('span', { className: 'dspa-note-text', title: n.text }, n.text),
                h('div', { className: 'dspa-note-actions' },
                  h('button', { type: 'button', className: 'dspa-note-edit-btn', disabled: noteBusy === n.id, 'aria-label': '编辑：' + n.text, onClick: () => startEditNote(n) }, '编辑'),
                  h('button', { type: 'button', className: 'dspa-note-go', disabled: noteBusy === n.id, onClick: () => { void delegateNote(n) } }, noteBusy === n.id ? '正在送…' : 'do it')))
            })),
          h('p', { className: 'dspa-note-compose-tip' }, '记下的先放这儿，想做了就交给搭子。'))
      }
      const qaView = () => {
        if (!qa) return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '复盘'), h('p', null, '每半小时回看人生搭子这段对话与动作；影子模式，只留报告，不提醒、不改提示词')),
          h('div', { className: 'dspa-card compact' }, h('p', { className: 'dspa-muted' }, '正在读复盘报告…')))
        if (qa.ok === false) return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '复盘')),
          emptyState('读不到复盘报告', qa.error || '未知错误', '再试一次', () => { void reloadQa() }))
        const windows = (qa.windows || []).filter(r => r && ((r.turnCount || 0) > 0 || (r.pendingTurns && r.pendingTurns.length) || r.state !== 'done')).slice().sort((a, b) => (Number(b.start) || 0) - (Number(a.start) || 0))
        const findingKey = (f) => (f.windowKey || '') + '|' + f.kind + '|' + (f.turn == null ? '' : f.turn)
        const allFindings = windows.flatMap(r => (r.findings || []).map(f => ({ ...f, report: r })))
        const hard = allFindings.filter(f => f.level === 'high')
        const soft = allFindings.filter(f => f.level !== 'high')
        const activeTurns = windows.reduce((n, r) => n + (Number(r.turnCount) || 0), 0)
        const errors = windows.reduce((n, r) => n + (Number(r.errors) || 0), 0)
        const metric = (value, label, tone) => h('div', { className: 'dspa-qa-metric' + (tone ? ' ' + tone : '') }, h('strong', null, String(value)), h('span', null, label))
        const findingCard = (f) => h('article', { key: findingKey(f), className: 'dspa-finding ' + (f.level === 'high' ? 'is-high' : 'is-soft') },
          h('div', { className: 'dspa-finding-head' },
            h('span', { className: 'dspa-finding-kind' }, f.kind),
            f.turn != null ? h('span', { className: 'dspa-turn' }, '第 ' + f.turn + ' 轮') : null,
            h('span', { className: 'dspa-finding-level' }, f.level === 'high' ? '值得你看' : '可以更好'),
            f.windowKey ? h('span', { className: 'dspa-finding-window' }, (f.report && f.report.label) || f.windowKey.slice(11)) : null),
          h('p', { className: 'dspa-finding-evidence' }, f.evidence),
          f.why ? h('div', { className: 'dspa-finding-row' }, h('span', null, '为什么'), h('p', null, f.why)) : null,
          f.suggestion ? h('div', { className: 'dspa-finding-row' }, h('span', null, '怎么改'), h('p', null, f.suggestion)) : null,
          h('div', { className: 'dspa-finding-foot' }, h('button', { type: 'button', className: 'dspa-link-btn', onClick: () => openSession(secretarySid) }, '打开原对话核对 →')))
        const rows = windows.map(r => h('div', { key: r.key, className: 'dspa-qa-row', 'data-qa-window': r.key },
          h('span', { className: 'dspa-qa-dot ' + (r.verdict === 'high' ? 'high' : r.verdict === 'soft' ? 'soft' : 'ok'), 'aria-hidden': 'true' }),
          h('div', { className: 'dspa-qa-row-main' },
            h('div', { className: 'dspa-qa-row-top' },
              h('strong', null, r.label || r.key),
              h('span', { className: 'dspa-qa-verdict ' + (r.verdict === 'high' ? 'high' : r.verdict === 'soft' ? 'soft' : 'ok') }, r.verdict === 'high' ? '有提醒' : r.verdict === 'soft' ? '可优化' : r.turnCount ? '正常' : '无对话')),
            h('p', { className: 'dspa-qa-row-meta' }, r.turnCount + ' 轮 · ' + (r.calls || 0) + ' 次工具' + (r.errors ? ' · 报错 ' + r.errors + ' 次' : '') + (r.judge === 'model' ? ' · 模型评审' : ' · 规则检查') + (r.model ? ' · ' + r.model : '') + (r.error ? ' · ' + r.error : '') + (r.findings && r.findings.length ? ' · ' + r.findings.length + ' 条发现' : '')))))
        const findingSection = (title, subtitle, items, kind) => h('section', { className: 'dspa-qa-section' },
          h('div', { className: 'dspa-section-head' }, h('h3', null, title, h('span', { className: 'dspa-section-count' }, items.length)), h('span', { className: 'dspa-section-sub' }, subtitle)),
          h('div', { className: 'dspa-qa-findings' }, items.map(findingCard)))
        return h('div', { className: 'dspa-qa-page' },
          h('div', { className: 'dspa-page-head' },
            h('h2', null, '复盘'),
            h('p', null, '每隔半小时回看人生搭子这一段的对话和动作。影子模式：只留报告，不提醒、不改提示词、不派活。')),
          h('section', { className: 'dspa-qa-overview' },
            h('div', { className: 'dspa-qa-metrics' }, metric(windows.length, '复盘过的窗口'), metric(activeTurns, '回看的对话轮次'), metric(errors, '工具报错', errors ? 'alert' : ''), metric(hard.length, '值得你看', hard.length ? 'alert' : ''), metric(soft.length, '可以更好')),
            h('div', { className: 'dspa-qa-actions' }, h('button', { type: 'button', className: 'dspa-btn primary small', disabled: !!qaBusy, onClick: () => { void runQaNow({ all: true }, '已复盘最近有内容的窗口') } }, qaBusy ? '正在复盘…' : '复盘最近窗口'), h('span', { className: 'dspa-qa-time' }, qa.lastCheckedAt ? '上次复盘 ' + fmtClock(qa.lastCheckedAt) : '还没复盘过')),
            h('div', { className: 'dspa-qa-mode' }, h('span', { className: 'dspa-qa-mode-dot', 'aria-hidden': 'true' }), qa.disclaimer || '影子模式：只在报告页留档，不提醒、不改提示词、不派活；时间按本机时区。'),
            qa.lastError ? h('p', { className: 'dspa-qa-error' }, '上次复盘出错：' + qa.lastError) : null),
          hard.length ? findingSection('值得你看', '会改变你的判断或丢掉本该记住的事', hard.slice(0, 6), 'high') : null,
          soft.length ? findingSection('可以更好', '不致命，但可以更省力、更顺', soft.slice(0, 6), 'soft') : null,
          (() => {
            const cands = (qa.handbook || []).filter(c => c && c.state === 'pending')
            if (!cands.length) return null
            return h('section', { className: 'dspa-qa-section dspa-handbook-cands', 'aria-label': '手册候选' },
              h('div', { className: 'dspa-section-head' }, h('h3', null, '手册候选', h('span', { className: 'dspa-section-count' }, cands.length)), h('span', { className: 'dspa-section-sub' }, '复盘发现了可复用的新教训；你点了才写入 OpenViking 里的秘书手册')),
              h('div', { className: 'dspa-stack' }, cands.map(c => h('article', { key: c.id, className: 'dspa-gate-card', 'data-handbook-candidate': c.id },
                h('div', { className: 'dspa-gate-top' }, h('span', { className: 'dspa-badge wait' }, c.section), h('span', { className: 'dspa-gate-time' }, c.windowKey || '')),
                h('p', null, c.text), c.evidence ? h('p', { className: 'dspa-hint' }, '依据：' + c.evidence) : null,
                h('div', { className: 'dspa-actions' }, h('button', { type: 'button', className: 'dspa-btn small primary', onClick: () => { void decideHandbook(c.id, 'accept') } }, '写进手册'), h('button', { type: 'button', className: 'dspa-btn small', onClick: () => { void decideHandbook(c.id, 'dismiss') } }, '忽略'))))))
          })(),
          !allFindings.length ? emptyState(windows.length ? '这些窗口没有发现需要指出的问题' : '还没有复盘报告', windows.length ? '规则检查和独立评审都没发现职责、落账、沟通或工具方面的问题。' : '点右上角「复盘最近窗口」生成第一份；之后每个半小时窗口结束后会自动补评。', windows.length ? null : '复盘最近窗口', windows.length ? null : () => { void runQaNow({ all: true }, '已复盘最近有内容的窗口') }) : null,
          h('section', { className: 'dspa-qa-reviewed' },
            h('div', { className: 'dspa-section-head' }, h('h3', null, '复盘过的窗口', h('span', { className: 'dspa-section-count' }, windows.length)), h('span', { className: 'dspa-section-sub' }, '按时间倒序 · 只看有对话的窗口')),
            windows.length === 0 ? h('p', { className: 'dspa-muted' }, '暂无') : h('div', { className: 'dspa-qa-rows' }, rows)))
      }
      const authorizationsView = () => {
        const items = (state.reviewRejections || []).slice().reverse()
        const reviewed = (state.tasks || []).filter(t => t.review && (t.review.state === 'accepted' || t.review.state === 'advise' || t.review.state === 'rework' || t.review.state === 'skipped')).slice(-12).reverse()
        return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '授权回顾'), h('p', null, '秘书自己收尾了什么、依据是什么，以及你要求同类先问你的范围')),
          h('div', { className: 'dspa-card compact', style: { marginBottom: '14px' } },
            h('h3', null, '以后这类先问我'),
            items.length === 0 ? h('p', { className: 'dspa-hint' }, '还没有设置；在秘书自行收尾的任务上点「以后这类先问我」即可生效。') : h('div', { className: 'dspa-stack' }, items.map(x => h('div', { key: x.id, className: 'dspa-gate-card' },
              h('div', { className: 'dspa-gate-top' }, h('span', { className: 'dspa-badge wait' }, '先问我'), h('span', { className: 'dspa-gate-time' }, new Date(x.at).toLocaleString('zh-CN'))),
              h('h3', null, x.category),
              x.reason ? h('p', { className: 'dspa-hint' }, x.reason) : null,
              h('div', { className: 'dspa-actions' }, h('button', { type: 'button', className: 'dspa-btn small', onClick: () => run('reviewRejectUndo', { id: x.id }, '已恢复由秘书自行判断') }, '恢复自动判断')))))),
          h('div', { className: 'dspa-card compact' },
            h('h3', null, '最近的复核与收尾'),
            reviewed.length === 0 ? h('p', { className: 'dspa-hint' }, '还没有复核记录。') : h('div', { className: 'dspa-stack' }, reviewed.map(t => h('div', { key: t.id, className: 'dspa-gate-card' },
              h('div', { className: 'dspa-gate-top' }, h('span', { className: 'dspa-badge ' + (t.review.state === 'accepted' ? 'run' : 'done') }, t.review.state === 'accepted' ? '秘书已验收' : t.review.state === 'advise' ? '等你定' : t.review.state === 'rework' ? '已返工' : '复核跳过')),
              h('h3', null, t.title),
              h('p', { className: 'dspa-hint' }, [t.review.summary, t.review.why, t.review.reason].filter(Boolean).join('；') || '没有额外判定依据'),
              t.review.confidence ? h('p', { className: 'dspa-hint' }, '置信度：' + t.review.confidence + '；风险：' + (t.review.risk || '未记录')) : null)))))
      }

      const settingsView = () => {
        const presets = (modelCatalog && modelCatalog.presets) || []
        const presetOptions = presets.map(p => ({ value: p.id, label: p.name || p.id, disabled: !!p.broken }))
        const workerCard = h('div', { className: 'dspa-card' },
          h('h3', null, 'Worker（派出去干活的执行者）'),
          h('p', { className: 'dspa-gate-note', style: { margin: '0 0 8px' } }, wmConfigured ? '已单独设置。Worker 新会话用这里的模型、思考强度和模式。' : '尚未单独设置：现在用的是插件默认值。保存一次后就固定用这里选的。'),
          modelControls(wmForm, setWmForm, 'Worker ', saveWorkerModel),
          h('p', { className: 'dspa-gate-note', style: { marginTop: '8px' } }, '当前：' + (wmForm.provider || '—') + ' / ' + (wmForm.model || '—') + ' / ' + (wmForm.reasoningEffort || '模型默认') + (presets.length ? ' / ' + (wmForm.preset || '—') : '') + '；保存后新派的 Worker 生效，已经在跑的 Worker 不受影响。'),
          presets.length ? h('div', { className: 'dspa-gate-defaults', style: { marginTop: '8px' } },
            h(Dropdown, { label: 'Worker 模式', value: wmForm.preset, options: presetOptions, onChange: (v) => setWmForm((f) => ({ ...f, preset: v })) })) : null)
        return h('div', null,
          h('div', { className: 'dspa-page-head' }, h('h2', null, '设置'), h('p', null, '秘书对话跟着这条会话自己在 DSH 里选的模型走，这里只设置 Worker。下面的选项来自 DSH 自己的模型目录，和对话输入框里的 select model 同源。')),
          modelCatalogErr ? h('div', { className: 'dspa-card compact', style: { marginBottom: '12px' } }, h('p', { className: 'dspa-gate-note' }, '读不到可选模型：' + modelCatalogErr)) : null,
          workerCard)
      }

      const tabs = [['activity', '近况'], ['tasks', '任务'], ['notes', '速记'], ['consultations', '咨询'], ['routines', '例程'], ['approvals', '审批'], ['gate', '通知记录'], ['qa', '复盘'], ['authorizations', '授权回顾'], ['settings', '设置']]
      const body = tab === 'activity' ? activityView() : tab === 'tasks' ? tasksView() : tab === 'notes' ? notesView() : tab === 'consultations' ? consultationsView() : tab === 'routines' ? routinesView() : tab === 'approvals' ? approvalsView() : tab === 'qa' ? qaView() : tab === 'authorizations' ? authorizationsView() : tab === 'settings' ? settingsView() : gateView()

      return h('div', { className: 'dspa-root' },
        h('style', null, CSS),
        h('div', { className: 'dspa-app' },
          h('header', { className: 'dspa-chrome' },
            h('button', { type: 'button', className: 'dspa-open-chat', title: '回到人生搭子对话', onClick: () => openSessionRef.current(secretarySid) }, '← 回到对话'),
            h('div', { className: 'dspa-chrome-title' }, h('span', { className: 'dspa-chrome-eyebrow' }, '人生搭子 · 工作台'), h('span', { className: 'dspa-chrome-current' }, (tabs.find(([k]) => k === tab) || ['', ''])[1])),
            h('nav', { className: 'dspa-tabs', role: 'tablist', 'aria-label': '人生搭子视图' },
              tabs.map(([key, label]) => h('button', { key, type: 'button', role: 'tab', className: 'dspa-tab', 'aria-selected': tab === key ? 'true' : 'false', onClick: () => switchTab(key) }, label)))),
          h('main', { className: 'dspa-stage' },
            h('div', { className: 'dspa-main-col dspa-workbench-col' }, body))),
        h('div', { className: 'dspa-toast' + (toast ? ' show' : ''), role: 'status', 'aria-live': 'polite' }, toast))
    }

    function HeaderWorkbenchButton({ sessionId }) {
      const [sid, setSid] = useState('')
      useEffect(() => {
        let alive = true
        fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'state' }) })
          .then((res) => res.json())
          .then((body) => { if (alive) setSid(body.secretarySessionId || (body.state && body.state.secretarySessionId) || '') })
          .catch(() => {})
        return () => { alive = false }
      }, [])
      if (!sid || String(sessionId) !== String(sid)) return null
      const open = () => {
        try { const layout = layoutRef.current; if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(WORKBENCH_ID) } catch (error) { /* layout optional */ }
      }
      return h('button', { type: 'button', className: 'dspa-header-workbench', title: '打开搭子工作台：近况、任务、咨询、例程等', onClick: open },
        h(WorkbenchIcon, { size: 13 }), '搭子工作台')
    }
    function ConsultationEndOverlay({ useSessions, usePanelInfo }) {
      const conversationShown = usePanelInfo((info) => info.activePanelId === null)
      const currentId = useSessions((state) => {
        const ids = Object.keys(state.byId).filter(id => (state.byId[id].retainedBy.mainView ?? 0) > 0)
        // 主视图是工作台时不显示咨询结束按钮
        if (typeof document !== 'undefined' && document.querySelector('.dspa-workbench-col')) return ''
        return ids[0] || ''
      })
      const [st, setSt] = useState(null)
      const [busy, setBusy] = useState(false)
      const [toast, setToast] = useState('')
      const [err, setErr] = useState('')
      const load = () => {
        fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'state' }) })
          .then((res) => res.json())
          .then((body) => { if (body && body.state) setSt(body.state) }).catch(() => {})
      }
      useEffect(() => { let alive = true; const tick = () => { if (alive) load() }; tick(); const timer = setInterval(tick, 5000); return () => { alive = false; clearInterval(timer) } }, [])
      if (!conversationShown || !st || !currentId) return null
      const active = (st.consultations || []).find(c => c.status === 'active' && c.sessionId === currentId)
      if (!active) return null
      const end = async () => {
        if (typeof window !== 'undefined' && !window.confirm('确认结束「' + active.topic + '」这次' + consultLabelOf(active.specialty) + '吗？结束后回执会交给人生搭子。')) return
        setBusy(true); setErr(''); setToast('')
        try {
          const res = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'consultEnd', id: active.id }) })
          const body = await res.json().catch(() => null)
          if (!res.ok || !body || body.ok === false) throw new Error((body && body.error) || ('HTTP ' + res.status))
          setSt(body.state || null)
          setToast(body.pendingNotice ? '咨询已结束，但回执还没送到人生搭子；恢复后会自动补发' : '咨询已结束，回执已交给人生搭子')
          setTimeout(() => setToast(''), 4500)
          load()
        } catch (error) { setErr('没成功：' + (error.message || String(error))) } finally { setBusy(false) }
      }
      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', { className: 'dspa-consult-overlay', role: 'status' },
          h('span', { className: 'dspa-consult-overlay-label' }, consultLabelOf(active.specialty) + ' · ' + active.topic + '（进行中）'),
          h('button', { type: 'button', className: 'dspa-btn primary small dspa-consult-end', disabled: busy, onClick: end }, busy ? '正在结束…' : '结束咨询'),
          toast || err ? h('span', { style: { fontSize: '12px', color: err ? '#a83a21' : 'var(--p-muted, #46544b)' } }, err || toast) : null))
    }
    function AutoOpenEntry() {
      useEffect(() => {
        let alive = true
        const open = (sid) => {
          if (!alive || !sid) return false
          try {
            const ctx = ctxRef.current
            const ws = ctx && typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : null
            if (ws && typeof ws.openSession === 'function') { ws.openSession(sid); return true }
          } catch (error) { /* ignore */ }
          return false
        }
        const go = () => {
          fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'state' }) })
            .then((res) => res.json())
            .then((body) => {
              const sid = body.secretarySessionId || (body.state && body.state.secretarySessionId) || ''
              if (sid && open(sid)) alive = false
            }).catch(() => {})
        }
        go()
        const timer = setInterval(go, 250)
        const stop = setTimeout(() => { clearInterval(timer) }, 5000)
        return () => { alive = false; clearInterval(timer); clearTimeout(stop) }
      }, [])
      return h('div', { className: 'dspa-loading' }, '正在打开秘书会话…')
    }
    function WorkbenchEntry() {
      return h(App, { panelMode: 'workbench' })
    }

    /** Hide the secretary's private turn reminders and internal review notices from the native chat flow. */
    function ContextNodeFilter(props) {
      try {
        const source = props && props.node && props.node.data && props.node.data.source
        if (source && source.kind === 'personal-agent' && source.hidden === true && (source.form === 'reminder' || source.form === 'review')) return null
      } catch (error) { /* fall through to the original renderer */ }
      try {
        const current = ctxRef.current
        const entries = current && current.slots && typeof current.slots.entries === 'function'
          ? current.slots.entries('conversation.chat.node') : []
        const original = entries.find(entry => entry && entry.component !== ContextNodeFilter
          && entry.options && entry.options.key === 'context' && (entry.options.priority ?? 0) === 0)
        if (original && original.component && (typeof original.component === 'function' || typeof original.component === 'object')) {
          let chatT = props.t
          try { if (current && current.locale && typeof current.locale.bind === 'function') chatT = current.locale.bind('chat') } catch (error) { /* keep host t */ }
          return h(original.component, Object.assign({}, props, { t: chatT }))
        }
      } catch (error) { /* fall back to an empty row when the host renderer is unavailable */ }
      return null
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctxRef.current = ctx
        try { ctx.inject(['uiWorkspace'], (child) => { try { ctxRef.current = child } catch {} }) } catch {}
        try { ctx.inject(['layout'], (child) => { try { layoutRef.current = child.get ? child.get('layout') : child.layout } catch (error) { /* layout optional */ } }) } catch (error) { /* layout optional */ }
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-personal-agent: dictionaries')
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS, inject: () => ({}) }, AutoOpenEntry))
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: WORKBENCH_ID, locale: NS, inject: () => ({}) }, WorkbenchEntry))
        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({ name: 'conversation.session.header.actions', id: 'dsh-personal-agent-workbench', order: 5, locale: NS, inject: () => ({}) }, HeaderWorkbenchButton))
        try { ctx.inject(['sidebarRight', 'sidebarRightTabs'], (scope) => { try { const tabs = scope.get ? scope.get('sidebarRightTabs') : scope.sidebarRightTabs; if (tabs && typeof tabs.register === 'function') scope.effect(() => tabs.register({ id: STATUS_TAB_ID, kind: STATUS_KIND, title: () => '任务状态', keepMounted: true }), 'dsh-personal-agent: status tab') } catch (error) {} try { const slots = scope.get ? scope.get('slots') : scope.slots; if (slots && typeof slots.inject === 'function') slots.inject('sidebar.right.pane.tab', () => slots.register({ name: 'sidebar.right.pane.tab', key: STATUS_TAB_ID, locale: NS, inject: () => ({}) }, SecretaryStatusTab)) } catch (error) {} }) } catch (error) {}
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'dsh-personal-agent-status-rail', locale: NS, inject: () => ({}) }, FloatingStatusRail))
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'dsh-personal-agent-consult-end-overlay', locale: NS, inject: () => ({}) }, ConsultationEndOverlay))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 27, label: () => '人生搭子', locale: NS }, PanelIcon))
        try { ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({ name: 'conversation.chat.node', key: 'context', priority: -10, inject: () => ({ renderSlotChain: () => null, renderSlot: () => null }) }, ContextNodeFilter)) } catch (error) { /* chat slot optional */ }
      },
    }
  },
})
