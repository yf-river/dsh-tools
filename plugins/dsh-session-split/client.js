/**
 * Session split, browser half.
 *
 * Two things the shipped Client does not do:
 *
 * 1. A Session's reading position survives leaving it and reloading the page.
 *    The core keeps positions in a memory map that a reload clears, and it
 *    stores `null` ("follow the tail") for anything within its 24px tail band —
 *    so a reader who scrolled up eight pixels comes back to the *current*
 *    floor, and content that arrived meanwhile drags them further down. This
 *    half records a content-anchored position per Session and re-asserts it
 *    when the transcript remounts.
 * 2. Two Sessions fit on one screen: drag a Session row onto the conversation
 *    and it opens beside the current one in the right column.
 */
window.__ModuleLoader__.load({
  id: '@yf-river/dsh-session-split',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Locale namespace for this plugin's own copy. */
    const NS = 'sessionSplit'
    /** Stable implementation identity for this plugin's main-panel occupant. */
    const MAIN_KEY = '@yf-river/dsh-session-split'
    /** Resource protocol serving one Session's transcript to a pane. */
    const PANE_PROTOCOL = 'sessionsplit'
    /** Resource-address prefix for one Session shown beside another. */
    const ADDRESS = 'dsh-resource://sessionsplit/session/'
    /** The pane row, present once a split is open. */
    const BOARD_SELECTOR = '.ssp-board'
    /** The single Conversation, present when no split is open. */
    const CONVERSATION_SELECTOR = '[data-conversation-content]'
    /**
     * Anything a drop can land on: the pane row, or the single Conversation
     * before any split exists.
     */
    const BLANK_SELECTOR = '.ssp-blank'
    const DROP_SELECTOR = `${BOARD_SELECTOR},${CONVERSATION_SELECTOR},${BLANK_SELECTOR}`
    /** Private drag type; a drop is ours only when this type is present. */
    const DRAG_MIME = 'application/x-dsh-session-split'
    /** `localStorage` key holding every remembered reading position. */
    const STORE_KEY = 'dsh-session-split:scroll:v1'
    /** Positions kept at most; the oldest are dropped so the record stays small. */
    const STORE_LIMIT = 300
    /** A position this close to the floor is "at the tail": leave it to tail-following. */
    const TAIL_THRESHOLD = 1
    /** Minimum milliseconds between persisted samples. */
    const SAMPLE_MS = 120
    /** Frames a restore keeps re-asserting before handing the viewport back. */
    /**
     * Frames a restore keeps trying for, about four seconds at 60Hz.
     *
     * A returning Session fills in over several frames: virtualised rows mount
     * in batches and images settle after that. A shorter budget gives up while
     * the transcript is still growing and leaves the view short of the anchor.
     * The reader's own gesture ends the restore earlier, and a restore that has
     * already settled stops after a short watch.
     */
    const RESTORE_FRAMES = 240

    /**
     * How long a landed restore keeps watching for late layout.
     *
     * A transcript that is still filling in can shift by a row's height after
     * the view first looks settled. Within this window the restore re-asserts
     * the anchor; after it, the reader's own scrolling governs.
     */
    const RESTORE_GUARD_MS = 4000

    /**
     * Frames the loop keeps watching after the position last matched.
     *
     * A returning transcript lays out over many frames, so the watch has to
     * outlast that. Each frame is cheap now — the anchor row is resolved once
     * and reused — so the budget buys correctness rather than costing response.
     */
    const RESTORE_WATCH_FRAMES = 180
    /** How long a pane waits for the Session list to name its Session, in ms. */
    const SESSION_WAIT_MS = 1200
    /** Matches the Session body element the Conversation renders. */
    const BODY_SELECTOR = '[data-conversation-content][data-conversation-session]'
    /** Matches any sidebar row that names a Session. */
    const ROW_SELECTOR = '[data-row-key^="session:"],[data-session-id]'

    const zh = {
      'tab.title': '并排会话',
      'drop.hint': '松手在右侧打开',
      'drop.self': '这是当前会话，换一个拖',
      'drop.done': '已在右侧打开',
      'drop.preview': '拖到对话区并排打开',
      'drop.untitled': '未命名会话',
      'drop.left': '松手在左侧打开',
      'drop.right': '松手在右侧打开',
      'drop.top': '松手在上方打开',
      'drop.bottom': '松手在下方打开',
      'drop.tooSmall': '这个窗格太小，放不下第二个；先关一个窗格',
      'pane.close': '关闭这个窗格',
      'pane.split': '在旁边再开一个会话',
      'picker.title': '在右侧再开一个会话',
      'space.add': '新建工作区',
      'space.rename': '重命名工作区',
      'space.discard': '关闭工作区',
      'space.untitled': '工作区',
      'space.empty': '这个桌面还是空的。把会话拖到这里，它就会成为这个桌面的第一个窗格。',
      'view.title': '多桌面',
      'view.hint': '进入后，把会话拖进面板即可分屏；点会话只会替换当前窗格。',
      'view.leave': '退出多桌面',
      'space.new': '新增桌面',
      'picker.placeholder': '搜索会话…',
      'picker.empty': '没有匹配的会话',
      'picker.untitled': '未命名会话',
    }
    const en = {
      'tab.title': 'Split session',
      'drop.hint': 'Drop to open beside',
      'drop.self': 'That is the one you are reading',
      'drop.done': 'Opened beside',
      'drop.preview': 'Drop on a conversation to open beside',
      'drop.untitled': 'Untitled session',
      'drop.left': 'Drop to open on the left',
      'drop.right': 'Drop to open on the right',
      'drop.top': 'Drop to open above',
      'drop.bottom': 'Drop to open below',
      'drop.tooSmall': 'This pane is too small for a second one; close a pane first',
      'pane.close': 'Close this pane',
      'pane.split': 'Open another session beside this one',
      'picker.title': 'Open another session on the right',
      'space.add': 'New workspace',
      'space.rename': 'Rename workspace',
      'space.discard': 'Close workspace',
      'space.untitled': 'Workspace',
      'space.empty': 'This desktop is empty. Drag a session here and it becomes its first pane.',
      'view.title': 'Desktops',
      'view.hint': 'Drag a session in to split; a click replaces the focused pane.',
      'view.leave': 'Leave desktops',
      'space.new': 'New desktop',
      'picker.placeholder': 'Search sessions…',
      'picker.empty': 'No matching sessions',
      'picker.untitled': 'Untitled session',
    }

    const CSS = `
.ssp-board{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;min-width:0;width:100%;overflow:hidden;box-sizing:border-box}
.ssp-body{display:flex;flex:1 1 auto;min-height:0;min-width:0;overflow:hidden}
.ssp-tabs{display:flex;align-items:center;gap:4px;flex:0 0 auto;height:30px;padding:4px 8px 2px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none}
.ssp-tabs::-webkit-scrollbar{display:none}
.ssp-tab{flex:0 0 auto;max-width:160px;height:22px;padding:0 10px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:22px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;transition:background 120ms var(--ds-ease-in-out,ease),color 120ms var(--ds-ease-in-out,ease)}
.ssp-tab:hover{background:var(--dsw-alias-fill-secondary,rgba(0,0,0,.05))}
.ssp-tab[data-empty="true"]{opacity:.6}
.ssp-tab[data-active="true"]{background:var(--dsw-alias-fill-primary,rgba(0,0,0,.08));color:var(--dsw-alias-label-primary)}
.ssp-tab-input{flex:0 0 auto;width:120px;height:22px;padding:0 8px;border:1px solid var(--dsw-alias-border-brand,rgba(0,120,255,.55));border-radius:6px;background:var(--dsw-alias-bg-primary,transparent);color:var(--dsw-alias-label-primary);font-size:12px;outline:none}
.ssp-tab-add{flex:0 0 auto;width:22px;height:22px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:22px;cursor:pointer}
.ssp-tab-add:hover{background:var(--dsw-alias-fill-secondary,rgba(0,0,0,.05));color:var(--dsw-alias-label-primary)}
.ssp-entry{display:flex;align-items:center;gap:8px;width:100%;padding:5px 8px;border:none;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:19px;text-align:left;cursor:pointer;transition:background 120ms var(--ds-ease-in-out,ease),color 120ms var(--ds-ease-in-out,ease)}
.ssp-entry:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.ssp-entry[data-active="true"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.ssp-entry-icon{display:inline-flex;flex:none;align-items:center;justify-content:center;width:16px;height:16px}
.ssp-entry-label{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ssp-entry-count{flex:none;color:var(--dsw-alias-label-tertiary);font-size:12px;font-variant-numeric:tabular-nums}
.ssp-blank{display:flex;flex:1 1 auto;align-items:center;justify-content:center;padding:24px}
.ssp-blank-text{color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;text-align:center;max-width:32ch}
@media (prefers-reduced-motion:reduce){.ssp-tab{transition:none}}
.ssp-slot{display:flex;flex-direction:column;flex:1 1 0;min-width:0;min-height:0;position:relative}
.ssp-slot[data-focused="true"]{box-shadow:inset 0 0 0 1px var(--dsw-alias-border-brand,rgba(0,120,255,.55))}
.ssp-slot[data-focused="true"] .ssp-pane-title{color:var(--dsw-alias-label-brand,var(--dsw-alias-label-primary))}
.ssp-group-cell{overflow:hidden}
/* While a divider is dragged both cells are positioned and their contents keep
   the size they had when the gesture began, so the browser moves an edge instead
   of re-flowing two transcripts. The clip is what the reader sees. */
.ssp-group[data-resizing='true']{position:relative}
.ssp-group[data-resizing='true']>.ssp-group-cell{overflow:hidden}
/* A frozen pane keeps its size and clips its own overflow, so moving the cell
   edge costs an edge move rather than a transcript re-flow. */
.ssp-group-cell>[data-ssp-frozen]{overflow:hidden!important;contain:strict}
/* The divider is the seam between panes and the handle that moves it. */
.ssp-divider{flex:none;position:relative;background:var(--dsw-alias-border-l4);touch-action:none;z-index:1}
.ssp-divider[data-axis='row']{width:1px;cursor:col-resize}
.ssp-divider[data-axis='column']{height:1px;cursor:row-resize}
/* Widen the grab area past the hairline without widening the seam itself. */
.ssp-divider::after{content:'';position:absolute;inset:-3px}
.ssp-divider[data-axis='row']::after{left:-3px;right:-3px;top:0;bottom:0;cursor:col-resize}
.ssp-divider[data-axis='column']::after{top:-3px;bottom:-3px;left:0;right:0;cursor:row-resize}
.ssp-divider:hover,.ssp-divider:focus-visible{background:var(--dsw-alias-brand-primary)}
.ssp-divider:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.ssp-pane{display:flex;flex-direction:column;flex:1;min-height:0}
.ssp-pane-head{display:flex;align-items:center;gap:8px;flex:none;height:36px;padding-inline:12px;border-bottom:0.5px solid var(--dsw-alias-border-l4)}
.ssp-pane-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);font-size:13px;line-height:19px}
.ssp-pane-close{flex:none;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);font-size:15px;line-height:1;cursor:pointer}
.ssp-pane-close:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.ssp-pane-split{flex:none;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);font-size:15px;line-height:1;cursor:pointer}
.ssp-pane-split:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
/* Launchers for the right-column panels a pane cannot reach through the shipped
 * Session header: the board renders only the Conversation body, so those controls are
 * absent and the panels behind them would be unreachable. Rendered as the tab's own
 * two-character mark to stay inside a 36px title row. */
.ssp-pane-tab{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;padding:0 4px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:1;cursor:pointer;white-space:nowrap}
.ssp-pane-tab:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.ssp-pane-tab[data-tab-kind='dsh-design-studio']{color:var(--dsw-alias-brand-primary)}
.ssp-pane-body{display:flex;flex-direction:column;flex:1;min-height:0}
.ssp-picker-mask{position:absolute;inset:0;z-index:30;display:flex;align-items:flex-start;justify-content:center;padding-top:80px;background:color-mix(in srgb,#000 22%,transparent)}
.ssp-picker{display:flex;flex-direction:column;width:min(420px,80%);max-height:70%;border-radius:12px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 12px 40px var(--dsw-alias-border-l2),0 0 0 1px var(--dsw-alias-border-l4);overflow:hidden}
.ssp-picker-head{padding:14px 16px 8px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:19px;font-weight:600}
.ssp-picker-input{margin:0 16px 10px;height:32px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:13px;outline:none}
.ssp-picker-input:focus{border-color:var(--dsw-alias-brand-primary)}
/* Each row is a fixed-height line: the list is scanned, not read, and the rows
   overlap if a button's own line box is left to the content. */
.ssp-picker-list{display:flex;flex-direction:column;gap:2px;overflow-y:auto;padding:0 8px 10px}
.ssp-picker-row{display:flex;align-items:center;flex:none;width:100%;height:34px;padding:0 10px;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.4;text-align:start;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ssp-picker-row:hover{background:var(--dsw-alias-bg-layer-2)}
.ssp-picker-empty{padding:4px 18px 16px;color:var(--dsw-alias-label-tertiary);font-size:12px}
.ssp-pane-body>[data-conversation-content]{flex:1;min-height:0}
.ssp-output{display:flex;flex-direction:column;flex:1;min-height:0}
.ssp-output>[data-conversation-content]{flex:1;min-height:0}
.ssp-drop{position:fixed;inset:0;z-index:60;display:none;align-items:center;justify-content:center;pointer-events:none}
/* The highlight fills the half the new pane will take, so the split is visible
   before the drop rather than only after it. */
/* The highlight is the region the new pane will take, positioned from the
   target pane's rectangle. It eases between targets so moving across a pane
   reads as one gesture rather than a series of jumps. */
.ssp-drop::before{content:'';position:absolute;left:var(--ssp-hl-left,0);top:var(--ssp-hl-top,0);width:var(--ssp-hl-width,0);height:var(--ssp-hl-height,0);border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);box-shadow:inset 0 0 0 2px var(--dsw-alias-brand-primary);transition:left 90ms var(--ds-ease-out,ease-out),top 90ms var(--ds-ease-out,ease-out),width 90ms var(--ds-ease-out,ease-out),height 90ms var(--ds-ease-out,ease-out),opacity 120ms linear;opacity:0}
.ssp-drop[data-shown='true']::before{opacity:1}
.ssp-drop[data-refuse='true']::before{opacity:0}
.ssp-drop[data-open='true']{display:flex}
.ssp-drop[data-refuse='true']{background:transparent;box-shadow:none}
.ssp-drop[data-refuse='true'] .ssp-drop-label{display:inline-flex;align-items:center;height:28px;padding:0 12px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-tertiary);box-shadow:0 2px 10px var(--dsw-alias-border-l2)}
.ssp-drop-card{display:none;flex-direction:column;gap:3px;max-width:min(420px,60vw);padding:12px 16px;border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 6px 24px var(--dsw-alias-border-l2),0 0 0 1px var(--dsw-alias-border-l4)}
.ssp-drop-card[data-shown='true']{display:flex}
/* A refused target keeps the frame so the reason stays legible, but shows only
 * the reason: a preview of something that will not open would be a lie. */
.ssp-drop[data-refuse='true'] .ssp-drop-card{display:flex}
.ssp-drop[data-refuse='true'] .ssp-drop-title,
.ssp-drop[data-refuse='true'] .ssp-drop-meta{display:none}
.ssp-drop-title{color:var(--dsw-alias-label-primary);font-size:13px;line-height:19px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ssp-drop-meta{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.ssp-drop-card .ssp-drop-label{margin-top:6px;align-self:flex-start;height:auto;padding:0;background:none;box-shadow:none;color:var(--dsw-alias-brand-primary);font-size:12px;line-height:18px}
.ssp-drop-label{display:inline-flex;align-items:center;height:28px;padding:0 12px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 2px 10px var(--dsw-alias-border-l2);font-size:12px;line-height:18px}
/*
 * The seam between the two conversations.
 *
 * Two transcripts side by side read as one column of text: each has its own
 * header and composer, but nothing separates the bodies, so the eye crosses
 * from the end of one answer into the start of the next. The right column draws
 * the hairline the rest of the shell uses between panes, and both sides keep a
 * matching gutter so the two text columns sit the same distance from it.
 */
[data-rightbar-col] .ssp-output{border-inline-start:0.5px solid var(--dsw-alias-border-l4)}
/* A row that can be dragged must not also start a text selection: the first few
 * pixels of a drag are ambiguous, and the browser resolves it by selecting the
 * row's label instead of carrying the row.
 *
 * A pane carries the same attribute and holds a transcript the reader copies
 * from. Matching panes here made all of every pane unselectable, which reads as
 * broken text rather than as a drag affordance, so the selector stops at the
 * pane and covers only the rows outside the board. */
[data-row-key^='session:'],[data-session-id]:not(.ssp-slot){user-select:none}
`

    /* ------------------------------------------------------------------ *
     * Addresses
     * ------------------------------------------------------------------ */

    /**
     * Compose the resource address naming one Session to show beside another.
     * @param sessionId - the Session to display.
     * @returns the canonical resource address.
     */
    function addressOf(sessionId) {
      return `${ADDRESS}${encodeURIComponent(sessionId)}`
    }

    /**
     * Read the Session a resource address names.
     * @param value - a possible split-view address.
     * @returns the Session id, or undefined for any other address.
     */
    function parseAddress(value) {
      if (typeof value !== 'string' || !value.startsWith(ADDRESS)) return undefined
      const encoded = value.slice(ADDRESS.length)
      if (encoded === '' || encoded.includes('/') || encoded.includes('?')) return undefined
      try {
        const decoded = decodeURIComponent(encoded)
        return decoded === '' ? undefined : decoded
      } catch {
        return undefined
      }
    }

    /* ------------------------------------------------------------------ *
     * Position record
     * ------------------------------------------------------------------ */

    /**
     * Read the whole position record.
     *
     * `localStorage` throws when storage is unavailable (private window, blocked
     * origin) and a corrupt record must not break the transcript, so every
     * failure degrades to "nothing remembered".
     * @returns Session id -> remembered position.
     */
    function readStore() {
      try {
        const text = window.localStorage.getItem(STORE_KEY)
        if (text === null) return {}
        const parsed = JSON.parse(text)
        return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : {}
      } catch {
        return {}
      }
    }

    /**
     * Persist the position record, keeping only the most recently touched entries.
     * @param record - Session id -> remembered position.
     */
    function writeStore(record) {
      try {
        const entries = Object.entries(record)
        if (entries.length > STORE_LIMIT) {
          entries.sort((left, right) => (right[1]?.at ?? 0) - (left[1]?.at ?? 0))
          record = Object.fromEntries(entries.slice(0, STORE_LIMIT))
        }
        window.localStorage.setItem(STORE_KEY, JSON.stringify(record))
      } catch {
        // A full or blocked store costs the remembered positions, not the Session.
      }
    }

    /* ------------------------------------------------------------------ *
     * Transcript geometry
     * ------------------------------------------------------------------ */

    /**
     * Whether a body belongs to the centre column rather than the split view.
     *
     * The same Session can be on screen twice; one remembered position shared by
     * two scrollers would make each drag the other around.
     * @param body - an element carrying `data-conversation-session`.
     * @returns true for the centre column's Conversation.
     */
    function isCentre(body) {
      // A pane's transcript is not the centre column: the board renders the same
      // Conversation inside each pane, and counting one of those as centred makes
      // the reader's own Session look like a pane.
      if (body.closest('[data-pane-id]') !== null) return false
      if (body.closest('[data-global-panel]') !== null) return false
      return body.closest('[data-rightbar-col]') === null
    }

    /**
     * Find the centre column's mounted Conversation body.
     * @returns the body element, or undefined when the centre shows no Session.
     */
    function centreBody() {
      for (const body of document.querySelectorAll(BODY_SELECTOR)) {
        if (isCentre(body)) return body
      }
      return undefined
    }

    /**
     * Measure where the reader is, anchored to content rather than to pixels:
     * the first visible anchor row keeps its offset when layout above it changes.
     * @param scroller - the transcript scroll container.
     * @returns the position record, or undefined when the transcript has no rows.
     */
    function capture(scroller) {
      const box = scroller.getBoundingClientRect()
      const floor = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      for (const row of scroller.querySelectorAll('[data-chat-anchor-key]:not([hidden]):not([hidden] *)')) {
        if (row.getBoundingClientRect().bottom <= box.top) continue
        const anchorKey = row.dataset.chatAnchorKey
        if (anchorKey === undefined) continue
        return {
          anchorKey,
          anchorTop: row.getBoundingClientRect().top - box.top,
          scrollTop: scroller.scrollTop,
          tail: floor - scroller.scrollTop,
          at: Date.now(),
        }
      }
      return undefined
    }

    /**
     * Find a remembered anchor row in the mounted transcript.
     * @param scroller - the transcript scroll container.
     * @param anchorKey - the row key recorded with the position.
     * @returns the row, or undefined when that row is no longer rendered.
     */
    function findAnchor(scroller, anchorKey) {
      for (const row of scroller.querySelectorAll('[data-chat-anchor-key]:not([hidden]):not([hidden] *)')) {
        if (row.dataset.chatAnchorKey === anchorKey) return row
      }
      return undefined
    }

    /**
     * Re-assert one remembered position until the transcript stops moving.
     *
     * The first frames land on the row; later ones correct for content that was
     * still laying out (images, folds, lazily mounted rows). A wheel, touch, or
     * key gesture stops the restore at once — a reader who starts scrolling owns
     * the viewport, and the restore must never fight them.
     * @param scroller - the transcript scroll container.
     * @param saved - the remembered position.
     * @param onStop - called when a reader gesture takes the viewport back.
     * @returns a disposer that stops the restore.
     */
    function restorePosition(scroller, saved, onStop) {
      let stopped = false
      let frames = 0
      let stallDirection = 0
      let stallFrames = 0
      let expected = null
      let watched = 0
      const stop = () => {
        if (stopped) return
        stopped = true
        onStop?.()
      }
      const intent = { passive: true, once: true }
      scroller.addEventListener('wheel', stop, intent)
      scroller.addEventListener('touchstart', stop, intent)
      scroller.addEventListener('pointerdown', stop, intent)
      scroller.addEventListener('keydown', stop, intent)

      let anchor = findAnchor(scroller, saved.anchorKey)
      const tick = () => {
        if (stopped) return
        // `findAnchor` walks every mounted row, and a long transcript has
        // hundreds. Scanning per frame for four seconds is what made a Session
        // switch feel frozen, so a resolved row is reused while it stays in the
        // document. A row that was not mounted yet, or that the transcript has
        // since replaced, is looked up again.
        if (anchor === undefined || !anchor.isConnected) anchor = findAnchor(scroller, saved.anchorKey)
        let delta
        if (anchor === undefined) {
          // The anchored row is not mounted yet — the transcript is still
          // filling in — so there is nothing to measure against. Waiting is the
          // only correct move: the raw offset would be clamped by a content
          // height that is still growing, which lands the view a screen or more
          // away from where the reader left it.
          if (++frames >= RESTORE_FRAMES) return
          requestAnimationFrame(tick)
          return
        }
        const box = scroller.getBoundingClientRect()
        delta = (anchor.getBoundingClientRect().top - box.top) - saved.anchorTop
        if (Math.abs(delta) > 0.5) {
          const before = scroller.scrollTop
          scroller.scrollTop += delta
          // The scroller clamps at its own ends: near the top it cannot go above
          // its first reachable offset, and near the floor it cannot pass the
          // last. A correction that changes nothing is therefore unreachable at
          // this content height, and retrying only holds the view at the clamp
          // while the frame budget drains.
          if (scroller.scrollTop === before) {
            if (stallDirection === Math.sign(delta) && ++stallFrames >= 3) return
            stallDirection = Math.sign(delta)
          } else {
            stallDirection = 0
            stallFrames = 0
          }
          // Another writer may move the scroller between frames. The Client
          // re-lands its own position while the transcript mounts, and it is the
          // owner of that viewport: correcting against it produces an endless
          // exchange in which the Client always writes last. When the frame
          // after a correction no longer holds what this half wrote, the Client
          // has taken over, so the restore yields and adopts its landing.
          if (expected !== null && Math.abs(before - expected) > 0.5) {
            onStop?.()
            return
          }
          expected = scroller.scrollTop
        }
        // A returning transcript lays out over several more frames, so the loop
        // keeps checking after it first looks settled. It does not keep scanning
        // every frame: a correction has just been written, so the next look can
        // wait long enough for layout to have changed.
        if (++frames >= RESTORE_FRAMES) return
        if (Math.abs(delta) <= 0.5) {
          if (++watched > RESTORE_WATCH_FRAMES) return
        } else {
          watched = 0
        }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)

      return () => {
        stop()
        scroller.removeEventListener('wheel', stop)
        scroller.removeEventListener('touchstart', stop)
        scroller.removeEventListener('pointerdown', stop)
        scroller.removeEventListener('keydown', stop)
      }
    }

    /* ------------------------------------------------------------------ *
     * Reading-position memory
     * ------------------------------------------------------------------ */

    /**
     * Remember every centre-column transcript's position and put it back when a
     * transcript mounts.
     *
     * The decisive detail is *when* a position is taken. The built-in memory
     * samples on a timer and on `scrollend`, so a wheel gesture followed at once
     * by a Session click is never seen; here the click itself saves the current
     * position synchronously, before the switch begins.
     * @returns a disposer that stops observing and writes the record once more.
     */
    function installScrollMemory() {
      const record = readStore()
      let active
      let stopRestore
      let lastSample = 0
      let dirty = false
      let scheduled = false
      /**
       * Whether the viewport is being driven rather than read.
       *
       * While a remembered position is being restored, the Client's own
       * tail-follow also moves the scroller — it runs before this half gets a
       * chance to land the row. Sampling those frames would record the floor as
       * the reader's choice and erase the very position being restored, so
       * nothing is sampled until the restore lands or the reader takes over.
       */
      let restoring = false
      let restoreDeadline = null
      /**
       * Whether the reader has touched this Session's transcript since it
       * mounted.
       *
       * The Client moves the scroller by itself: it restores, it animates fold
       * batches, and it re-lands the floor whenever content arrives below. Any
       * of those can leave the viewport at the floor, and recording that would
       * replace the position being restored with the floor itself — which is
       * exactly the drift this half exists to remove. So a position is
       * remembered only after a deliberate gesture, and the permission is
       * withdrawn on every Session change.
       */
      let gesture = false

      const endRestore = () => {
        restoring = false
        if (restoreDeadline !== null) {
          window.clearTimeout(restoreDeadline)
          restoreDeadline = null
        }
      }

      /** Write the record out on the next frame at most once. */
      const flush = () => {
        if (!dirty) return
        dirty = false
        try {
          writeStore(record)
        } catch {
          // `writeStore` already degrades; this keeps a throw out of the handler.
        }
      }

      /**
       * Write the record out now.
       *
       * `flush` coalesces a pending sample; this one is used where the record
       * was just updated outside the sampling path and no flush is pending.
       * Reusing `flush` there would read `dirty` as false and quietly keep the
       * previous on-disk position.
       */
      const flushNow = () => {
        dirty = false
        try {
          writeStore(record)
        } catch {
          // Same degradation as `flush`.
        }
      }
      const schedule = () => {
        dirty = true
        if (scheduled) return
        scheduled = true
        requestAnimationFrame(() => { scheduled = false; flush() })
      }

      /**
       * Save the currently adopted transcript's position.
       *
       * Nothing is recorded while a restore is in flight: those frames are
       * movement this half caused, and recording them would replace the position
       * being restored with wherever the motion happened to stop.
       * @param force - write the record now instead of on the next frame.
       */
      const saveActive = (force) => {
        if (restoring) return
        captureActive(force)
      }

      /**
       * Record the position only when the reader owns the viewport.
       *
       * With no gesture on this mount, the scroller sits wherever the Client put
       * it; recording that would turn the Client's own landings into remembered
       * positions. A Session the reader never touched keeps its previous entry.
       * @param force - write the record now instead of on the next frame.
       */
      const saveByReader = (force) => {
        if (!gesture) return
        saveActive(force)
      }

      /**
       * Record the adopted transcript's position unconditionally.
       * @param force - write the record now instead of on the next frame.
       */
      const captureActive = (force) => {
        if (active === undefined || !active.scroller.isConnected) return
        const position = capture(active.scroller)
        if (position === undefined) return
        record[active.sessionId] = position
        if (force) flushNow()
        else schedule()
      }

      /**
       * Adopt the mounted centre transcript, restoring it when it is new.
       *
       * A reader who was exactly at the floor asked to follow the tail: the
       * Client already lands there, and new content below is what they came
       * back for. Only positions genuinely above the floor are re-asserted.
       */
      const reconcile = () => {
        const body = centreBody()
        const sessionId = body?.getAttribute('data-conversation-session')
        const scroller = body?.querySelector('[data-conversation-scroll]')
        if (sessionId === undefined || sessionId === null || scroller === undefined || scroller === null) return
        if (active !== undefined && active.scroller === scroller && active.sessionId === sessionId) return

        // Leaving a Session: take its position before its DOM goes away, but
        // only if the reader set it. A Session shown and left without a gesture
        // keeps whatever it was last remembered at. The write is forced: the
        // departing transcript is measurable only synchronously here, so a
        // deferred flush would run after its DOM is gone and persist a stale
        // record instead.
        if (gesture) captureActive(true)
        stopRestore?.()
        stopRestore = undefined
        endRestore()
        gesture = false
        active = { scroller, sessionId }

        const saved = record[sessionId]
        // `scrollTop === 0` is a real position — the top of the transcript — not
        // a missing reading, so only the tail band is excluded here.
        if (saved === undefined || saved.tail <= TAIL_THRESHOLD) return
        restoring = true
        restoreDeadline = window.setTimeout(() => { endRestore() }, RESTORE_GUARD_MS)
        stopRestore = restorePosition(scroller, saved, () => {
          // The reader scrolled: the restore is over and their gesture is the
          // position from now on.
          endRestore()
          gesture = true
        })
      }

      const onScroll = (event) => {
        const target = event.target
        if (!(target instanceof Element) || !target.hasAttribute('data-conversation-scroll')) return
        const body = target.closest(BODY_SELECTOR)
        if (body === null || body.getAttribute('data-conversation-session') !== active?.sessionId) return
        // A restore in flight owns the scroller: its frames are the Client's
        // tail-follow and this half's landing, not the reader's choice.
        if (restoring) return
        // A scroll this half cannot attribute to a gesture is still evidence the
        // reader moved the window: dragging the scrollbar, or a client that
        // scrolls programmatically, raises no wheel. The one movement that is
        // not the reader's is the Client's own tail-follow, which only ever
        // lands at the floor — so a scroll above the floor is adopted as a
        // gesture, and a floor landing waits for a gesture actually observed.
        if (!gesture) {
          const probe = capture(target)
          if (probe === undefined || probe.tail <= TAIL_THRESHOLD) return
          gesture = true
        }
        // Sampling faster than this only costs writes; the newest position is
        // still captured in memory on every event, so a click never sees a stale one.
        const now = Date.now()
        const position = capture(target)
        if (position === undefined) return
        record[active.sessionId] = position
        if (now - lastSample >= SAMPLE_MS) { lastSample = now; schedule() }
      }

      const onScrollEnd = (event) => {
        const target = event.target
        if (!(target instanceof Element) || !target.hasAttribute('data-conversation-scroll')) return
        if (target.closest(BODY_SELECTOR)?.getAttribute('data-conversation-session') !== active?.sessionId) return
        if (restoring) { endRestore(); stopRestore = undefined; return }
        saveByReader(true)
      }

      // A wheel, touch, or key gesture is what makes the position the reader's
      // own. Tracked before the scroll it causes, so the first sample counts.
      const onGesture = (event) => {
        const target = event.target
        if (!(target instanceof Element) || target.closest(BODY_SELECTOR) === null) return
        gesture = true
      }

      // A row press is the last moment the departing transcript is still
      // measurable: the switch unmounts it synchronously afterwards.
      const onRowPress = (event) => {
        const target = event.target
        if (!(target instanceof Element) || target.closest(ROW_SELECTOR) === null) return
        // The press also cancels an in-flight restore: the reader chose to leave.
        endRestore()
        saveByReader(true)
      }

      let frame = null
      const observer = new MutationObserver(() => {
        if (frame !== null) return
        frame = requestAnimationFrame(() => { frame = null; reconcile() })
      })
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-conversation-session'],
      })
      document.addEventListener('scroll', onScroll, true)
      document.addEventListener('scrollend', onScrollEnd, true)
      document.addEventListener('wheel', onGesture, { capture: true, passive: true })
      document.addEventListener('touchstart', onGesture, { capture: true, passive: true })
      document.addEventListener('pointerdown', onRowPress, true)
      document.addEventListener('keydown', onRowPress, true)
      const onHide = () => { saveByReader(true) }
      window.addEventListener('pagehide', onHide)

      // A Session can already be mounted when the plugin loads.
      reconcile()

      return () => {
        observer.disconnect()
        if (frame !== null) cancelAnimationFrame(frame)
        document.removeEventListener('scroll', onScroll, true)
        document.removeEventListener('scrollend', onScrollEnd, true)
        document.removeEventListener('wheel', onGesture, { capture: true })
        document.removeEventListener('touchstart', onGesture, { capture: true })
        document.removeEventListener('pointerdown', onRowPress, true)
        document.removeEventListener('keydown', onRowPress, true)
        window.removeEventListener('pagehide', onHide)
        stopRestore?.()
        // `saveByReader(true)` writes synchronously when the reader owns the
        // position, so no deferred flush is needed after it.
        saveByReader(true)
        endRestore()
      }
    }

    /* ------------------------------------------------------------------ *
     * Dragging one Session onto the conversation
     * ------------------------------------------------------------------ */

    /**
     * Make Session rows draggable and accept a drop on a Conversation.
     *
     * The shipped rows are HTML5-draggable only while the Workspace grants
     * manual reorder, which it does not here, so this half supplies the trigger
     * itself and carries a private MIME type. A drop is ours only when that type
     * is present, which leaves the Workspace's own reorder untouched.
     * @param strings - localized copy for the drop target and its refusals.
     * @param titleOf - resolves a Session id to its display title.
     * @param onAccepted - called with the dragged Session id.
     * @returns a disposer that removes every listener and the overlay.
     */
    /** Teardown of the previous row-handler install, released by the next one. */
    let disposeRowDrag = null

    function installRowDrag(strings, titleOf, onAccepted, onBoard, onLeave) {
      // A reload can install these handlers again before the previous cleanup runs.
      // Two live handlers would both answer a click, and the stale one would veto it.
      disposeRowDrag?.()
      const adopted = new Set()
      const overlay = document.createElement('div')
      overlay.className = 'ssp-drop'
      overlay.dataset.open = 'false'
      overlay.setAttribute('aria-hidden', 'true')
      // The drop target shows *what* will open, not only that something will:
      // a bare outline says a drop is possible without saying what it does.
      const card = document.createElement('div')
      card.className = 'ssp-drop-card'
      const cardTitle = document.createElement('div')
      cardTitle.className = 'ssp-drop-title'
      const cardMeta = document.createElement('div')
      cardMeta.className = 'ssp-drop-meta'
      const text = document.createElement('span')
      text.className = 'ssp-drop-label'
      text.textContent = strings.hint
      card.append(cardTitle, cardMeta, text)
      overlay.append(card)
      document.body.appendChild(overlay)

      /** The Session currently being dragged, kept because `getData` is empty during `dragover`. */
      let draggingId
      /** Clears the refusal styling once the reader leaves or drops. */
      /**
       * Write the drop target's copy, only when it changes.
       *
       * `dragover` fires dozens of times per drag, and every write to
       * `textContent` or a `data-` attribute invalidates style for the whole
       * overlay. Writing unconditionally made the drag itself stutter, so the
       * current state is compared first and a repeat costs nothing.
       * @param message - the label to show.
       * @param refusing - whether this target will decline the drop.
       */
      let saidMessage
      let saidRefuse
      let saidSide
      let saidBox
      /**
       * Place the highlight on the region the new pane will occupy.
       *
       * The highlight is the pane's own rectangle cut in half on the drop side,
       * not half the screen: with several panes open, a screen-wide band says
       * nothing about which pane is about to split or where the seam will land.
       * @param box - the target pane's rectangle, or null to hide the highlight.
       * @param side - the side the new pane takes.
       */
      const placeHighlight = (box, side) => {
        if (box === null) {
          overlay.dataset.shown = 'false'
          return
        }
        const vertical = side === 'left' || side === 'right'
        const width = vertical ? box.width / 2 : box.width
        const height = vertical ? box.height : box.height / 2
        const left = side === 'right' ? box.left + box.width / 2 : box.left
        const top = side === 'bottom' ? box.top + box.height / 2 : box.top
        overlay.dataset.shown = 'true'
        overlay.style.setProperty('--ssp-hl-left', `${left}px`)
        overlay.style.setProperty('--ssp-hl-top', `${top}px`)
        overlay.style.setProperty('--ssp-hl-width', `${width}px`)
        overlay.style.setProperty('--ssp-hl-height', `${height}px`)
      }
      const say = (message, refusing, side, box) => {
        const key = box === null || box === undefined
          ? ''
          : `${Math.round(box.left)}:${Math.round(box.top)}:${Math.round(box.width)}:${Math.round(box.height)}`
        if (message === saidMessage && refusing === saidRefuse && side === saidSide && key === saidBox) return
        saidMessage = message
        saidRefuse = refusing
        saidSide = side
        saidBox = key
        overlay.dataset.side = side ?? ''
        placeHighlight(refusing ? null : (box ?? null), side)
        text.textContent = message
        overlay.dataset.refuse = refusing ? 'true' : 'false'
        // The preview describes a drop that will happen. A refused target shows
        // only why it refuses, so the card steps aside instead of offering a
        // preview of something that will not open.
        card.dataset.shown = refusing ? 'false' : 'true'
      }

      /**
       * Fill the preview card from the dragged row.
       * @param sessionId - the Session being carried.
       */
      const describe = (sessionId) => {
        const title = titleOf(sessionId)
        cardTitle.textContent = title === undefined || title === '' ? strings.untitled : title
        cardMeta.textContent = strings.preview
      }

      /**
       * Read the Session id a row element names.
       *
       * Two row shapes exist: the Workspace row keys itself `session:<id>`, and
       * a plugin board row carries `data-session-id` directly.
       * @param node - the row element.
       * @returns the Session id, or undefined for any other element.
       */
      const sessionOfRow = (node) => {
        const keyed = node.getAttribute('data-row-key')
        if (keyed !== null && keyed.startsWith('session:')) return keyed.slice('session:'.length)
        const direct = node.getAttribute('data-session-id')
        return direct === null || direct === '' ? undefined : direct
      }

      /** The Session the centre pane is showing, if one is mounted. */
      const onCentre = () => centreBody()?.getAttribute('data-conversation-session') ?? undefined

      /** Adopt every Session row the Workspace did not already make draggable. */
      const adoptRows = () => {
        for (const node of document.querySelectorAll('[draggable="false"]')) {
          if (node.matches(ROW_SELECTOR) === false) continue
          // A pane matches the row selector and is not a row: making it draggable
          // turns a text selection inside it into carrying the whole pane.
          if (node.closest(BOARD_SELECTOR) !== null) continue
          if (sessionOfRow(node) === undefined) continue
          node.setAttribute('draggable', 'true')
          adopted.add(node)
        }
      }

      const onDragStart = (event) => {
        const target = event.target
        if (!(target instanceof Element)) return
        const row = target.closest(ROW_SELECTOR)
        if (row === null) return
        const sessionId = sessionOfRow(row)
        if (sessionId === undefined) return
        if (event.dataTransfer === null) return
        event.dataTransfer.setData(DRAG_MIME, sessionId)
        // The drop opens a second pane and never moves the row it came from, so
        // the gesture is a copy. Rows that other plugins also arm (the pinned
        // list moves its entries) have already declared `move` on this transfer,
        // and a copy-only allowance there makes the browser refuse the drop with
        // no event at all. Allowing both keeps ours a copy while still accepting
        // a transfer another handler marked as a move.
        event.dataTransfer.effectAllowed = 'copyMove'
        // A drag that crosses the transcript leaves the browser's own text
        // selection behind it, so the pane the reader came from ends up
        // highlighted. Nothing is being selected here — the row is being
        // carried — so the selection is dropped as the drag begins.
        window.getSelection()?.removeAllRanges()
        // `dragstart` is the only moment the payload is readable, so the id is
        // remembered here; `dragover` has to decide whether to promise a drop
        // before that data is available again.
        draggingId = sessionId
        describe(sessionId)
      }

      const isOurs = (event) => Array.from(event.dataTransfer?.types ?? []).includes(DRAG_MIME)

      /**
       * Which side of the board the pointer is on.
       *
       * The board is the whole centre column, so its midpoint is what decides
       * whether the new pane lands to the left of the existing ones or to the
       * right. Measuring the board rather than the pointer's arrival order is
       * what makes the gesture repeatable: the same drop point always produces
       * the same arrangement.
       * @param clientX - pointer position in viewport coordinates.
       * @returns `left` or `right`.
       */
      /**
       * Resolve a pointer position to a drop target and a side.
       *
       * The drop addresses the pane under the pointer, not the board as a whole:
       * with several panes open, the reader is pointing at one of them, and a
       * drop that split the whole board instead would rearrange everything they
       * had arranged. The side comes from which third of that pane the pointer
       * is nearest an edge of, so a pane can be split on any of its four sides.
       * @param clientX - pointer position in viewport coordinates.
       * @param clientY - pointer position in viewport coordinates.
       * @returns the target pane id (undefined for the plain Conversation) and
       * the side the new pane takes.
       */
      const resolveDrop = (clientX, clientY) => {
        const pane = paneUnder(clientX, clientY)
        const box = pane === null
          ? ((document.querySelector(BOARD_SELECTOR) ?? document.querySelector(CONVERSATION_SELECTOR))
              ?.getBoundingClientRect() ?? null)
          : pane.getBoundingClientRect()
        if (box === null) return { targetId: undefined, side: clientX < window.innerWidth / 2 ? 'left' : 'right' }
        const acrossX = box.width === 0 ? 0.5 : (clientX - box.left) / box.width
        const acrossY = box.height === 0 ? 0.5 : (clientY - box.top) / box.height
        // The dominant offset decides the axis, and its sign decides the side.
        //
        // Picking the nearest edge instead makes a pane's proportions change the
        // answer: in a wide, short pane a pointer near the bottom is still
        // "closer to the left edge" as a share of width, so the reader aiming
        // below gets a vertical split. Measuring how far the pointer is from the
        // pane's centre, as a share of each axis, asks the question the pointer
        // is actually answering: which way am I leaning?
        const offsetX = acrossX - 0.5
        const offsetY = acrossY - 0.5
        const side = Math.abs(offsetX) >= Math.abs(offsetY)
          ? (offsetX < 0 ? 'left' : 'right')
          : (offsetY < 0 ? 'top' : 'bottom')
        const targetId = pane === null ? undefined : pane.getAttribute('data-pane-id') ?? undefined
        // Settle the axis here, at the same moment the highlight is drawn: the
        // pane may be too short for the axis the pointer leans towards, and the
        // commit flips it. Deciding it twice is what made the preview promise a
        // pane on the right and the drop deliver one below.
        return { targetId, side: settleSide(side, box), box }
      }

      /**
       * The pane containing a point.
       *
       * Tested against the panes' own boxes rather than `elementFromPoint`: the
       * element under the pointer is often a scroller or a message row, and a
       * hit that fails to resolve would silently fall back to splitting the whole
       * board, which is a different arrangement than the reader pointed at.
       * @param clientX - pointer position.
       * @param clientY - pointer position.
       * @returns the pane element, or null when the point is not inside any pane.
       */
      function paneUnder(clientX, clientY) {
        // Boxes share their edges: the right edge of one pane is the left edge of
        // the next. Testing `<=` on both sides makes the pointer on a seam belong
        // to whichever pane happens to come first in the document, which is not
        // the pane the reader is aiming at. The nearest centre wins, so a pointer
        // on a seam resolves to the pane it is most obviously inside.
        let best = null
        let bestDistance = Infinity
        for (const pane of document.querySelectorAll('[data-pane-id]')) {
          const box = pane.getBoundingClientRect()
          const inside = clientX >= box.left && clientX <= box.right
            && clientY >= box.top && clientY <= box.bottom
          if (!inside) continue
          const dx = clientX - (box.left + box.width / 2)
          const dy = clientY - (box.top + box.height / 2)
          const distance = (dx * dx) / Math.max(1, box.width * box.width) + (dy * dy) / Math.max(1, box.height * box.height)
          if (distance < bestDistance) { bestDistance = distance; best = pane }
        }
        return best
      }

      const labelFor = (side) => {
        if (side === 'left') return strings.left
        if (side === 'right') return strings.right
        if (side === 'top') return strings.top
        return strings.bottom
      }

      const onDragOver = (event) => {
        if (!isOurs(event)) return
        const target = event.target
        const inside = target instanceof Element ? target.closest(DROP_SELECTOR) : null
        if (inside === null) {
          overlay.dataset.open = 'false'
          return
        }
        // Dropping a Session onto the pane already showing it would be a second
        // viewport onto one transcript, so that target refuses and says why.
        const self = draggingId !== undefined && draggingId === onCentre()
        const { side, box } = resolveDrop(event.clientX, event.clientY)
        const tooSmall = side === null
        // Without `preventDefault` the browser never fires `drop`, and
        // `getData` stays empty during `dragover` by design.
        event.preventDefault()
        if (event.dataTransfer !== null) {
          // `dropEffect` must be one the transfer actually allows. The pinned list
          // marks its drags as a move, and answering `copy` to such a transfer is
          // rejected outright: the browser then fires no `drop` at all, so the
          // gesture looks ignored rather than refused.
          const allowed = event.dataTransfer.effectAllowed
          const copyAllowed = allowed !== 'move' && allowed !== 'none' && allowed !== 'uninitialized'
          event.dataTransfer.dropEffect = self || tooSmall ? 'none' : (copyAllowed ? 'copy' : 'move')
        }
        // A pane with no room for a second one says so before the drop, so the
        // gesture never promises a pane it cannot deliver.
        if (tooSmall) say(strings.tooSmall, true, side, null)
        else say(self ? strings.self : labelFor(side), self, side, box)
        overlay.dataset.open = 'true'
      }

      const onDragLeave = (event) => {
        if (event.relatedTarget === null) { overlay.dataset.open = 'false'; say(strings.hint, false) }
      }

      const onDrop = (event) => {
        if (!isOurs(event)) { overlay.dataset.open = 'false'; return }
        const target = event.target
        const inside = target instanceof Element ? target.closest(DROP_SELECTOR) : null
        if (inside === null) return
        event.preventDefault()
        const sessionId = event.dataTransfer?.getData(DRAG_MIME)
        if (sessionId === undefined || sessionId === '') return
        if (sessionId === onCentre()) { say(strings.hint, false); return }
        const { targetId, side } = resolveDrop(event.clientX, event.clientY)
        // The drop either opens a pane or explains why it did not, so a refused
        // target never looks like a gesture that was simply ignored.
        if (side === null) { say(strings.tooSmall, true); overlay.dataset.open = 'true'; return }
        const outcome = onAccepted(sessionId, targetId, side)
        if (outcome === false) {
          // Kept on screen, unlike a successful drop: the reader needs to know
          // why nothing opened, and the overlay is the only place that can say it.
          say(strings.tooSmall, false)
          overlay.dataset.open = 'true'
          overlay.dataset.sticky = 'true'
          window.setTimeout(() => {
            if (overlay.dataset.sticky !== 'true') return
            overlay.dataset.sticky = 'false'
            overlay.dataset.open = 'false'
          }, 2600)
        } else {
          overlay.dataset.open = 'false'
        }
      }

      const onDragEnd = () => {
        draggingId = undefined
        // A refused drop put its reason on screen; `dragend` fires right after and
        // would wipe it, so the overlay is left alone while that notice is up.
        if (overlay.dataset.sticky === 'true') return
        overlay.dataset.open = 'false'
        say(strings.hint, false)
      }

      /**
       * Turn a sidebar click into "show this Session in the focused pane".
       *
       * With a split open the centre column is the board, so the sidebar's normal
       * meaning — open this in the centre — would unmount the board and throw away
       * the arrangement. Capturing the click keeps the reader's layout intact and
       * changes only the pane they last touched.
       * @param event - the click.
       */
      const onClickRow = (event) => {
        const t0 = event.target
        if (!onBoard()) return
        if (event.defaultPrevented) return
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        const target = event.target
        if (!(target instanceof Element)) return
        // Panes in this board carry `data-session-id` too, so the shared row selector
        // resolves a click anywhere in a pane to "a Session row" and the view would
        // close on any click at all. Only rows outside the board navigate.
        if (target.closest(BOARD_SELECTOR) !== null) return
        const row = target.closest(ROW_SELECTOR)
        if (row === null) return
        // Row controls (pin, rename, delete) are not navigation.
        if (target.closest('button, [role="button"], input, a') !== null && row.contains(target.closest('button, [role="button"], input, a'))) return
        const sessionId = sessionOfRow(row)
        if (sessionId === undefined) return
        // A row click is navigation, not arrangement. The desktops are a place the
        // reader steps out of to read one Session, so the click leaves the view and
        // is passed on untouched: the shell's own handler opens the Session, exactly
        // as it does when the view was never entered. Arrangements stay saved.
        onLeave()
      }

      adoptRows()
      const observer = new MutationObserver(() => { adoptRows() })
      observer.observe(document.body, { childList: true, subtree: true })
      document.addEventListener('dragstart', onDragStart, true)
      document.addEventListener('dragover', onDragOver, true)
      document.addEventListener('dragleave', onDragLeave, true)
      document.addEventListener('drop', onDrop, true)
      document.addEventListener('dragend', onDragEnd, true)
      document.addEventListener('click', onClickRow, true)

      const dispose = () => {
        document.removeEventListener('click', onClickRow, true)
        observer.disconnect()
        overlay.remove()
        document.removeEventListener('dragstart', onDragStart, true)
        document.removeEventListener('dragover', onDragOver, true)
        document.removeEventListener('dragleave', onDragLeave, true)
        document.removeEventListener('drop', onDrop, true)
        document.removeEventListener('dragend', onDragEnd, true)
        for (const node of adopted) {
          if (node.isConnected) node.setAttribute('draggable', 'false')
        }
        adopted.clear()
        if (disposeRowDrag === dispose) disposeRowDrag = null
      }
      disposeRowDrag = dispose
      return dispose
    }

    /* ------------------------------------------------------------------ *
     * Rendering
     * ------------------------------------------------------------------ */

    /** Fixed Chat selection used by an embedded Conversation occurrence. */
    function FixedChatConversationView(props) {
      return h(React.Fragment, null, props.renderSlot('conversation.session', { view: 'chat' }))
    }

    /**
     * Render one Session's Conversation in the right column.
     *
     * The phase rule is the shipped Conversation panel's own: it decides between
     * an empty Session's hero frame and its transcript.
     * @param props - the slot's standard kit and render seats.
     * @returns the embedded Conversation.
     */
    function SplitConversation({ sessionId, useSession, useConversation, useSessions, renderFactorySlot }) {
      const session = useSession(value => value)
      const conversation = useConversation(value => value)
      const active = conversation.activeTargets.size > 0
        || (!session.blank && !session.awaitingFirstTurn)
        || session.running
      const shellPhase = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank'
      const summaryBlank = useSessions(state => state.byId[sessionId]?.blank)
      const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true
      const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true)
      const phase = settling ? 'settling' : hero ? 'hero' : 'active'
      return h('div', { className: 'ssp-output' },
        renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero }, {
          slots: { views: FixedChatConversationView },
        }))
    }

    /* ------------------------------------------------------------------ *
     * Layout tree
     * ------------------------------------------------------------------ */

    /**
     * A split layout is a tree: leaves show one Session, inner nodes divide
     * their children along one axis. A row of panes cannot express what a
     * terminal multiplexer does — splitting only one of several panes, half
     * vertically and half horizontally — so the tree is the model, not a list.
     */
    /** Legacy single-layout key; read once to seed the first workspace. */
    const LAYOUT_STORE_KEY = 'dsh-session-split:layout:v1'
    /** Workspaces and which one is showing. */
    const WORKSPACE_STORE_KEY = 'dsh-session-split:workspaces:v1'
    /** Workspaces kept before the least recently used empty one is dropped. */
    const WORKSPACE_LIMIT = 8
    /** Share of a split taken by the first child until the reader drags the divider. */
    const DEFAULT_RATIO = 0.5
    /** Height of the centre column's own top bar, which a pane layout must clear. */
    /** A split narrower than this share of its parent is not worth keeping. */
    const MIN_RATIO = 0.12
    /**
     * Narrowest a pane is allowed to become, in pixels.
     *
     * A share alone is not enough: 12% of a wide window is a pane a few
     * characters wide, where a transcript wraps one word per line and the split
     * is useless. This is the width at which a message still reads as a line.
     */
    const MIN_PANE_PX = 320

    /**
     * Turn the side the pointer leans towards into the side that will be used.
     *
     * A pane too short for the requested axis cannot hold two readable panes, so
     * the split runs the other way when that direction does fit. The preview and
     * the commit both call this, so they cannot disagree.
     * @param side - the side the pointer leans towards.
     * @param box - the target pane's rectangle, in pixels.
     * @returns the side to draw and to commit, or null when neither axis fits.
     */
    function settleSide(side, box) {
      const vertical = side === 'top' || side === 'bottom'
      const alongHeight = box.height
      const alongWidth = box.width
      if (vertical ? canSplitAcross(alongHeight) : canSplitAcross(alongWidth)) return side
      const otherFits = vertical ? canSplitAcross(alongWidth) : canSplitAcross(alongHeight)
      if (!otherFits) return null
      // Keep the pointer's lean: leaning right on a pane too narrow to split
      // sideways becomes splitting below, not above.
      if (side === 'left' || side === 'right') return side === 'right' ? 'bottom' : 'top'
      return side === 'bottom' ? 'right' : 'left'
    }

    /**
     * Whether a split along this length can give both sides a readable pane.
     * @param total - the split's length along its axis, in pixels.
     * @returns whether both sides can hold `MIN_PANE_PX`.
     */
    function canSplitAcross(total) {
      return Number.isFinite(total) && total >= MIN_PANE_PX * 2
    }

    /**
     * Clamp a share so neither side of a split drops below the readable width.
     *
     * The ratio bound still applies, because a split whose parent is itself too
     * narrow to give both sides `MIN_PANE_PX` must still be usable rather than
     * pinning to one value.
     * @param ratio - proposed share for the leading pane.
     * @param total - the split's length along its axis, in pixels.
     * @returns the share to use.
     */
    function clampRatio(ratio, total) {
      const byRatio = Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, ratio))
      if (!Number.isFinite(total) || total <= 0) return byRatio
      // Too short for two readable panes: the pixel bound cannot be honoured, and
      // pinning to it would freeze the divider, so the ratio bound keeps it free.
      if (!canSplitAcross(total)) return byRatio
      const floor = Math.min(MIN_PANE_PX / total, 0.5 - MIN_RATIO / 2)
      const byPixels = Math.min(1 - floor, Math.max(floor, ratio))
      return Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, byPixels))
    }

    /** @returns a fresh leaf holding one Session. */
    function makeLeaf(sessionId) {
      return { kind: 'leaf', id: `pane-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, sessionId }
    }

    /** @returns a fresh split of two children; the new pane always goes second. */
    function makeSplit(axis, first, second, ratio) {
      return { kind: 'split', id: `split-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, axis, ratio, children: [first, second] }
    }

    /** @returns every leaf in the tree, in reading order. */
    function leavesOf(node, into = []) {
      if (node === null) return into
      if (node.kind === 'leaf') { into.push(node); return into }
      for (const child of node.children) leavesOf(child, into)
      return into
    }

    /** @returns whether the tree shows this Session in any pane. */
    function holds(root, sessionId) {
      return leavesOf(root).some(leaf => leaf.sessionId === sessionId)
    }

    /**
     * Split the leaf holding `targetId` and place `sessionId` on one side.
     *
     * `targetId` is the pane the pointer was over, so a drop addresses one pane
     * out of several rather than the layout as a whole. Dropping on the left of
     * a pane therefore splits that pane, which is what the pointer asked for.
     * @param node - subtree to search.
     * @param targetId - leaf to split, or undefined to split the whole tree.
     * @param sessionId - Session the new pane shows.
     * @param edge - which side of the target the new pane takes.
     * @returns the rebuilt subtree.
     */
    /**
     * Share for a fresh split of a pane this long, in pixels.
     *
     * An even split is right only when both halves stay readable. A pane at the
     * minimum width split in two would give two columns of 160px, so the split is
     * placed at the smallest share that still leaves a usable pane on both sides.
     * @param size - the split pane's length along the axis, in pixels.
     * @returns the share for the first child.
     */
    function splitRatioFor(size) {
      if (!Number.isFinite(size) || size <= 0) return DEFAULT_RATIO
      return clampRatio(DEFAULT_RATIO, size)
    }

    function splitAt(node, targetId, sessionId, edge, targetWidth, targetHeight) {
      if (node === null || node === undefined) return makeLeaf(sessionId)
      if (node.kind === 'leaf') {
        // `null` and `undefined` both mean "no pane addressed": a drop on the whole
        // board passes null, and comparing it against a leaf id silently returned
        // the leaf unsplit.
        if (targetId !== undefined && targetId !== null && node.id !== targetId) return node
        // The same settlement the preview used, so the committed side is the side
        // the reader saw highlighted.
        const settled = settleSide(edge, { width: targetWidth, height: targetHeight })
        // Neither direction leaves two readable panes. Splitting anyway produces a
        // column a word or two wide, which is worse than not splitting: the reader
        // can still close a pane or grow this one first.
        if (settled === null) return null
        const fresh = makeLeaf(sessionId)
        const vertical = settled === 'top' || settled === 'bottom'
        const before = settled === 'left' || settled === 'top'
        const pair = before ? [fresh, node] : [node, fresh]
        const size = vertical ? targetHeight : targetWidth
        return makeSplit(vertical ? 'column' : 'row', pair[0], pair[1], splitRatioFor(size))
      }
      // A child owns only its share of this split. Passing the parent's full size
      // down would tell a nested split it has the whole board to work with, and it
      // would place an unreadable pane while believing there was room.
      let refused = false
      const children = node.children.map((child, index) => {
        const share = index === 0 ? node.ratio : 1 - node.ratio
        const next = node.axis === 'row'
          ? splitAt(child, targetId, sessionId, edge, targetWidth * share, targetHeight)
          : splitAt(child, targetId, sessionId, edge, targetWidth, targetHeight * share)
        if (next === null) { refused = true; return child }
        return next
      })
      return refused ? null : { ...node, children }
    }

    /**
     * Remove one leaf, keeping its sibling in place.
     *
     * A split with one child collapses into that child, so closing a pane gives
     * its space to the neighbour rather than leaving an empty half.
     * @param node - subtree to search.
     * @param id - leaf id to remove.
     * @returns the rebuilt subtree, or null when nothing remains.
     */
    function removeAt(node, id) {
      if (node === null || node === undefined) return null
      if (node.kind === 'leaf') return node.id === id ? null : node
      const kept = node.children.map(child => removeAt(child, id)).filter(child => child !== null)
      if (kept.length === 0) return null
      if (kept.length === 1) return kept[0]
      return { ...node, children: kept }
    }

    /**
     * Change one split's share.
     * @param node - subtree to search.
     * @param id - split id to update.
     * @param ratio - new share for the first child, already clamped.
     * @returns the rebuilt subtree.
     */
    function setRatioAt(node, id, ratio) {
      if (node === null || node === undefined) return node
      if (node.kind === 'leaf') return node
      if (node.id === id) return { ...node, ratio }
      return { ...node, children: node.children.map(child => setRatioAt(child, id, ratio)) }
    }

    /** @returns the layout parsed from storage, or null when absent or unusable. */
    function readLayout() {
      try {
        const text = window.localStorage.getItem(LAYOUT_STORE_KEY)
        if (text === null) return null
        const parsed = JSON.parse(text)
        return isLayoutNode(parsed) ? parsed : null
      } catch (error) {
        if (!(error instanceof Error)) throw error
        return null
      }
    }

    /**
     * Validate a stored tree before drawing from it.
     *
     * The value round-trips through `localStorage`, which any page on the origin
     * can write, so it is checked rather than trusted the way a same-process
     * value would be.
     * @param value - parsed JSON.
     * @returns whether the value is a well-formed layout tree.
     */
    /**
     * Read the workspace set, seeding it from the legacy single layout.
     *
     * The reader's existing split is not a detail to discard on upgrade: it
     * becomes the first workspace, keeping every pane, seam and share.
     * @returns the stored state, or null when nothing usable is stored.
     */
    function readWorkspaces() {
      try {
        const text = window.localStorage.getItem(WORKSPACE_STORE_KEY)
        if (text !== null) {
          const parsed = JSON.parse(text)
          if (isWorkspaceState(parsed)) return parsed
        }
        // Migrate once: a single tree from the previous version is the first
        // workspace, so an upgrade never costs the reader their arrangement.
        const legacy = readLayout()
        if (legacy === null) return null
        return {
          active: 'ws-1',
          items: [{ id: 'ws-1', name: '', layout: legacy, touchedAt: Date.now() }],
        }
      } catch (error) {
        if (!(error instanceof Error)) throw error
        return null
      }
    }

    /**
     * Whether a stored value is a usable workspace set.
     * @param value - parsed storage.
     * @returns whether every workspace carries a valid tree.
     */
    function isWorkspaceState(value) {
      if (value === null || typeof value !== 'object') return false
      if (!Array.isArray(value.items) || value.items.length === 0) return false
      if (typeof value.active !== 'string') return false
      const ids = new Set()
      for (const item of value.items) {
        if (item === null || typeof item !== 'object') return false
        if (typeof item.id !== 'string' || item.id === '') return false
        if (ids.has(item.id)) return false
        ids.add(item.id)
        if (item.name !== undefined && typeof item.name !== 'string') return false
        // An empty workspace is a real workspace: `null` means "no panes yet", and
        // rejecting it discarded the whole set, falling back to a single new one.
        if (item.layout !== null && !isLayoutNode(item.layout)) return false
        if (typeof item.touchedAt !== 'number' || !Number.isFinite(item.touchedAt)) return false
      }
      return ids.has(value.active)
    }

    function isLayoutNode(value) {
      if (value === null || typeof value !== 'object') return false
      if (value.kind === 'leaf') return typeof value.id === 'string' && typeof value.sessionId === 'string'
      if (value.kind !== 'split') return false
      if (value.axis !== 'row' && value.axis !== 'column') return false
      if (typeof value.id !== 'string') return false
      if (typeof value.ratio !== 'number' || !Number.isFinite(value.ratio)) return false
      if (value.ratio < MIN_RATIO || value.ratio > 1 - MIN_RATIO) return false
      if (!Array.isArray(value.children) || value.children.length !== 2) return false
      return value.children.every(isLayoutNode)
    }

    /**
     * The split layout, its subscribers, and the writes that keep it across
     * reloads.
     *
     * Persisted because a split the reader arranged is a view they expect to
     * find again: losing it on every refresh makes the feature unusable for the
     * long sessions it exists to serve.
     */
    /** The Session the centre column last showed, kept so `prune` can spare it. */
    let lastShown
    /**
     * The store every long-lived listener reads through.
     *
     * Composition can install the row handlers more than once — the plugin module is
     * re-evaluated on reload — and the first installer's cleanup does not always run
     * before the second installs. A handler that captured `paneStore` directly then
     * keeps reading a store nothing writes to any more, so a click sees an empty
     * desktop forever. Reading through this reference means whichever store is
     * current answers.
     */
    let currentStore = null
    const activeStore = () => currentStore
    /** Every store this module built; a reload can leave more than one alive. */
    const stores = []
    /**
     * Leaves the desktop view, whichever store the UI is bound to.
     *
     * The entry and the row handler can belong to different evaluations of this
     * module, and the earlier one's listeners are not always released, so a single
     * captured store may be one nothing renders from. Asking every live store to
     * leave is what makes the click work regardless of which instance is current.
     */
    const leaveView = () => {
      for (const store of stores) store.setEngaged(false)
    }

    const paneStore = (() => {
      const stored = readWorkspaces()
      let workspaces = stored === null
        ? [{ id: `ws-${Date.now().toString(36)}`, name: '', layout: null, touchedAt: Date.now() }]
        : stored.items
      let activeId = stored === null ? workspaces[0].id : stored.active
      /**
       * Whether the reader has opened the multi-desktop view.
       *
       * The board is a place the reader goes to, not a mode the plugin imposes: a
       * plain sidebar click must keep opening one Session as it always did, and only
       * this flag makes a click mean "put it in a pane". It is deliberately not
       * persisted — a reload starts on the Conversation, and the arrangements are
       * still there when the view is opened again.
       */
      let engaged = false
      const listeners = new Set()
      let saveTimer
      const emit = () => { for (const listener of listeners) listener() }
      const activeOf = () => workspaces.find(item => item.id === activeId) ?? workspaces[0]
      /** The current workspace's tree; every pane operation reads through this. */
      let root = activeOf().layout
      const persist = () => {
        // Debounced: a divider drag writes on every pointer move, and the tree is
        // the same value repeatedly during one gesture.
        if (saveTimer !== undefined) window.clearTimeout(saveTimer)
        saveTimer = window.setTimeout(() => {
          saveTimer = undefined
          try {
            const payload = { active: activeId, items: workspaces }
            window.localStorage.setItem(WORKSPACE_STORE_KEY, JSON.stringify(payload))
            // The legacy key is superseded once the set is written, so a later
            // downgrade cannot resurrect an arrangement the reader has moved past.
            window.localStorage.removeItem(LAYOUT_STORE_KEY)
          } catch (error) {
            if (!(error instanceof Error)) throw error
          }
        }, 200)
      }
      /**
       * Trim the set to its limit, dropping the least recently used empty one.
       *
       * A workspace the reader emptied is a discarded arrangement; one that still
       * holds panes is live work and is never dropped, however many there are.
       */
      const trim = () => {
        if (workspaces.length <= WORKSPACE_LIMIT) return
        const spare = workspaces
          .filter(item => item.id !== activeId && item.layout === null)
          .sort((a, b) => a.touchedAt - b.touchedAt)
        for (const item of spare) {
          if (workspaces.length <= WORKSPACE_LIMIT) break
          workspaces = workspaces.filter(candidate => candidate.id !== item.id)
        }
      }
      const commit = (next) => {
        root = next
        workspaces = workspaces.map(item => (item.id === activeId
          ? { ...item, layout: next, touchedAt: Date.now() }
          : item))
        trim()
        persist()
        emit()
      }
      return {
        /** @returns the layout root, or null when no split is open. */
        get: () => root,
        /** @returns the workspaces in tab order. */
        list: () => workspaces.map(item => ({ id: item.id, name: item.name ?? '', open: item.layout !== null })),
        /** @returns whether the multi-desktop view is open. */
        engaged: () => engaged,
        /**
         * Open the multi-desktop view, without creating a desktop.
         * @param on - whether the view is open.
         * @returns whether anything changed.
         */
        setEngaged: (on) => {
          if (engaged === on) return false
          engaged = on
          emit()
          return true
        },
        /** @returns the active workspace id. */
        active: () => activeId,
        /**
         * Show another workspace.
         * @param id - workspace to switch to.
         * @returns whether the switch happened.
         */
        select: (id) => {
          if (id === activeId) return false
          const target = workspaces.find(item => item.id === id)
          if (target === undefined) return false
          activeId = id
          root = target.layout
          workspaces = workspaces.map(item => (item.id === id ? { ...item, touchedAt: Date.now() } : item))
          persist()
          emit()
          return true
        },
        /**
         * Add an empty workspace and switch to it.
         * @returns the new workspace's id, or null when the set is full of live ones.
         */
        create: () => {
          const id = `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
          workspaces = [...workspaces, { id, name: '', layout: null, touchedAt: Date.now() }]
          activeId = id
          root = null
          trim()
          persist()
          emit()
          return id
        },
        /**
         * Name a workspace, or clear its name with an empty string.
         * @param id - workspace to name.
         * @param name - the label to show.
         * @returns whether anything changed.
         */
        rename: (id, name) => {
          const target = workspaces.find(item => item.id === id)
          if (target === undefined) return false
          const clean = name.trim().slice(0, 24)
          if ((target.name ?? '') === clean) return false
          workspaces = workspaces.map(item => (item.id === id ? { ...item, name: clean } : item))
          persist()
          emit()
          return true
        },
        /**
         * Remove a workspace. The last one is kept: the board needs a home.
         * @param id - workspace to remove.
         * @returns whether it was removed.
         */
        discard: (id) => {
          if (workspaces.length <= 1) return false
          const next = workspaces.filter(item => item.id !== id)
          if (next.length === workspaces.length) return false
          const wasActive = id === activeId
          workspaces = next
          if (wasActive) {
            activeId = workspaces[workspaces.length - 1].id
            root = activeOf().layout
          }
          persist()
          emit()
          return true
        },
        /**
         * Open a Session beside a pane.
         * @param sessionId - Session to show.
         * @param targetId - leaf to split; undefined splits the whole board.
         * @param edge - side of the target the new pane takes.
         * @returns whether the layout changed.
         */
        add: (sessionId, targetId, edge, keepSessionId) => {
          if (typeof sessionId !== 'string' || sessionId === '') return false
          // One transcript cannot sit in two panes: the same Session twice would
          // be a second viewport onto one log, not a second screenful.
          if (holds(root, sessionId)) return false
          // The first split has no layout yet. Putting only the dragged Session
          // in it would replace the one the reader is looking at, which reads as
          // "my session vanished" — the pane they were reading stays put and the
          // new one opens beside it.
          const keep = root === null && typeof keepSessionId === 'string' && keepSessionId !== ''
            && keepSessionId !== sessionId
          // Remembered before the board replaces the Conversation: from then on the
          // DOM no longer names the Session, and `prune` must still spare it.
          if (keep) lastShown = keepSessionId
          const base = keep ? makeLeaf(keepSessionId) : root
          // splitAt walks from the root and hands each child its share of the
          // extent, so it needs the whole board here — not the target pane. Passing
          // the pane's own width made the walk divide it a second time, so an 815px
          // pane was measured as 407px, judged too narrow to split sideways, and
          // silently flipped to a horizontal split the reader never asked for.
          // The panes' own union, not the board element: the board reserves the
          // shell's top band, so its height is 40px more than the area the panes
          // actually divide.
          const panes = [...document.querySelectorAll('[data-pane-id]')]
          const board = panes.length === 0
            ? (document.querySelector(CONVERSATION_SELECTOR)?.getBoundingClientRect() ?? null)
            : (() => {
                const rects = panes.map(pane => pane.getBoundingClientRect())
                const left = Math.min(...rects.map(r => r.left))
                const top = Math.min(...rects.map(r => r.top))
                const right = Math.max(...rects.map(r => r.right))
                const bottom = Math.max(...rects.map(r => r.bottom))
                return { left, top, width: right - left, height: bottom - top }
              })()
          // A pane id only addresses an existing layout; the first split has none.
          // The leaf holding the kept Session must be split, not returned as-is:
          // the null shortcut only applies when there is nothing to open beside.
          const next = splitAt(base, targetId ?? undefined, sessionId, edge, board?.width ?? 0, board?.height ?? 0)
          // A refused split leaves the layout untouched; the caller says why.
          if (next === null) return false
          commit(next)
          return true
        },
        /**
         * Show a different Session in one pane, keeping the arrangement.
         *
         * This is what a sidebar click means while a split is open: the reader is
         * navigating, not re-arranging. Replacing the pane's Session keeps every
         * seam, ratio and neighbour exactly where they were.
         * @param id - leaf to change.
         * @param sessionId - Session it should show.
         * @returns whether the layout changed.
         */
        setSession: (id, sessionId) => {
          if (typeof sessionId !== 'string' || sessionId === '') return false
          const leaf = leavesOf(root).find(candidate => candidate.id === id)
          if (leaf === undefined || leaf.sessionId === sessionId) return false
          const walk = (node) => {
            if (node.kind === 'leaf') return node.id === id ? { ...node, sessionId } : node
            return { ...node, children: node.children.map(walk) }
          }
          const next = walk(root)
          if (next === root) return false
          commit(next)
          return true
        },
        /**
         * Close one pane by its leaf id.
         * @param id - leaf id.
         * @returns whether the layout changed.
         */
        remove: (id) => {
          const next = removeAt(root, id)
          if (next === root) return false
          commit(next)
          return true
        },
        /**
         * Set one split's share.
         * @param id - split id.
         * @param ratio - share for the first child.
         */
        setRatio: (id, ratio) => {
          const clamped = Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, ratio))
          commit(setRatioAt(root, id, clamped))
        },
        /**
         * Re-clamp every stored share against the space the board has now.
         *
         * A layout saved on a wide window is opened on a narrow one; without this
         * a pane saved at 40% could be unreadable on a smaller screen.
         * @param total - the board's length along each axis, in pixels.
         */
        refit: (width, height) => {
          if (root === null) return
          // Each split is clamped against its own length, not the board's: a nested
          // split already lives inside a fraction of the board, and clamping it
          // against the full width would let it place a 290px pane while believing
          // it had 1160px to work with.
          const walk = (node, extent) => {
            if (node.kind === 'leaf') return node
            const total = node.axis === 'row' ? extent.width : extent.height
            const clamped = clampRatio(node.ratio, total)
            const lead = node.axis === 'row'
              ? { width: extent.width * clamped, height: extent.height }
              : { width: extent.width, height: extent.height * clamped }
            const trail = node.axis === 'row'
              ? { width: extent.width * (1 - clamped), height: extent.height }
              : { width: extent.width, height: extent.height * (1 - clamped) }
            return {
              ...node,
              ratio: clamped,
              children: [walk(node.children[0], lead), walk(node.children[1], trail)],
            }
          }
          const next = walk(root, { width, height })
          if (JSON.stringify(next) === JSON.stringify(root)) return
          commit(next)
        },
        /** Drop the whole layout. */
        clear: () => {
          if (root === null) return
          commit(null)
        },
        /** @returns the number of open panes. */
        count: () => leavesOf(root).length,
        /**
         * Subscribe to layout changes.
         * @param listener - called after every change.
         * @returns an unsubscribe function.
         */
        subscribe: (listener) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        /**
         * Drop leaves whose Session no longer exists in this profile.
         *
         * A stored layout outlives the Session it names: without this a deleted
         * Session leaves a pane that can never open.
         * @param exists - predicate over Session ids.
         * @param settled - whether that predicate reflects a finished list load.
         */
        prune: (exists, settled) => {
          if (root === null) return
          // A Session that is open need not be in the sidebar's list: the list is
          // paginated and the current Session can sit outside the loaded page. Treating
          // that as "deleted" drops the very pane the reader just opened.
          //
          // The board replaces the Conversation, so the DOM no longer names the open
          // Session once a split exists — the last one seen is remembered instead.
          // `centreBody` already excludes pane transcripts. Nothing here overrides
          // `lastShown` from a pane: the pane the reader just opened is not the
          // Session the board replaced, and treating it as such spares the wrong leaf.
          const shown = centreBody()?.getAttribute('data-conversation-session')
          if (shown !== undefined && shown !== null && shown !== '') lastShown = shown
          // A list that is still loading, or failed to load, says nothing about what
          // exists: its absence is not evidence of deletion. The caller owns the
          // Session service, so it answers that question.
          if (!settled) { persist(); emit(); return }
          /**
           * Remove the panes whose Session the caller can prove is gone.
           *
           * `exists` answers `false` only when deletion is certain; `undefined` means
           * it could not tell, which is the common answer for a Session outside the
           * sidebar's summary page. Only a definite `false` drops a pane, so a Session
           * that merely fell outside the loaded page keeps its pane.
           * @param tree - the tree to prune.
           * @returns the tree without provably deleted panes.
           */
          const pruneTree = (tree) => {
            let next = tree
            for (const leaf of leavesOf(next)) {
              if (leaf.sessionId === lastShown) continue
              if (exists(leaf.sessionId) !== false) continue
              next = removeAt(next, leaf.id)
            }
            return next
          }
          // Every workspace is pruned, not only the visible one: a stale pane in a
          // background workspace would surface as a blank pane on the next switch.
          workspaces = workspaces.map(item => (item.layout === null
            ? item
            : { ...item, layout: pruneTree(item.layout) }))
          root = activeOf().layout
          persist()
          emit()
        },
      }
    })()
    currentStore = paneStore
    stores.push(paneStore)

    /**
     * Which pane a sidebar click would change.
     *
     * With a split open the sidebar stops meaning "show this in the centre" and
     * starts meaning "show this here" — but "here" needs an answer, and the answer
     * the reader already gave is the pane they last touched.
     */
    const focusStore = (() => {
      let id = null
      const listeners = new Set()
      const emit = () => { for (const listener of listeners) listener() }
      return {
        get: () => id,
        set: (next) => {
          if (next === id) return
          id = next
          emit()
        },
        /** Drop the focus when its pane no longer exists. */
        keepOnly: (ids) => {
          if (id === null || ids.includes(id)) return
          id = null
          emit()
        },
        subscribe: (listener) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      }
    })()

    /**
     * The open split picker, if any.
     *
     * A store rather than props because it is opened from a button deep in the
     * tree and dismissed by the board, which are not in a parent/child relation.
     */
    const pickerStore = (() => {
      let state = null
      const listeners = new Set()
      const emit = () => { for (const listener of listeners) listener() }
      return {
        get: () => state,
        /**
         * Open the picker for one pane.
         * @param paneId - the pane to split.
         */
        open: (paneId) => { state = { paneId }; emit() },
        /** Close the picker. */
        close: () => { if (state !== null) { state = null; emit() } },
        subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      }
    })()

    /** Subscribe a component to the picker. */
    function usePicker() {
      return React.useSyncExternalStore(pickerStore.subscribe, pickerStore.get, pickerStore.get)
    }

    /** Subscribe a component to the layout. */
    function useLayout() {
      return React.useSyncExternalStore(paneStore.subscribe, paneStore.get, paneStore.get)
    }

    /** Subscribe a component to the focused pane. */
    function useFocus() {
      return React.useSyncExternalStore(focusStore.subscribe, focusStore.get, focusStore.get)
    }

    /**
     * Subscribe a component to the workspace list.
     *
     * `getSnapshot` must return a stable reference between changes, so the list is
     * cached and rebuilt only when the store emits.
     */
    function useSpaces() {
      const cache = React.useRef({ key: '', value: [] })
      const read = () => {
        const active = paneStore.active()
        const list = paneStore.list()
        const key = `${active}:${list.map(item => `${item.id}/${item.name}/${item.open ? 1 : 0}`).join(',')}`
        if (cache.current.key !== key) cache.current = { key, value: list }
        return cache.current.value
      }
      return React.useSyncExternalStore(paneStore.subscribe, read, read)
    }

    /** Subscribe a component to the active workspace id. */
    function useActiveSpace() {
      return React.useSyncExternalStore(paneStore.subscribe, paneStore.active, paneStore.active)
    }

    /** Subscribe a component to whether the multi-desktop view is open. */
    function useEngaged() {
      return React.useSyncExternalStore(paneStore.subscribe, paneStore.engaged, paneStore.engaged)
    }

    /**
     * Called after the layout empties, so the board can hand the centre column
     * back to the ordinary Conversation. Composition installs it: the board
     * component has no access to the layout service.
     */
    let leaveBoard = () => {}

    /**
     * Split a pane with the Session chosen in the picker.
     *
     * The button has no pointer position to read a side from, so it uses the
     * side that leaves the existing pane where it is: the new one goes right.
     * @param paneId - the pane to split.
     * @param sessionId - the Session the new pane shows.
     */
    function onPickerChoice(paneId, sessionId) {
      // Same rule as a drop: the Session being read stays on screen and the
      // chosen one opens beside it, so opening the first pane never replaces it.
      const keep = centreBody()?.getAttribute('data-conversation-session') ?? undefined
      if (paneStore.add(sessionId, paneId, 'right', keep)) {
        // The board is already mounted; this only matters when the click opened
        // the picker from the plain Conversation.
        ensureBoard()
      }
    }

    /** Shows the board; composition installs it, the picker has no layout access. */
    let ensureBoard = () => {}

    /** Close one pane, returning to the Conversation when none remain. */
    function onClosePane(id) {
      if (!paneStore.remove(id)) return
      if (paneStore.count() === 0) leaveBoard()
    }

    /**
     * Show one Session's transcript inside a pane.
     *
     * The resource route keeps the Session retained for as long as the pane is
     * mounted, which is what lets an unmounted Session render at all.
     * @param props - the pane's Session id and the slot kit for its content.
     * @returns the Session-bound Conversation, or an empty frame while it opens.
     */
    /** Opens a right-column tab for a Session; filled by `apply`, which owns the context. */
    const openSidebarTabRef = { current: null }

    /** Leaves the desktop and opens one Session in the centre; filled by `apply`. */
    const workspaceNavigator = { current: null }

    /** Right-column tabs the shell registered, read once the Client is up. */
    const sidebarTabStore = {
      entries: [],
      listeners: new Set(),
      set(read) {
        sidebarTabStore.entries = read()
        for (const listener of sidebarTabStore.listeners) listener()
      },
      get: () => sidebarTabStore.entries,
      subscribe: (listener) => {
        sidebarTabStore.listeners.add(listener)
        return () => { sidebarTabStore.listeners.delete(listener) }
      },
    }

    /**
     * The pane's right-column launchers.
     *
     * Each registered right-column tab becomes one button in the pane's title row, so
     * the panels a reader reaches from the shipped header — Design Studio among them —
     * stay reachable in a desktop, where that header never mounts.
     * @param props - the pane's Session.
     * @returns the launcher row, or null when no tab is registered.
     */
    const PaneSidebarTabs = React.memo(function PaneSidebarTabs({ sessionId, label }) {
      const tabs = React.useSyncExternalStore(sidebarTabStore.subscribe, sidebarTabStore.get, sidebarTabStore.get)
      if (tabs.length === 0) return null
      return h(React.Fragment, null, ...tabs.map(tab => h('button', {
        key: tab.kind,
        type: 'button',
        className: 'ssp-pane-tab',
        title: `${label}: ${tab.title}`,
        'aria-label': `${label}: ${tab.title}`,
        'data-tab-kind': tab.kind,
        onClick: () => { openSidebarTabRef.current?.(tab.kind, sessionId) },
      }, tab.title.slice(0, 2))))
    })

    const SplitPane = React.memo(function SplitPane({ sessionId, useResource, SessionProvider, renderSlot }) {
      const resource = useResource(addressOf(sessionId))
      if (resource.value === undefined) return h('div', { className: 'ssp-pane-body' })
      return h('div', { className: 'ssp-pane-body' },
        h(SessionProvider, { session: resource.value.reference },
          h(React.Fragment, null, renderSlot('session.split.conversation', {}))))
    })

    /**
     * A divider the reader drags to change one split's share.
     * @param props - the split being resized and the box it occupies.
     * @returns the draggable divider.
     */
    function SplitDivider({ node, box, firstCell, secondCell, onResize }) {
      const drag = React.useRef(null)
      const self = React.useRef(null)
      // The separator's own orientation: a row split divides left from right, so
      // its divider is a vertical line and the share is measured across the width.
      const vertical = node.axis === 'row'

      /**
       * Take the split's two cells out of flow at their current sizes.
       *
       * Changing a flex share re-flows everything inside both panes: two
       * transcripts of a few thousand nodes each cost about 220ms a frame, which
       * is why a flex-driven divider feels like it is catching up. Positioned
       * cells whose contents keep their measured size only move an edge, which
       * measures about 17ms, and the content is laid out once on release.
       * @returns the state to restore on release, or null when there are no cells.
       */
      const freeze = () => {
        const first = firstCell.current
        const second = secondCell.current
        if (first === null || second === null) return null
        const one = first.getBoundingClientRect()
        const two = second.getBoundingClientRect()
        const restore = [first, second].map(cell => cell.getAttribute('style') ?? '')
        for (const [cell, height] of [[first, one.height], [second, two.height]]) {
          for (const child of cell.children) {
            // Pinning the child's height is what stops its transcript from
            // re-flowing: the box may move, the content inside it may not.
            child.setAttribute('data-ssp-frozen', '')
            child.style.height = `${Math.round(height)}px`
          }
        }
        // The divider sits between the cells in the flow. Once both leave it, the
        // group has no in-flow child and the divider would jump to the group's
        // start, so it is pinned to the boundary it divides.
        const dividerEl = self.current
        const dividerStyle = dividerEl === null ? null : (dividerEl.getAttribute('style') ?? '')
        if (dividerEl !== null) {
          dividerEl.style.position = 'absolute'
          dividerEl.style.zIndex = '2'
          if (vertical) {
            dividerEl.style.top = '0'
            dividerEl.style.height = '100%'
            dividerEl.style.left = `${one.width}px`
          } else {
            dividerEl.style.left = '0'
            dividerEl.style.width = '100%'
            dividerEl.style.top = `${one.height}px`
          }
        }
        // Both cells get explicit boxes before leaving the flow: an absolutely
        // positioned box with only one edge set shrinks to its content, so the
        // trailing pane would collapse to a sliver the moment the drag starts.
        first.style.position = 'absolute'
        second.style.position = 'absolute'
        if (vertical) {
          first.style.left = '0'
          first.style.top = '0'
          first.style.height = '100%'
          first.style.width = `${one.width}px`
          second.style.top = '0'
          second.style.height = '100%'
          second.style.left = `${one.width}px`
          second.style.right = '0'
        } else {
          first.style.left = '0'
          first.style.right = '0'
          first.style.top = '0'
          first.style.height = `${one.height}px`
          second.style.left = '0'
          second.style.right = '0'
          second.style.top = `${one.height}px`
          second.style.bottom = '0'
        }
        return {
          restore, dividerStyle,
          start: vertical ? one.width : one.height,
          total: vertical ? one.width + two.width : one.height + two.height,
        }
      }

      /** Put everything the gesture changed back the way React renders it. */
      const unfreeze = (state) => {
        const first = firstCell.current
        const second = secondCell.current
        if (first !== null) first.setAttribute('style', state.restore[0])
        if (second !== null) second.setAttribute('style', state.restore[1])
        if (self.current !== null) self.current.setAttribute('style', state.dividerStyle ?? '')
        for (const cell of [first, second]) {
          if (cell === null) continue
          for (const child of cell.children) {
            child.removeAttribute('data-ssp-frozen')
            child.style.height = ''
          }
        }
      }

      /** Write the pending share, at most once per frame. */
      const paint = () => {
        const state = drag.current
        if (state === null) return
        state.frame = 0
        const ratio = state.pending
        if (ratio === null) return
        const first = firstCell.current
        const second = secondCell.current
        if (first === null || second === null) return
        // The moving edge: the leading cell takes the share, the trailing cell
        // starts where it ends, and the divider rides the boundary between them.
        // All three are explicit so none can collapse or drift from the seam.
        const lead = Math.round(state.total * ratio)
        if (vertical) {
          first.style.width = `${lead}px`
          second.style.left = `${lead}px`
          if (self.current !== null) self.current.style.left = `${lead}px`
        } else {
          first.style.height = `${lead}px`
          second.style.top = `${lead}px`
          if (self.current !== null) self.current.style.top = `${lead}px`
        }
      }
      const track = (event) => {
        const state = drag.current
        if (state === null) return
        const ratio = vertical
          ? (event.clientX - state.left) / state.width
          : (event.clientY - state.top) / state.height
        state.pending = clampRatio(ratio, state.total)
        // Coalesced to one write per frame: pointer events arrive faster than the
        // screen refreshes, and each extra write is a layout pass.
        if (state.frame === 0) state.frame = window.requestAnimationFrame(paint)
      }
      const release = () => {
        const state = drag.current
        if (state === null) return
        if (state.frame !== 0) { window.cancelAnimationFrame(state.frame); paint() }
        drag.current = null
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
        box.current?.removeAttribute('data-resizing')
        unfreeze(state.frozen)
        window.removeEventListener('pointermove', track, true)
        window.removeEventListener('pointerup', release, true)
        window.removeEventListener('pointercancel', release, true)
        if (state.pending !== null) onResize(node.id, state.pending)
      }
      const onPointerDown = (event) => {
        event.preventDefault()
        const bounds = box.current?.getBoundingClientRect()
        const frozen = freeze()
        if (bounds === undefined || bounds === null) return
        if (frozen === null) return
        drag.current = {
          left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height,
          pending: null, frame: 0, frozen, total: frozen.total,
        }
        document.body.style.cursor = vertical ? 'col-resize' : 'row-resize'
        // The panes below contain scrollers of their own; without this a drag that
        // leaves the divider selects text instead of resizing.
        document.body.style.userSelect = 'none'
        box.current?.setAttribute('data-resizing', 'true')
        // Tracked on the window, not the divider: the pointer routinely leaves a
        // 1px element, and a gesture that stops at the element edge would freeze
        // the split the moment the reader drags fast.
        window.addEventListener('pointermove', track, true)
        window.addEventListener('pointerup', release, true)
        window.addEventListener('pointercancel', release, true)
      }
      // Arrow keys move the divider, so the share can be set exactly without a
      // steady hand — and so the layout is reachable without a pointer at all.
      const onKeyDown = (event) => {
        const step = event.shiftKey ? 0.01 : 0.05
        const back = vertical ? 'ArrowLeft' : 'ArrowUp'
        const forward = vertical ? 'ArrowRight' : 'ArrowDown'
        if (event.key !== back && event.key !== forward) {
          if (event.key === 'Enter') { event.preventDefault(); onResize(node.id, DEFAULT_RATIO) }
          return
        }
        event.preventDefault()
        const delta = event.key === forward ? step : -step
        const bounds = box.current?.getBoundingClientRect()
        const total = bounds === undefined || bounds === null ? 0 : (vertical ? bounds.width : bounds.height)
        onResize(node.id, clampRatio(node.ratio + delta, total))
      }
      React.useEffect(() => () => {
        window.removeEventListener('pointermove', track, true)
        window.removeEventListener('pointerup', release, true)
        window.removeEventListener('pointercancel', release, true)
      }, [])
      return h('div', {
        className: 'ssp-divider',
        ref: self,
        'data-axis': node.axis,
        role: 'separator',
        tabIndex: 0,
        'aria-orientation': vertical ? 'vertical' : 'horizontal',
        'aria-valuenow': Math.round(node.ratio * 100),
        'aria-valuemin': Math.round(MIN_RATIO * 100),
        'aria-valuemax': Math.round((1 - MIN_RATIO) * 100),
        onPointerDown,
        onKeyDown,
        onDoubleClick: () => { onResize(node.id, DEFAULT_RATIO) },
      })
    }

    /**
     * Draw one subtree.
     *
     * Panes take an equal share of a fresh split and keep whatever share the
     * reader dragged them to, so a layout survives the row changing size.
     * @param props - subtree, title lookup, close handler, and the slot kit.
     * @returns the rendered subtree.
     */
    function LayoutNode({ node, titleOf, onClose, onResize, closeLabel, splitLabel, openPicker, useResource, SessionProvider, renderSlot, focusedPane }) {
      const nodeBox = React.useRef(null)
      const firstCell = React.useRef(null)
      const secondCell = React.useRef(null)
      if (node.kind === 'leaf') {
        return h('div', {
          className: 'ssp-slot',
          ref: nodeBox,
          'data-pane-id': node.id,
          'data-session-id': node.sessionId,
          'data-focused': focusedPane === node.id ? 'true' : 'false',
          // Touching a pane is how the reader says "this one". Without it a
          // sidebar click has no target and has to guess.
          onMouseDown: () => { focusStore.set(node.id) },
          onFocusCapture: () => { focusStore.set(node.id) },
        },
          h('div', { className: 'ssp-pane-head' },
            h('span', { className: 'ssp-pane-title' }, titleOf(node.sessionId) || '—'),
            h(PaneSidebarTabs, { sessionId: node.sessionId, label: '' }),
            h('button', {
              type: 'button',
              className: 'ssp-pane-split',
              title: splitLabel,
              'aria-label': splitLabel,
              onClick: (event) => { openPicker(node.id, event.currentTarget) },
            }, '+'),
            h('button', {
              type: 'button',
              className: 'ssp-pane-close',
              title: closeLabel,
              'aria-label': closeLabel,
              onClick: () => { onClose(node.id) },
            }, '×')),
          h(SplitPane, { sessionId: node.sessionId, useResource, SessionProvider, renderSlot }))
      }
      const first = node.ratio * 100
      const row = node.axis === 'row'
      const style = row
        ? { display: 'flex', flexDirection: 'row', width: '100%' }
        : { display: 'flex', flexDirection: 'column', height: '100%' }
      // `box` is deliberately not forwarded: each node owns the ref to its own
      // element, and a shared ref would be overwritten by the last child mounted.
      const childProps = { titleOf, onClose, onResize, closeLabel, splitLabel, openPicker, useResource, SessionProvider, renderSlot, focusedPane }
      return h('div', {
        className: 'ssp-group',
        ref: nodeBox,
        'data-axis': node.axis,
        'data-split-id': node.id,
        style: { ...style, flex: '1 1 0', minWidth: 0, minHeight: 0 },
      },
        h('div', {
          className: 'ssp-group-cell',
          ref: firstCell,
          style: { flex: `0 0 ${first}%`, minWidth: 0, minHeight: 0, display: 'flex' },
        }, h(LayoutNode, { node: node.children[0], ...childProps })),
        h(SplitDivider, { node, box: nodeBox, firstCell, secondCell, onResize }),
        h('div', {
          className: 'ssp-group-cell',
          ref: secondCell,
          style: { flex: '1 1 0px', minWidth: 0, minHeight: 0, display: 'flex' },
        }, h(LayoutNode, { node: node.children[1], ...childProps })))
    }

    /**
     * Pick a Session and a side to split the focused pane.
     *
     * A drag is the fast path but an undiscoverable one: nothing on screen says a
     * row can be dropped, so the split button offers the same operation where the
     * reader is already looking.
     * @param props - the open picker state, the Session list, and copy.
     * @returns the picker, or nothing while it is closed.
     */
    function SplitPicker({ useSessions, copy }) {
      const picker = usePicker()
      const byId = useSessions(state => state.byId)
      const query = React.useState('')
      const [text, setText] = query
      if (picker === null) return null
      const rows = Object.values(byId)
        .filter(row => row !== undefined && row.archived !== true)
        .filter(row => text.trim() === '' || (row.displayTitle ?? '').toLowerCase().includes(text.trim().toLowerCase()))
        .slice(0, 40)
      return h('div', { className: 'ssp-picker-mask', onClick: () => { pickerStore.close() } },
        h('div', { className: 'ssp-picker', onClick: (event) => { event.stopPropagation() } },
          h('div', { className: 'ssp-picker-head' }, copy.title),
          h('input', {
            className: 'ssp-picker-input',
            placeholder: copy.placeholder,
            value: text,
            autoFocus: true,
            onChange: (event) => { setText(event.target.value) },
            onKeyDown: (event) => { if (event.key === 'Escape') pickerStore.close() },
          }),
          h('div', { className: 'ssp-picker-list' }, rows.map(row => h('button', {
            type: 'button',
            className: 'ssp-picker-row',
            key: row.id,
            onClick: () => {
              onPickerChoice(picker.paneId, row.id)
              pickerStore.close()
            },
          }, row.displayTitle || copy.untitled))),
          rows.length === 0 ? h('div', { className: 'ssp-picker-empty' }, copy.empty) : null))
    }

    /**
     * The centre-column board: the whole split layout, or nothing.
     *
     * Replacing the Conversation in the centre column, rather than extending the
     * right bar, is what allows a pane on any side: the right bar is a single
     * column at the far edge, so a drop there could only ever open rightwards.
     * @param props - the pane seats and the render kit for each one.
     * @returns the layout, or the ordinary Conversation when no pane is open.
     */
    /**
     * The row of workspaces across the top of the board.
     *
     * Each tab is a whole arrangement the reader can come back to, so the tab
     * strip is the answer to "which of my screens am I on" — not a decoration.
     * @param props - the workspace store callbacks and copy.
     * @returns the tab strip.
     */
    function WorkspaceTabs({ copy }) {
      const spaces = useSpaces()
      const activeId = useActiveSpace()
      const [editing, setEditing] = React.useState(null)
      const [draft, setDraft] = React.useState('')
      const label = (space, index) => space.name !== ''
        ? space.name
        : `${copy.untitled} ${index + 1}`
      const beginRename = (space, index) => {
        setEditing(space.id)
        setDraft(space.name !== '' ? space.name : `${copy.untitled} ${index + 1}`)
      }
      const commitRename = () => {
        if (editing !== null) paneStore.rename(editing, draft)
        setEditing(null)
      }
      return h('div', { className: 'ssp-tabs', role: 'tablist' },
        ...spaces.map((space, index) => (editing === space.id
          ? h('input', {
              key: space.id,
              className: 'ssp-tab-input',
              value: draft,
              autoFocus: true,
              onChange: (event) => { setDraft(event.target.value) },
              onBlur: commitRename,
              onKeyDown: (event) => {
                if (event.key === 'Enter') commitRename()
                if (event.key === 'Escape') setEditing(null)
              },
            })
          : h('button', {
              key: space.id,
              type: 'button',
              role: 'tab',
              className: 'ssp-tab',
              'data-active': space.id === activeId ? 'true' : 'false',
              'data-empty': space.open ? 'false' : 'true',
              'aria-selected': space.id === activeId ? 'true' : 'false',
              title: copy.rename,
              onClick: () => { if (space.id !== activeId) paneStore.select(space.id) },
              onDoubleClick: () => { beginRename(space, index) },
              // Middle click is how a tab strip is emptied everywhere else.
              onAuxClick: (event) => {
                if (event.button !== 1) return
                if (paneStore.discard(space.id)) return
              },
            }, label(space, index)))),
        h('button', {
          type: 'button',
          className: 'ssp-tab-add',
          title: copy.add,
          'aria-label': copy.add,
          onClick: () => { paneStore.create() },
        }, '+'))
    }

    function SplitBoard({ useResource, useSessions, SessionProvider, renderSlot, closeLabel, splitLabel, openPicker, pickerState, spaceCopy }) {
      const root = useLayout()
      const focusedPane = useFocus()
      // The focused pane must exist: closing it, or closing everything, leaves a
      // stale id that would swallow the next sidebar click.
      React.useEffect(() => {
        const ids = leavesOf(root).map(leaf => leaf.id)
        focusStore.keepOnly(ids)
        // A workspace the reader just switched to has no focused pane yet; without
        // one, a sidebar click would have nowhere to land. The first pane is the
        // one they are looking at.
        if (focusStore.get() === null && ids.length > 0) focusStore.set(ids[0])
      }, [root])
      const byId = useSessions(state => state.byId)
      const items = useSessions(state => state.items)
      /**
       * Titles already resolved for a Session, so a pane keeps its name once known.
       *
       * `byId` and `items` are projected from the sidebar's summary page, and a pane
       * can hold a Session outside that page: dragging one in from search, or simply
       * scrolling the sidebar past it. Looking the title up only in the page left such
       * a pane labelled with a dash for as long as it stayed open, which is why the
       * label appeared to change after a reload.
       */
      const knownTitles = React.useRef(new Map())
      const titleOf = id => {
        const live = byId?.[id]?.displayTitle
          ?? items?.find(item => item.sessionId === id)?.title
        if (live !== undefined && live !== '') {
          knownTitles.current.set(id, live)
          return live
        }
        const remembered = knownTitles.current.get(id)
        if (remembered !== undefined) return remembered
        // Nothing has named this Session yet. A stable short handle still identifies
        // the pane and does not collide with a real title.
        const short = id.startsWith('session-') ? id.slice(8, 16) : id.slice(0, 8)
        return short === '' ? undefined : short
      }
      const boardBox = React.useRef(null)
      // A layout saved on a wide window is opened on a narrow one, and the centre
      // column also changes width with the sidebar; shares are re-clamped against
      // the room the board actually has so no pane ends up unreadable.
      React.useEffect(() => {
        const board = boardBox.current
        if (board === null) return
        const refit = () => {
          const box = board.getBoundingClientRect()
          if (box.width > 0 && box.height > 0) paneStore.refit(box.width, box.height)
        }
        refit()
        const observer = new ResizeObserver(refit)
        observer.observe(board)
        // A new split can leave a pane below the readable width even though the
        // board itself has not changed size, so the shares are re-clamped on every
        // layout change as well.
        const unsubscribe = paneStore.subscribe(() => { window.requestAnimationFrame(refit) })
        return () => { observer.disconnect(); unsubscribe() }
      }, [])
      const resize = (id, ratio) => { paneStore.setRatio(id, ratio) }
      return h('div', { className: 'ssp-board', ref: boardBox, 'data-pane-count': String(leavesOf(root).length) },
        h(WorkspaceTabs, { copy: spaceCopy }),
        h(SplitPicker, { useSessions, copy: pickerState }),
        h('div', { className: 'ssp-body' },
          root === null
            // An empty workspace is a place to put panes, so it says how, instead of
            // showing nothing where the reader expected a transcript.
            ? h('div', { className: 'ssp-blank' }, h('div', { className: 'ssp-blank-text' }, spaceCopy.empty))
            : h(LayoutNode, {
                node: root, titleOf, onClose: onClosePane, onResize: resize,
                closeLabel, splitLabel, openPicker: (id) => { pickerStore.open(id) },
                useResource, SessionProvider, renderSlot, focusedPane,
              })))
    }

    /* ------------------------------------------------------------------ *
     * Composition
     * ------------------------------------------------------------------ */

    /**
     * The left-column icon that opens the multi-desktop view.
     *
     * Two overlapping frames: the arrangement is a set of desktops, not one more
     * conversation. Drawn inline so the plugin ships no asset and inherits colour.
     * @param props - `size` from the sidebar slot.
     * @returns the icon element.
     */
    /**
     * The sidebar row that opens the multi-desktop view.
     *
     * A place the reader goes to, so the row says what a click will do and, while
     * inside, offers the way back out.
     * @param props - slot props; the composition supplies the copy.
     * @returns the entry row.
     */
    function DesktopEntry({ copy }) {
      const engaged = useEngaged()
      const count = useSpaces().length
      return h('button', {
        type: 'button',
        className: 'ssp-entry',
        'data-active': engaged ? 'true' : 'false',
        title: engaged ? copy.leave : copy.hint,
        'aria-pressed': engaged ? 'true' : 'false',
        onClick: () => { paneStore.setEngaged(!engaged) },
      },
        h('span', { className: 'ssp-entry-icon' }, h(DesktopEntryIcon, { size: 16 })),
        h('span', { className: 'ssp-entry-label' }, copy.title),
        count > 0 ? h('span', { className: 'ssp-entry-count' }, String(count)) : null)
    }

    function DesktopEntryIcon({ size }) {
      const px = typeof size === 'number' ? size : 16
      return h('svg', {
        width: px, height: px, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round',
        'aria-hidden': 'true', focusable: 'false',
      },
        h('rect', { x: 1.5, y: 3.5, width: 9, height: 8, rx: 1.4 }),
        h('path', { d: 'M13 5.2v6.6a1.6 1.6 0 0 1-1.6 1.6H5' }))
    }

    /**
     * Mount the reading-position memory, the row drag, and the split tab type.
     * @param ctx - the Client root context.
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-split: dictionaries')
      const t = ctx.locale.bind(NS)

      ctx.effect(() => {
        const element = document.createElement('style')
        element.dataset.plugin = NS
        element.textContent = CSS
        document.head.appendChild(element)
        return () => { element.remove() }
      }, 'session-split: stylesheet')

      ctx.effect(() => installScrollMemory(), 'session-split: reading positions')

      /**
       * Open one right-column tab for a Session, from a pane.
       *
       * A pane renders only the Conversation body, so the shipped Session header — and
       * every control it carries, including the right-column toggle and the Design
       * Studio button — never mounts. Those panels are not gone: they are right-column
       * tabs registered on `sidebarRightTabs`, and that surface opens them by kind for a
       * given Session. This is how a pane reaches them without the header.
       * @param kind - registered right-column tab type.
       * @param sessionId - Session whose workspace the tab belongs to.
       * @returns whether the sidebar accepted the request.
       */
      function openSidebarTab(kind, sessionId) {
        const right = ctx.get('sidebarRight')
        if (right === undefined || typeof right.openTab !== 'function') {
          console.warn('[session-split] the right column is not available in this profile')
          return false
        }
        // The right column serves the Session the centre currently mounts, and a desktop
        // mounts none: asking it for a pane's Session fails with "no session surface is
        // mounted". Those panels belong beside a Session being read, so the request
        // leaves the desktop and continues on the plain Conversation, where the column
        // has a surface — and where its panel then has room to render.
        workspaceNavigator.current?.open(sessionId, () => {
          // The column mounts with the Session it was opened for, which is after the
          // centre switches; one frame is not always enough, so the open is retried.
          // Each attempt runs outside the click's own render: asking the column to open
          // while the click handler still holds the unmounting desktop makes React
          // update an unmounted tree (error #185).
          const attempt = (left) => {
            try {
              if (typeof right.isExpanded === 'function' && right.isExpanded(sessionId) === false
                && typeof right.toggleExpanded === 'function') right.toggleExpanded(sessionId)
              // The surface takes the tab kind as a bare string and binds it to the
              // Session it is already serving; an object seed opened the default tab
              // instead, which is how a Design Studio request landed on "Start".
              right.openTab(kind)
              // Opening adds the tab; the column keeps whichever tab was active, so the
              // reader would land on the previous one. Focus the tab just opened.
              if (typeof right.focus === 'function' && typeof right.active === 'function') {
                // `active()` reports the live tab row, whose identity field is `id`; the
                // registry kind is what this request named.
                const opened = right.openTabs.getSnapshot().find(row => row.kind === kind && row.sessionId === sessionId)
                if (opened !== undefined && right.active()?.tabId !== opened.tabId) right.focus(opened.tabId)
              }
              return true
            } catch (error) {
              if (left > 0) {
                setTimeout(() => { attempt(left - 1) }, 220)
                return true
              }
              console.warn(`[session-split] right-column tab "${kind}" could not open:`, error)
              return false
            }
          }
          // Wait for the centre to finish switching before touching the column: the
          // desktop unmounts on this very click, and reporting into it afterwards is
          // what produced the update-after-unmount warning.
          const start = (left) => {
            const column = document.querySelector('[data-rightbar-col] [data-sidebar-right-session]')
            const mounted = column?.getAttribute('data-sidebar-right-session')
            if (mounted === sessionId || left <= 0) {
              setTimeout(() => { attempt(6) }, 0)
              return
            }
            setTimeout(() => { start(left - 1) }, 140)
          }
          setTimeout(() => { start(24) }, 120)
        })
        return true
      }
      openSidebarTabRef.current = openSidebarTab
      workspaceNavigator.current = {
        /**
         * Leave the desktops and read one Session in the centre.
         * @param sessionId - Session to open.
         * @param after - called once the centre has switched.
         */
        open(sessionId, after) {
          const workspace = ctx.get('uiWorkspace')
          if (workspace === undefined || typeof workspace.openSession !== 'function') {
            console.warn('[session-split] Session navigation is unavailable in this profile')
            return false
          }
          paneStore.setEngaged(false)
          workspace.openSession(sessionId)
          if (after !== undefined) after()
          return true
        },
      }

      /**
       * Right-column tab types this Session may open.
       *
       * Read from the registry so a pane offers whatever the deployment installed rather
       * than a hardcoded list, and so a tab that leaves the profile stops being offered.
       */
      const readSidebarTabs = () => {
        const registry = ctx.get('sidebarRightTabs')
        if (registry === undefined) return []
        // `kinds` is a collection on the registry, not a call; a profile that exposes it
        // as a method is read the same way.
        let kinds = []
        try {
          const source = typeof registry.kinds === 'function' ? registry.kinds() : registry.kinds
          kinds = source === undefined || source === null
            ? []
            // A Map keys the kinds; a plain object or array names them as strings.
            : source instanceof Map ? [...source.keys()]
              : Array.isArray(source) ? [...source]
                : typeof source === 'object' ? Object.keys(source)
                  : []
        } catch (error) {
          console.warn('[session-split] the right-column tab registry could not be read:', error)
          return []
        }
        return kinds.map((kind) => {
          let title = String(kind)
          try {
            const descriptor = typeof registry.get === 'function' ? registry.get(kind) : undefined
            if (descriptor !== undefined) {
              title = typeof descriptor.title === 'function' ? String(descriptor.title()) : String(descriptor.title ?? kind)
            }
          } catch { /* a descriptor without a readable title keeps its kind */ }
          return { kind, title }
        })
      }
      sidebarTabStore.set(readSidebarTabs)

      /**
       * Keep a pane's Session marked read while the pane is showing it.
       *
       * The status table acknowledges only the one Session the visible main view
       * retains, and a pane is a different reference source, so reading a Session in a
       * pane left its finished-unread marker up: the green dot stayed no matter how long
       * the reader looked at it. The Host still owns the record, so this reports only
       * what the pane already paints — a completion whose own turn/end has arrived in
       * this pane's window — and stops the moment the pane closes.
       * @param sessionId - Session the pane is showing.
       * @param binding - the pane's binding, whose event window holds what it paints.
       * @param signal - the pane's lifetime.
       * @returns a disposer that stops acknowledging.
       */
      function acknowledgeWhileShown(sessionId, binding, signal) {
        const status = ctx.get('remote')?.sessionStatus
        if (status === undefined || typeof status.mark !== 'function') return () => {}
        let attempted = 0
        let running = false
        const settle = () => {
          if (signal.aborted || running) return
          let completed = 0
          for (const { event } of binding.eventSource.getSnapshot().entries) {
            if (event.type === 'turn/end' && event.data.turn > completed) completed = event.data.turn
          }
          if (completed === 0 || completed <= attempted) return
          running = true
          attempted = completed
          // `read` also clears an explicit unread reminder; `acknowledge` advances only
          // the read position, so a finished Session would keep its marker up.
          Promise.resolve(status.mark(sessionId, { type: 'read', throughTurn: completed }))
            .catch((error) => {
              // A rejected mark means the Host could not confirm it; the pane keeps
              // painting and the next completion retries.
              console.warn('[session-split] reading acknowledgement rejected:', error)
            })
            .finally(() => { running = false })
        }
        const releaseEvents = binding.eventSource.subscribe(settle)
        settle()
        return () => { releaseEvents() }
      }

      ctx.inject(['resources', 'layout'], (scope) => {
        const sessions = ctx.get('sessions')

        /**
         * Wait until the Session list knows an id.
         *
         * A pane restored from storage can be asked for before the list loads.
         * Retaining an unknown id throws, which would fail the pane the reader
         * had left open, so the request waits instead.
         * @param sessionId - Session to wait for.
         * @param signal - aborts the wait when the resource is released.
         * @returns whether the Session became known before the abort.
         */
        const waitForSession = (sessionId, signal) => new Promise((resolve) => {
          const known = () => sessions.list.getSnapshot().byId[sessionId] !== undefined
          if (known()) { resolve(true); return }
          let timer
          const finish = (found) => {
            window.clearInterval(timer)
            window.clearTimeout(deadline)
            signal.removeEventListener('abort', onAbort)
            resolve(found)
          }
          const onAbort = () => { finish(false) }
          // Bounded: a Session the list never names would otherwise keep the stream
          // waiting forever, and the pane would sit at "loading" with nothing drawn.
          // Giving up lets retention decide, which is what actually opens the pane.
          const deadline = window.setTimeout(() => { finish(false) }, SESSION_WAIT_MS)
          timer = window.setInterval(() => { if (known()) finish(true) }, 120)
          signal.addEventListener('abort', onAbort, { once: true })
        })

        ctx.effect(() => scope.resources.register({
          protocol: PANE_PROTOCOL,
          async *open(resourceAddress, { signal }) {
            const sessionId = parseAddress(resourceAddress)
            if (sessionId === undefined) throw new Error(`session-split: invalid address "${resourceAddress}"`)
            // A pane restored from storage can be asked for before the Session
            // list has loaded. Retaining an id the manager does not know yet
            // throws, so the request waits for the list instead of failing the
            // pane the reader had left open.
            // The list is a page of summaries, not a registry: a Session the shell is
            // already showing can be absent from it. Waiting only for listed ids left
            // the pane blank for the very Session the reader was looking at, so the
            // wait is a head start rather than a gate — retention decides.
            await waitForSession(sessionId, signal)
            if (signal.aborted) return
            let reference
            try {
              // A pane renders a transcript, so it has to retain the assembly the
              // transcript is folded from. Without this facet the reference carries the
              // Session object and its title but no folded event window, and the pane
              // shows an empty body for a Session that has messages.
              reference = sessions.retain(sessionId, { source: 'sessionSplit', signal, facets: { conversation: true } })
            } catch (error) {
              // A Session that is neither listed nor retained cannot be shown; the
              // pane reports its own state instead of crashing the board.
              if (!(error instanceof Error)) throw error
              return
            }
            // Retention starts the Session's log opening but does not wait for it.
            // Yielding before that finishes hands the pane a Session whose events
            // are still empty, and it renders the shell with no transcript: the
            // blank pane a reader sees for any Session not already open elsewhere.
            try {
              await reference.ready
            } catch (error) {
              // The open failed or the pane was released while waiting; the pane
              // stays empty and the reference below releases as usual.
              if (!(error instanceof Error)) throw error
              return
            }
            if (signal.aborted) return
            const stopAcking = acknowledgeWhileShown(sessionId, reference.binding, signal)
            try {
              yield { ok: true, value: { sessionId, reference } }
              await new Promise((resolve) => {
                if (signal.aborted) { resolve(); return }
                signal.addEventListener('abort', () => { resolve() }, { once: true })
              })
            } finally {
              stopAcking()
              reference.release()
            }
          },
        }), 'session-split: resource')

        ctx.inject(['layout'], (layoutScope) => {
          const layout = layoutScope.layout
          leaveBoard = () => {
            paneStore.setEngaged(false)
            layout.selectPanel(null)
          }
          ensureBoard = () => { layout.selectPanel(MAIN_KEY) }

          // The way in, beside the Workspaces list the reader already uses. It has to
          // be an explicit entry: reaching the board any other way would make every
          // sidebar click change meaning without the reader asking for it.
          const entryCopy = {
            title: t('view.title'),
            hint: t('view.hint'),
            leave: t('view.leave'),
          }
          // A shortcut so the view is one keystroke away. The default is free in every
          // profile; the reader can rebind it in Settings, which is where Cmd/Ctrl+B
          // already lives as the left-sidebar toggle.

          ctx.effect(() => ctx.shortcuts.register({
            id: 'sessionSplit.workspaces',
            label: () => t('view.title'),
            aliases: ['desktops', 'workspaces', 'split', '多桌面', '工作区'],
            defaults: {
              'desktop:macos': { code: 'KeyD', modifiers: ['primary', 'shift'] },
              'desktop:windows': { code: 'KeyD', modifiers: ['primary', 'shift'] },
              'desktop:linux': { code: 'KeyD', modifiers: ['primary', 'shift'] },
              'web:macos': { code: 'KeyD', modifiers: ['primary', 'shift'] },
              'web:windows': { code: 'KeyD', modifiers: ['primary', 'shift'] },
            },
            // The same places the sidebar row works from: typing in a field must not
            // open a desktop, and a terminal owns its own chords.
            regions: ['page'],
            modals: [],
            resolve: () => activeStore().engaged()
              ? { status: 'handled', run: () => { activeStore().setEngaged(false) } }
              : { status: 'handled', run: () => { activeStore().setEngaged(true) } },
          }), 'session-split: desktop shortcut')
          // `sidebar.footer.action` is a list slot, so this adds a row beside the other
          // footer actions instead of claiming a name the shell already owns.
          // `sidebar.workspaces` is a single slot and cannot take a second entry.
          ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
            name: 'sidebar.footer.action',
            id: 'session-split',
            locale: NS,
            inject: () => ({ copy: entryCopy }),
          }, DesktopEntry))

          ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: MAIN_KEY,
            children: { 'session.split.conversation': { kind: 'single', scope: 'session' } },
            // The main slot injects no locale, so the copy the board needs is
            // bound here, where `t` exists.
            inject: () => ({
              closeLabel: t('pane.close'),
              splitLabel: t('pane.split'),
              pickerState: {
                title: t('picker.title'),
                placeholder: t('picker.placeholder'),
                empty: t('picker.empty'),
                untitled: t('picker.untitled'),
              },
              spaceCopy: {
                add: t('space.add'),
                rename: t('space.rename'),
                discard: t('space.discard'),
                untitled: t('space.untitled'),
                empty: t('space.empty'),
              },
            }),
          }, SplitBoard))

          ctx.slots.inject('session.split.conversation', () => ctx.slots.register({
            name: 'session.split.conversation',
          }, SplitConversation))

          ctx.effect(() => installRowDrag(
            { hint: t('drop.hint'), self: t('drop.self'), done: t('drop.done'),
              preview: t('drop.preview'), untitled: t('drop.untitled'),
              left: t('drop.left'), right: t('drop.right'),
              top: t('drop.top'), bottom: t('drop.bottom'),
              tooSmall: t('drop.tooSmall') },
            // `byId` is the sidebar's summary map and may not name a Session that is
            // open but off the loaded page; `items` is the ordered list and is the
            // same source the sidebar rows are built from.
            sessionId => {
              const snapshot = sessions.list.getSnapshot()
              return snapshot.byId[sessionId]?.displayTitle
                ?? snapshot.items?.find(item => item.sessionId === sessionId)?.title
                ?? undefined
            },
            (sessionId, targetId, side) => {
              // Read the centre Session before switching the panel: once the board
              // is shown the Conversation unmounts and there is nothing to read.
              const keep = centreBody()?.getAttribute('data-conversation-session') ?? undefined
              if (!paneStore.add(sessionId, targetId, side, keep)) return false
              paneStore.setEngaged(true)
              layout.selectPanel(MAIN_KEY)
              // A drop makes the new pane the one the next click changes.
              const opened = leavesOf(paneStore.get()).find(leaf => leaf.sessionId === sessionId)
              if (opened !== undefined) focusStore.set(opened.id)
              return true
            },
            () => document.querySelector(BOARD_SELECTOR) !== null,
            // Leave the view so the untouched click reaches the shell, which opens
            // the Session the way it always does. The arrangements are kept.
            () => { leaveView() },
          ), 'session-split: row drag')

          // A stored layout outlives the Sessions it names, so it is checked
          // against the Session list before drawing. The list is empty until its
          // first load lands, and pruning against an empty list would erase every
          // pane the reader left open, so nothing is dropped before then.
          // A restored layout has to be shown: the centre column opens on the
          // Conversation, so without this the reader's split stays in storage and
          // never comes back after a reload.
          // The board is a place the reader opens, not a mode the plugin imposes.
          // Showing it merely because panes exist would turn every ordinary sidebar
          // click afterwards into a pane operation; the view stays up exactly while
          // it is engaged, so leaving it restores plain navigation.
          const keepBoard = () => paneStore.engaged()
          /**
           * Show the board when it is warranted, and take it down when it is not.
           *
           * Runs again after mount: at composition time the panel service is not
           * necessarily ready to accept a selection, and a single missed call left
           * the reader on the Conversation with a workspace set they could not see.
           */
          // `selectPanel` aborts whichever navigation is in flight, and creating a
          // Session from the sidebar is one: a redundant call while that create is
          // pending cancelled the switch to the Session it had just made, so the
          // click looked ignored. Only a real change of panel is selected.
          let shownPanel = null
          const applyPanel = () => {
            const want = keepBoard() ? MAIN_KEY : null
            if (want === shownPanel) return
            shownPanel = want
            layout.selectPanel(want)
          }
          ctx.effect(() => {
            applyPanel()
            const raf = window.requestAnimationFrame(() => { applyPanel() })
            const timer = window.setTimeout(() => { applyPanel() }, 600)
            const unsubscribe = paneStore.subscribe(applyPanel)
            return () => {
              window.cancelAnimationFrame(raf)
              window.clearTimeout(timer)
              unsubscribe()
            }
          }, 'session-split: show restored layout')

          ctx.effect(() => {
            let loaded = false
            const prune = () => {
              const byId = sessions.list.getSnapshot().byId
              if (!loaded) {
                if (Object.keys(byId).length === 0) return
                loaded = true
              }
              const snapshot = sessions.list.getSnapshot()
              // Only a settled list can say a Session is gone; a loading or failed
              // one merely has not answered yet.
              const settled = snapshot.state !== 'loading' && snapshot.state !== 'error'
              // The list is one page of summaries and can omit a Session that is
              // still readable, so it cannot be the only witness. Retaining answers
              // whether the Session can actually be opened, which is the question
              // that matters to a pane; the list is the cheap first answer.
              const alive = (id) => {
                if (snapshot.byId[id] !== undefined) return true
                try {
                  const probe = sessions.retain(id, { source: 'sessionSplit:prune' })
                  probe.release()
                  return true
                } catch (error) {
                  if (!(error instanceof Error)) throw error
                  // A refused retain proves only that the Session cannot be opened
                  // right now, not that it was deleted: the summary list is a single
                  // page, so a perfectly readable Session outside it is absent from
                  // `byId` and can also refuse while its own load is in flight.
                  // Treating that refusal as deletion dropped panes the reader had
                  // just opened, so an unprovable Session is kept.
                  return undefined
                }
              }
              paneStore.prune(alive, settled)
            }
            prune()
            return sessions.list.subscribe(prune)
          }, 'session-split: prune layout')
        })
      })
    }

    return {
      // `remote.sessionStatus` declares the reading namespace the pane reads marks
      // through; without it the property is refused at runtime.
      // `uiWorkspace` opens a Session in the centre, which a desktop launcher needs: the
      // right column only serves the mounted centre Session, so its panels open after the
      // desktop is left.
      inject: ['slots', 'locale', 'resources', 'sessions', 'layout', 'shortcuts', 'remote', 'remote.sessionStatus', 'uiWorkspace'],
      apply,
    }
  },
})
