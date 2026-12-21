/**
 * Composer history, browser half: ↑/↓ to walk the prompts this Session already
 * sent, a palette (`Ctrl+R` on Windows/Linux, `Cmd+R` on macOS) that searches
 * every Session the Host has recorded, and a small set of draft stashes for
 * work in progress.
 *
 * Both surfaces write through the public `inputActions.setDraft`, so the draft
 * stays the shell's: nothing here edits the Lexical document directly, and no
 * Session event is written. A restored prompt that carried `@file` or
 * `/command` chips comes back as plain text — `setDraft` takes text, and
 * rebuilding chip identity would mean writing the shell's editor internals.
 *
 * Everything is one overlay-slot component because both surfaces are one
 * gesture on the composer: the arrow keys and the palette are never open at
 * once, and they read the same "what did this user type" source.
 */
window.__ModuleLoader__.load({
  id: '@yf-river/dsh-composer-history',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const { createPortal } = require('react-dom')

    /** Locale namespace for this plugin's own copy. */
    const NS = 'composer-history'
    /** Host route that searches the cross-Session prompt record. */
    const ROUTE = '/api/composer-history'
    /** Browser-local draft stashes; scratch state, never a Host record. */
    const STASH_KEY = 'dsh-composer-history.stashes'
    /** An unbounded stash list would be a second draft graveyard. */
    const MAX_STASHES = 100
    /**
     * Idle delay before the draft is registered as a recoverable stash.
     *
     * Typing keeps resetting it, so one stretch of writing owns exactly one
     * stash slot: intermediate `hel`, `hello`, `hello w` never accumulate.
     */
    const AUTO_SAVE_MS = 1500
    /**
     * Keydown events this plugin already consumed. The overlay slot is rendered
     * once per composer occurrence, so several mounts share the window; without
     * this each mount would answer the same gesture and the walk would advance
     * twice per key.
     */
    const consumed = new WeakSet()

    const zh = {
      'palette.placeholder': '搜索发过的提示词',
      'palette.local': '本会话',
      'palette.stashes': '草稿',
      'palette.global': '全部会话',
      'palette.empty': '没有匹配的提示词',
      'palette.loading': '正在搜索…',
      'palette.failed': '搜索失败，只显示本会话的历史',
      'palette.hint': '↑↓ 选择 · Enter 填入 · Esc 关闭',
      'palette.removeStash': '删除这份草稿',
    }
    const en = {
      'palette.placeholder': 'Search prompts you sent',
      'palette.local': 'This Session',
      'palette.stashes': 'Drafts',
      'palette.global': 'All Sessions',
      'palette.empty': 'No matching prompt',
      'palette.loading': 'Searching…',
      'palette.failed': 'Search failed; showing this Session only',
      'palette.hint': '↑↓ choose · Enter insert · Esc close',
      'palette.removeStash': 'Delete this stash',
    }

    /** Theme-token stylesheet; no literal colors. */
    const CSS = `
.ch-card{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(var(--dsh-composer-height,180px) + 16px);z-index:70;width:min(640px,calc(100vw - 32px));max-height:min(60vh,460px);display:flex;flex-direction:column;box-sizing:border-box;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-overlay);border:.5px solid var(--dsw-alias-border-l2);box-shadow:0 16px 40px color-mix(in srgb,#000 28%,transparent);overflow:hidden}
.ch-search{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:.5px solid var(--dsw-alias-border-l1)}
.ch-input{flex:1;min-width:0;border:none;outline:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px}
.ch-input::placeholder{color:var(--dsw-alias-label-tertiary)}
.ch-list{overflow:auto;padding:4px 0}
.ch-section{padding:6px 12px 2px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.ch-row{display:flex;align-items:flex-start;gap:8px;padding:6px 12px;cursor:pointer;border-left:2px solid transparent}
.ch-row[data-active='true']{background:var(--dsw-alias-interactive-bg-hover);border-left-color:var(--dsw-alias-brand-primary)}
.ch-text{flex:1;min-width:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);white-space:pre-wrap;overflow-wrap:anywhere;max-height:60px;overflow:hidden}
.ch-meta{flex:none;font-size:11px;line-height:20px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.ch-remove{flex:none;border:none;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:12px;line-height:20px;padding:0 4px;cursor:pointer;border-radius:4px}
.ch-remove:hover{color:var(--dsw-alias-label-primary)}
.ch-state{padding:14px 12px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.ch-foot{padding:6px 12px;border-top:.5px solid var(--dsw-alias-border-l1);font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
@media (prefers-reduced-motion:reduce){.ch-row{transition:none}}
`

    /** Visible text of one user message: text blocks only. */
    function textOfMessage(message) {
      const content = message?.content
      if (!Array.isArray(content)) return ''
      const parts = []
      for (const block of content) {
        if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text)
      }
      return parts.join('\n').trim()
    }

    /**
     * The composer editor holding focus, or null.
     * @param target - the keydown target.
     * @returns the Lexical host inside a composer card.
     */
    function composerEditorOf(target) {
      const node = target instanceof Element ? target : null
      const card = node?.closest?.('[data-composer-card]') ?? null
      if (card === null) return null
      return card.querySelector('[data-composer-input]')
    }

    /** Whether a trigger menu (`@` or `/`) owns the arrow keys right now. */
    function popupOpen() {
      return document.querySelector('[data-trigger-menu]') !== null
    }

    /**
     * Whether the caret sits at the very start of the draft.
     *
     * Only a caret at the start may turn ↑ into a recall: anywhere else the key
     * still belongs to the caret, and a draft holding just `@` or `/` must not
     * be replaced by an older prompt mid-typing.
     */
    function atDraftStart(editor, selection) {
      if (selection === null || !selection.isCollapsed || selection.rangeCount === 0) return false
      const caret = selection.getRangeAt(0)
      if (!editor.contains(caret.startContainer)) return false
      const before = document.createRange()
      before.selectNodeContents(editor)
      before.setEnd(caret.startContainer, caret.startOffset)
      const text = before.toString()
      return text.replace(/[\u200b\ufeff]/gu, '') === ''
    }

    /**
     * Put the caret at the very start of the draft.
     *
     * A restored prompt is walking history, not text to append to: leaving the
     * caret at the end would make the next ↑ (or a caret moved back up into the
     * first line) look like an edit request. Starting at the beginning keeps
     * the "↑ only at the draft start" rule consistent after every restore.
     * @param editor - the composer editor host.
     */
    function placeCaretAtStart(editor) {
      if (editor === null) return
      const selection = window.getSelection()
      if (selection === null) return
      const range = document.createRange()
      range.selectNodeContents(editor)
      range.collapse(true)
      selection.removeAllRanges()
      selection.addRange(range)
    }

    /**
     * Whether a draft holds something other than a trigger prefix.
     * @param text - the draft text.
     * @returns true when the draft is worth keeping.
     */
    function hasDraftText(text) {
      return text.replace(/[@/]/gu, '').trim() !== ''
    }

    /** Read the browser-local draft stashes. */
    function readStashes() {
      try {
        const raw = window.localStorage.getItem(STASH_KEY)
        const parsed = raw === null ? [] : JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        return parsed.filter(entry => typeof entry?.text === 'string' && entry.text.trim() !== '')
          .slice(0, MAX_STASHES)
      } catch {
        return []
      }
    }

    /** Write the draft stashes back, best effort. */
    function writeStashes(list) {
      try {
        window.localStorage.setItem(STASH_KEY, JSON.stringify(list.slice(0, MAX_STASHES)))
      } catch {
        /* A full or disabled localStorage costs the stash, never the draft. */
      }
    }

    /**
     * Prompt items of one Session from the event window the browser holds.
     * @param sessions - the Client sessions service.
     * @param sessionId - the Session whose window to read.
     * @returns prompt texts, oldest first.
     */
    function readPrompts(sessions, sessionId) {
      const entries = sessions?.binding?.(sessionId)?.eventSource.getSnapshot().entries ?? []
      const out = []
      for (const entry of entries) {
        if (entry.type !== 'event') continue
        const event = entry.event
        if (event?.type !== 'user/message') continue
        if (event.data?.source?.kind !== 'user') continue
        const text = textOfMessage(event.data)
        if (text !== '') out.push(text)
      }
      return out
    }

    /**
     * The palette: a bounded query surface over this Session, the stashes, and
     * the Host-wide prompt record.
     * @param props - initial query, the three item sources, pick and close callbacks, translator.
     * @returns the floating card.
     */
    function HistoryPalette({ initialQuery, localItems, stashes, loadGlobal, onPick, onClose, onRemoveStash, t }) {
      const [query, setQuery] = useState(initialQuery)
      const [remote, setRemote] = useState({ state: 'loading', items: [] })
      const [highlight, setHighlight] = useState(0)
      const inputRef = useRef(null)
      const listRef = useRef(null)
      const needle = query.trim().toLowerCase()

      useEffect(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      }, [])

      // One request per debounced query; a superseded answer is dropped.
      useEffect(() => {
        let live = true
        setRemote(previous => ({ state: 'loading', items: previous.items }))
        const timer = window.setTimeout(() => {
          loadGlobal(query).then((items) => {
            if (live) setRemote({ state: 'ready', items })
          }).catch(() => {
            if (live) setRemote({ state: 'failed', items: [] })
          })
        }, 140)
        return () => {
          live = false
          window.clearTimeout(timer)
        }
      }, [query, loadGlobal])

      const groups = useMemo(() => {
        const match = text => needle === '' || text.toLowerCase().includes(needle)
        const local = localItems.filter(item => match(item.text))
        const stashRows = stashes.filter(item => match(item.text))
        const seen = new Set([...local, ...stashRows].map(item => item.text))
        const global = remote.items.filter(item => match(item.text) && !seen.has(item.text))
        return [
          { id: 'local', title: t('palette.local'), rows: local },
          { id: 'stashes', title: t('palette.stashes'), rows: stashRows },
          { id: 'global', title: t('palette.global'), rows: global },
        ].filter(group => group.rows.length > 0)
      }, [localItems, stashes, remote.items, needle, t])

      const flat = useMemo(() => groups.flatMap(group => group.rows), [groups])

      // Keep the highlight inside the list as filtering shrinks it.
      useEffect(() => {
        setHighlight(current => (current < flat.length ? current : 0))
      }, [flat.length])

      // Bring the highlighted row into view without scrolling the page.
      useEffect(() => {
        const row = listRef.current?.querySelector('[data-active="true"]')
        row?.scrollIntoView?.({ block: 'nearest' })
      }, [highlight, flat.length])

      const pick = useCallback((item) => {
        if (item === undefined) return
        onPick(item.text)
      }, [onPick])

      const onKeyDown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
          return
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          event.stopPropagation()
          if (flat.length === 0) return
          setHighlight(current => {
            const next = current + (event.key === 'ArrowDown' ? 1 : -1)
            return (next + flat.length) % flat.length
          })
          return
        }
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          pick(flat[highlight])
        }
      }

      const body = groups.length > 0
        ? groups.map(group => h(React.Fragment, { key: group.id },
          h('div', { className: 'ch-section' }, group.title),
          group.rows.map((item) => {
            const index = flat.indexOf(item)
            return h('div', {
              key: `${group.id}:${String(index)}`,
              className: 'ch-row',
              'data-active': index === highlight ? 'true' : undefined,
              role: 'option',
              'aria-selected': index === highlight,
              onMouseEnter: () => setHighlight(index),
              onMouseDown: (event) => {
                event.preventDefault()
                pick(item)
              },
            },
            h('span', { className: 'ch-text' }, item.text),
            item.kind === 'stash'
              ? h('button', {
                type: 'button',
                className: 'ch-remove',
                title: t('palette.removeStash'),
                'aria-label': t('palette.removeStash'),
                onMouseDown: (event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  onRemoveStash(item.time)
                },
              }, '×')
              : h('span', { className: 'ch-meta' }, item.label ?? ''),
            )
          }),
        ))
        : h('div', { className: 'ch-state' },
          remote.state === 'loading' ? t('palette.loading')
            : remote.state === 'failed' ? t('palette.failed')
              : t('palette.empty'))

      return h('div', {
        className: 'ch-card',
        role: 'dialog',
        'aria-label': t('palette.placeholder'),
        onKeyDown,
        onMouseDown: event => event.stopPropagation(),
      },
      h('div', { className: 'ch-search' },
        h('input', {
          ref: inputRef,
          className: 'ch-input',
          type: 'text',
          value: query,
          placeholder: t('palette.placeholder'),
          'aria-label': t('palette.placeholder'),
          onChange: event => setQuery(event.target.value),
        })),
      h('div', { className: 'ch-list', ref: listRef, role: 'listbox' }, body),
      h('div', { className: 'ch-foot' }, t('palette.hint')),
      )
    }

    /**
     * Mount the two composer-history surfaces.
     * @param props - session standard kit plus this plugin's injected face.
     * @returns the floating palette while it is open, otherwise nothing.
     */
    function ComposerHistory({ sessionId, useInput, inputActions, face }) {
      const draft = useInput(state => state.draft)
      const draftRef = useRef(draft)
      draftRef.current = draft
      /** -1 = not browsing; otherwise a position in the snapshot taken on the first ↑. */
      const browse = useRef({ index: -1, stash: '', list: [], written: '' })
      const [palette, setPalette] = useState(null)
      const [stashes, setStashes] = useState(() => readStashes())
      /** The stash slot the current stretch of writing updates; null means the next save starts one. */
      const autoSlot = useRef(null)
      /** Last observed draft, so a cleared draft can still be kept. */
      const previousDraft = useRef(draft)
      /**
       * Draft text this plugin last wrote, or null before it wrote anything.
       * The null state matters: with `''` as the seed, clearing a typed draft
       * compares `'' === ''` and looks like a programmatic write.
       */
      const writtenRef = useRef(null)
      /** Draft slot the current draft was restored from, refined when it is edited. */
      const restoredSlot = useRef(null)

      /**
       * Store one draft, updating the slot this stretch of writing already owns.
       *
       * A stretch is identified by `autoSlot`: the timestamp of its first save.
       * Later saves overwrite that slot's text instead of adding a new one, so
       * pausing mid-sentence never leaves `hel` and `hello` behind as separate
       * entries. Anything with the same text elsewhere is dropped.
       * @param text - the draft to keep.
       * @param forceNew - start a fresh slot instead of updating the current one.
       * @param explicit - the slot to update, overriding the current stretch.
       */
      const rememberDraft = useCallback((text, forceNew = false, explicit = null) => {
        // Text that is only a trigger prefix (`@`, `/`) opens a menu; it is not
        // a draft worth walking back to.
        if (!hasDraftText(text)) return
        const list = readStashes()
        const slot = forceNew ? null : (explicit ?? autoSlot.current)
        const at = slot === null ? -1 : list.findIndex(entry => entry.time === slot)
        let time
        let next
        if (at >= 0) {
          time = list[at].time
          next = list.map((entry, index) => (index === at ? { text, time } : entry))
        } else {
          time = Date.now()
          next = [{ text, time }, ...list]
        }
        autoSlot.current = time
        next = next.filter(entry => entry.text !== text || entry.time === time).slice(0, MAX_STASHES)
        writeStashes(next)
        setStashes(next)
      }, [])

      /**
       * End a browse because the user edited the draft or sent it. Text
       * comparison cannot answer this: `setDraft` may be normalized by the
       * shell, so a restored prompt can come back slightly different. A real
       * edit is a DOM `input` event, which a programmatic editor update never
       * fires, and a send is Enter.
       */
      const browseEnds = useCallback(() => {
        if (browse.current.index === -1) return
        browse.current = { index: -1, stash: '', list: [], written: '' }
      }, [])

      const writeDraft = useCallback((text, caret = 'end') => {
        browse.current.written = text
        writtenRef.current = text
        inputActions.setDraft(text)
        // A palette pick or a stash restore can arrive while focus sits outside
        // the composer (the palette input had it); the next arrow gesture needs
        // the editor focused or the shell moves the caret instead.
        const editor = document.querySelector('[data-composer-card] [data-composer-input]')
        editor?.focus?.()
        if (caret === 'start') placeCaretAtStart(editor)
      }, [inputActions])

      // Keyboard and IME input inside the composer both surface as `input`
      // events on the editor; the programmatic draft write does not.
      useEffect(() => {
        const onInput = (event) => {
          if (composerEditorOf(event.target) === null) return
          browseEnds()
        }
        document.addEventListener('input', onInput, true)
        return () => { document.removeEventListener('input', onInput, true) }
      }, [browseEnds])

      // A send clears the draft without an `input` event, so the empty draft is
      // the end of that walk. Comparing text against what this plugin wrote
      // cannot serve here: the shell may normalize a restored draft.
      useEffect(() => {
        if (draft === '') { browseEnds(); restoredSlot.current = null }
      }, [draft, browseEnds])

      // A draft is worth keeping once writing stops. The idle delay is what
      // makes one stretch of typing own one slot; a draft that disappears —
      // cleared by hand or sent — is kept from the previous value, because by
      // then the timer may not have fired yet.
      useEffect(() => {
        const previous = previousDraft.current
        previousDraft.current = draft
        const programmatic = writtenRef.current !== null && writtenRef.current === draft
        const inherited = restoredSlot.current
        if (draft.trim() === '') {
          // A cleared draft that came from a stash is already kept there; one
          // that was typed is kept from the value it had a moment ago.
          if (previous.trim() !== '' && !programmatic && inherited === null) rememberDraft(previous, true)
          autoSlot.current = null
          restoredSlot.current = null
          return undefined
        }
        // A restored draft is already a stash entry; only editing it earns a write.
        if (programmatic) return undefined
        restoredSlot.current = null
        const timer = setTimeout(() => {
          rememberDraft(draftRef.current, false, inherited)
        }, AUTO_SAVE_MS)
        return () => { clearTimeout(timer) }
      }, [draft, rememberDraft])

      // Closing the tab or hiding it skips the idle delay.
      useEffect(() => {
        const flush = () => {
          const text = draftRef.current
          if (text.trim() === '' || (writtenRef.current !== null && writtenRef.current === text)) return
          rememberDraft(text)
        }
        const onHidden = () => { if (document.visibilityState === 'hidden') flush() }
        window.addEventListener('pagehide', flush)
        document.addEventListener('visibilitychange', onHidden)
        return () => {
          window.removeEventListener('pagehide', flush)
          document.removeEventListener('visibilitychange', onHidden)
        }
      }, [rememberDraft])

      /**
       * The texts ↑ walks through, newest last.
       *
       * Drafts come last, so ↑ starts at the newest unreleased draft and then
       * walks the Session's prompts newest-first. A stash repeating a prompt
       * text is dropped: the prompt stop already offers it.
       */
      const browseList = useCallback(() => {
        const prompts = readPrompts(face.sessions, sessionId)
        const seen = new Set(prompts)
        const drafts = readStashes()
          .filter(entry => !seen.has(entry.text))
          .reverse()
          .map(entry => ({ text: entry.text, slot: entry.time }))
        return [
          ...prompts.map(text => ({ text, slot: null })),
          ...drafts,
        ]
      }, [face, sessionId])

      /**
       * Put one walk item into the composer, remembering which draft slot it
       * came from: editing a restored draft must refine that entry rather than
       * leave the pre-edit text behind as a second one.
       * @param item - the walk item to restore.
       */
      const writeItem = useCallback((item) => {
        restoredSlot.current = item.slot
        writeDraft(item.text, 'start')
      }, [writeDraft])

      /** Move one step through this Session's prompts and stashes; false when there is nowhere to go. */
      const step = useCallback((direction) => {
        const current = browse.current
        if (direction === 'up') {
          if (current.index === -1) {
            const draft = draftRef.current
            const list = browseList()
            let index = list.length - 1
            // A draft that was just auto-saved is itself the newest entry: the
            // first ↑ would land on text the composer already shows and look
            // like a no-op. Start at the newest entry that differs.
            while (index >= 0 && list[index].text === draft) index -= 1
            if (index < 0) return false
            current.list = list.slice(0, index + 1)
            current.stash = draft
            current.index = index
          } else if (current.index > 0) {
            current.index -= 1
          } else {
            return true
          }
          writeItem(current.list[current.index])
          return true
        }
        if (current.index === -1) return false
        if (current.index < current.list.length - 1) {
          current.index += 1
          writeItem(current.list[current.index])
          return true
        }
        current.index = -1
        const stash = current.stash
        current.stash = ''
        writeDraft(stash)
        return true
      }, [browseList, writeDraft])

      const stashDraft = useCallback(() => {
        const text = draftRef.current
        if (text.trim() === '') return
        rememberDraft(text, true)
        autoSlot.current = null
        writeDraft('')
      }, [rememberDraft, writeDraft])

      const restoreStash = useCallback(() => {
        const [first, ...rest] = readStashes()
        if (first === undefined) return
        autoSlot.current = null
        writeStashes(rest)
        setStashes(rest)
        writeDraft(first.text, 'start')
      }, [writeDraft])

      const removeStash = useCallback((time) => {
        const next = readStashes().filter(entry => entry.time !== time)
        writeStashes(next)
        setStashes(next)
      }, [])

      const loadGlobal = useCallback((query) => face.loadGlobal(query), [face])

      useEffect(() => {
        const onKeyDown = (event) => {
          if (consumed.has(event) || event.defaultPrevented || event.isComposing) return
          if (palette !== null) return
          const editor = composerEditorOf(event.target)
          if (editor === null) return

          const mod = event.ctrlKey || event.metaKey
          if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'r') {
            consumed.add(event)
            event.preventDefault()
            setPalette({ query: '' })
            return
          }
          if (event.altKey && !mod && !event.shiftKey) {
            if (event.key === 'ArrowUp') {
              consumed.add(event)
              event.preventDefault()
              stashDraft()
              return
            }
            if (event.key === 'ArrowDown') {
              consumed.add(event)
              event.preventDefault()
              restoreStash()
              return
            }
          }
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          if (event.shiftKey || mod) return
          if (popupOpen()) return

          // ↑ recall only at the draft start: on any later line or column the
          // arrow belongs to the caret. A restored draft starts there, so
          // continued ↑/↓ still walks the history.
          if (!atDraftStart(editor, window.getSelection())) return
          // Both directions answer with "the walk moved"; consuming the key on
          // a miss would break the caret's own vertical movement.
          consumed.add(event)
          if (step(event.key === 'ArrowUp' ? 'up' : 'down')) event.preventDefault()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => { window.removeEventListener('keydown', onKeyDown, true) }
      }, [palette, stashDraft, restoreStash, step, browseEnds])

      if (palette === null) return null

      return createPortal(h(HistoryPalette, {
        initialQuery: palette.query,
        localItems: readPrompts(face.sessions, sessionId)
          .map((text, index) => ({ kind: 'local', text, key: String(index) })),
        stashes: stashes.map(entry => ({
          kind: 'stash',
          text: entry.text,
          time: entry.time,
          label: new Date(entry.time).toLocaleString(),
        })),
        loadGlobal,
        onPick: (text) => {
          setPalette(null)
          writeDraft(text)
        },
        onClose: () => { setPalette(null) },
        onRemoveStash: removeStash,
        t: face.t,
      }), document.body)
    }

    /**
     * Compose the browser half into the composer overlay slot.
     * @param ctx - the Client root context.
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'composer-history: dictionaries')
      ctx.effect(() => {
        const style = document.createElement('style')
        style.dataset.plugin = NS
        style.textContent = CSS
        document.head.appendChild(style)
        return () => { style.remove() }
      }, 'composer-history: stylesheet')

      const t = ctx.locale.bind(NS)
      const sessions = ctx.get('sessions')

      const face = {
        t,
        sessions,
        loadGlobal: async (query) => {
          const url = `${ROUTE}?limit=300&q=${encodeURIComponent(query.trim())}`
          const response = await fetch(url, { credentials: 'same-origin' })
          if (!response.ok) throw new Error(`composer-history: ${String(response.status)}`)
          const body = await response.json()
          const items = Array.isArray(body?.items) ? body.items : []
          return items
            .filter(item => typeof item?.text === 'string' && item.text.trim() !== '')
            .map(item => ({ kind: 'global', text: item.text, label: '' }))
        },
      }

      ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
        name: 'conversation.input.overlay',
        id: 'composer-history',
        order: 40,
        locale: NS,
        inject: () => ({ face }),
      }, ComposerHistory))
    }

    return {
      inject: ['slots', 'locale', 'sessions'],
      apply,
    }
  },
})
