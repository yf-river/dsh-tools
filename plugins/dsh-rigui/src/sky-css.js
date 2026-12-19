// 夜间的样式：整页夜空、深色配色与夜空里的细节
// 插在 styles.js 的深色色板后面（保持原来的层叠顺序）
export const SKY_CSS = `
.lf-host{background:#0B0E22!important}
.lf-root .lf-insight:hover,.lf-root .lf-insight.on,.lf-root .lf-where-menu button:hover,.lf-root .lf-archive-item:hover{background:var(--fill)}
.lf-root .lf-fog-hint{background:rgba(255,255,255,.1);color:#C9CEC8;box-shadow:inset 0 0 0 1px rgba(255,255,255,.08),0 4px 14px -6px rgba(0,0,0,.5)}
.lf-root .lf-insight.pinned{background:rgba(124,92,224,.16)}
.lf-root .lf-sweep-btn.pending:hover{background:rgba(30,158,106,.14)}
/* 大面板融进整页的夜空，只留一圈淡边 */
.lf-root [data-card=hero]{background:transparent!important;box-shadow:inset 0 0 0 1px rgba(170,185,255,.09)!important;text-shadow:0 1px 2px rgba(0,20,50,.18),0 2px 18px rgba(0,20,50,.3)}
/* 整页是一片夜空：贴在滚动区域顶上不动，卡片从前面滑过 */
.lf-nsky{position:sticky;top:0;left:0;display:block;width:100%;height:var(--rg-h,100vh);margin-bottom:calc(-1 * var(--rg-h,100vh));z-index:0;pointer-events:none;overflow:hidden;
  background:radial-gradient(90% 60% at 30% 0%,#25306A 0%,transparent 70%),radial-gradient(70% 50% at 90% 10%,#1E2556 0%,transparent 70%),linear-gradient(180deg,#151B40 0%,#0F1330 55%,#0B0E22 100%)}
.lf-nsky canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.lf-nsky .tw{position:absolute;width:2px;height:2px;border-radius:50%;background:#fff;box-shadow:0 0 5px 1px rgba(220,230,255,.8);opacity:0;animation:lf-tw 3.4s ease-in-out infinite;animation-delay:var(--d)}
@keyframes lf-tw{0%,100%{opacity:.9}50%{opacity:.2}}
@media (prefers-reduced-motion:reduce){.lf-root .lf-nsky .tw{animation:none;opacity:.7}}
`
