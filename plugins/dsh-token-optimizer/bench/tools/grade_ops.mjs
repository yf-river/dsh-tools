#!/usr/bin/env node
// Verify an ops task workspace. Usage: node tools/grade_ops.mjs <task.task.json> <workspace> <exports.json>
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { verifyWorkspace } from '../ops/verify.mjs'

const [taskPath, wsArg, exportsPath] = process.argv.slice(2)
const task = JSON.parse(readFileSync(taskPath, 'utf8'))
const exports = JSON.parse(readFileSync(exportsPath, 'utf8'))
const out = await verifyWorkspace(resolve(wsArg), task.verify, exports)
console.log(JSON.stringify(out))
process.exit(out.passed ? 0 : 1)
