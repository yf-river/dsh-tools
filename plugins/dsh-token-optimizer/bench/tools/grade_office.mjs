#!/usr/bin/env node
// Structural grading for one office task workspace (public L1 only: no truth values exist here).
// Usage: node tools/grade_office.mjs <task_dir> <workspace>
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'

const [taskDir, ws] = process.argv.slice(2)
const manifest = JSON.parse(readFileSync(join(taskDir, 'task_manifest.json'), 'utf8'))
const problems = []
const detail = {}
const deliv = join(ws, 'deliverables')
function parseCsv(text) {
  text = text.replace(/^\uFEFF/, '')
  const rows = []
  let row = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false }
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); cell = ''; rows.push(row); row = [] }
    else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row) }
  return rows.filter(r => !(r.length === 1 && r[0] === ''))
}
const expectedFiles = new Set(Object.keys(manifest.outputs))
if (!existsSync(deliv)) problems.push('missing deliverables/ directory')
else {
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else { const rel = relative(deliv, p).split('\\').join('/'); if (!expectedFiles.has(rel)) problems.push('extra deliverable: ' + rel) } } }
  walk(deliv)
  for (const [name, spec] of Object.entries(manifest.outputs)) {
    const p = join(deliv, name)
    const d = { rows: 0, problems: [] }
    detail[name] = d
    if (!existsSync(p) || !statSync(p).isFile()) { problems.push(name + ': missing'); continue }
    let rows
    try { rows = parseCsv(readFileSync(p, 'utf8')) } catch (e) { problems.push(name + ': unreadable: ' + e.message); continue }
    if (!rows.length) { problems.push(name + ': empty'); continue }
    const header = rows[0]
    if (header.join(',') !== spec.headers.join(',')) problems.push(name + ': header mismatch [' + header.join(',') + ']')
    const keyIdx = header.indexOf(spec.key)
    const seen = new Set()
    for (let r = 1; r < rows.length; r++) {
      const cols = rows[r]
      if (cols.length !== spec.headers.length) { problems.push(name + ': row ' + (r + 1) + ' has ' + cols.length + ' columns'); continue }
      if (keyIdx >= 0) { const k = cols[keyIdx]; if (!k) problems.push(name + ': empty key row ' + (r + 1)); else if (seen.has(k)) problems.push(name + ': duplicate key ' + k); seen.add(k) }
      for (const [col, type] of Object.entries(spec.types || {})) {
        const v = cols[header.indexOf(col)]
        if (v === undefined) continue
        if (type === 'integer' && !/^-?\d+$/.test(v)) problems.push(name + ': bad integer at row ' + (r + 1) + ' ' + col)
        if (type === 'integer_or_unknown' && v !== 'UNKNOWN' && !/^-?\d+$/.test(v)) problems.push(name + ': bad integer_or_unknown at row ' + (r + 1) + ' ' + col)
      }
      d.rows++
    }
  }
}
// deliverables only; inputs/ and scratch/ are allowed alongside.
const res = { passed: problems.length === 0, structural: true, rows: detail, problems: problems.slice(0, 20), problemCount: problems.length }
console.log(JSON.stringify(res))
process.exit(res.passed ? 0 : 1)
