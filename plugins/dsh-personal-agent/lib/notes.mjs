/** 速记本：收下「以后想做」的念头，不派活、不催办。纯函数，无 I/O。 */
export const NOTE_TEXT_MAX = 280
export const NOTE_MAX_ITEMS = 500
export const NOTE_STATUS = ['open', 'delegated', 'done']

export function ensureNotes(state) {
  if (!state || typeof state !== 'object') return []
  if (!Array.isArray(state.notes)) state.notes = []
  for (const n of state.notes) {
    if (!n || typeof n !== 'object') continue
    if (typeof n.id !== 'string' || !n.id) n.id = 'n' + String(n.createdAt || Date.now()) + Math.random().toString(36).slice(2, 6)
    if (typeof n.text !== 'string') n.text = String(n.text || '')
    if (!NOTE_STATUS.includes(n.status)) n.status = n.doneAt ? 'done' : 'open'
    if (typeof n.createdAt !== 'number') n.createdAt = Number(n.createdAt) || 0
    if (typeof n.updatedAt !== 'number') n.updatedAt = n.createdAt
  }
  return state.notes
}

export function cleanNoteText(value) {
  return String(value === undefined || value === null ? '' : value).replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim().slice(0, NOTE_TEXT_MAX)
}

/** 新增一条速记。空文本返回 null；与未处理的同文重复时返回已有记录（duplicate=true）。 */
export function addNote(state, input = {}, at = Date.now()) {
  const notes = ensureNotes(state)
  const text = cleanNoteText(input.text)
  if (!text) return null
  const same = notes.find(n => n.text === text && n.status !== 'done')
  if (same) return { note: same, duplicate: true }
  if (notes.length >= NOTE_MAX_ITEMS) {
    const oldestFinished = notes.slice().sort((a, b) => (a.status === 'done' ? a.updatedAt || 0 : Infinity) - (b.status === 'done' ? b.updatedAt || 0 : Infinity))[0]
    if (!oldestFinished || oldestFinished.status !== 'done') throw Object.assign(new Error('速记本已满 ' + NOTE_MAX_ITEMS + ' 条，先清理几条已划掉的'), { status: 400 })
    notes.splice(notes.indexOf(oldestFinished), 1)
  }
  const note = { id: 'n' + at + Math.random().toString(36).slice(2, 6), text, createdAt: at, updatedAt: at, status: 'open', source: String(input.source || 'user') }
  notes.push(note)
  return { note, duplicate: false }
}

export function findNote(state, id) {
  return ensureNotes(state).find(n => n.id === String(id || '')) || null
}

export function completeNote(state, id, at = Date.now()) {
  const note = findNote(state, id)
  if (!note || note.status === 'done') return note
  note.status = 'done'; note.doneAt = at; note.updatedAt = at
  return note
}

/** 改一条速记的文字：空文本或找不到返回 null；保留 status/createdAt/source 等不变。 */
export function updateNote(state, id, input = {}, at = Date.now()) {
  const note = findNote(state, id)
  if (!note) return null
  const text = cleanNoteText(input && input.text)
  if (!text) return null
  note.text = text
  note.updatedAt = at
  note.editedAt = at
  return note
}

export function restoreNote(state, id, at = Date.now()) {
  const note = findNote(state, id)
  if (!note || note.status !== 'done') return note
  note.status = note.delegatedAt ? 'delegated' : 'open'
  delete note.doneAt
  note.updatedAt = at
  return note
}

export function removeNote(state, id) {
  const notes = ensureNotes(state)
  const at = notes.findIndex(n => n.id === String(id || ''))
  if (at < 0) return false
  notes.splice(at, 1)
  return true
}

export function noteStats(state) {
  const notes = ensureNotes(state)
  const open = notes.filter(n => n.status === 'open')
  const delegated = notes.filter(n => n.status === 'delegated')
  const done = notes.filter(n => n.status === 'done')
  return { total: notes.length, open: open.length, delegated: delegated.length, done: done.length, openTexts: open.map(n => n.text), recentOpen: open.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 8) }
}

export function markNoteDelegated(state, id, at = Date.now()) {
  const note = findNote(state, id)
  if (!note || note.status === 'done') return null
  note.status = 'delegated'; note.delegatedAt = at; note.updatedAt = at
  return note
}
