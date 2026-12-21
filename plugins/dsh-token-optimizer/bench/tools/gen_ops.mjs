#!/usr/bin/env node
// Generate an ops task fixture into a workspace; expected exports go to a path OUTSIDE the workspace.
// Usage: node tools/gen_ops.mjs <task.task.json> <workspace> <exports.json>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { generate } from '../ops/fixtures/index.mjs'

const [taskPath, wsArg, exportsPath] = process.argv.slice(2)
const task = JSON.parse(readFileSync(taskPath, 'utf8'))
const ws = resolve(wsArg)
const { files, exports } = generate(task.fixture.generator, task.fixture.params ?? {})
for (const f of files) {
  const p = join(ws, f.path)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, f.content)
}
writeFileSync(resolve(exportsPath), JSON.stringify(exports))
console.log(JSON.stringify({ task: task.id, files: files.length, bytes: files.reduce((n, f) => n + f.content.length, 0) }))
