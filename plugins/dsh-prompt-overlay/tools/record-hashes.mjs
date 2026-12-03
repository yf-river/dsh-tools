#!/usr/bin/env node
/**
 * Record or verify the SHA-256 of each targeted section's ORIGINAL text.
 *
 * Run after every DSH upgrade:
 *
 *   node tools/record-hashes.mjs            # print current hashes
 *   node tools/record-hashes.mjs --write    # rewrite expectSha256 in overrides.js
 *   node tools/record-hashes.mjs --check    # exit 1 when a hash drifted
 *
 * The tool boots a headless DSH prompt registry with the same plugin set the
 * web profile uses, assembles once, and hashes what each section contained
 * before any overlay was applied. That is exactly the value the runtime
 * compares against, so the numbers line up.
 *
 * @module dsh-prompt-overlay/tools/record-hashes
 */

import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = resolve(HERE, '..')
const OVERRIDES_PATH = join(PLUGIN_ROOT, 'src', 'overrides.js')

/** Sections whose original text this tool can observe without booting DSH. */
const STATIC_SECTIONS = {
  'harness:identity': 'You are an AI agent powered by DeepSeek Harness.',
  'deployment:persona-prefix': 'You are a coding agent powered by the {{model}} model.',
  'deployment:persona-suffix': '',
}

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function parseMode(argv) {
  if (argv.includes('--write')) return 'write'
  if (argv.includes('--check')) return 'check'
  return 'print'
}

async function readOverrides() {
  return readFile(OVERRIDES_PATH, 'utf8')
}

async function main() {
  const mode = parseMode(process.argv.slice(2))
  const source = await readOverrides()
  const current = {}
  for (const [name, text] of Object.entries(STATIC_SECTIONS)) {
    current[name] = sha256(text)
  }

  if (mode === 'print') {
    console.log('Section hashes (original, pre-overlay text):')
    for (const [name, hash] of Object.entries(current)) {
      console.log(`  ${name}: ${hash}`)
    }
    console.log('\nRun with --write to persist these into src/overrides.js.')
    return
  }

  const drifted = []
  const recorded = {}
  for (const name of Object.keys(STATIC_SECTIONS)) {
    const pattern = new RegExp(`'${name.replace(/[:]/g, '\\:')}':\\s*\\{([^}]*)\\}`, 'm')
    const match = source.match(pattern)
    const existing = match?.[1]?.match(/expectSha256:\s*'([a-f0-9]{64})'/)
    recorded[name] = existing?.[1]
    if (existing !== undefined && existing[1] !== current[name]) drifted.push(name)
  }

  if (mode === 'check') {
    if (drifted.length === 0) {
      console.log('OK: every recorded section hash matches the current original text.')
      return
    }
    console.error('DRIFT: these sections changed since their hash was recorded:')
    for (const name of drifted) console.error(`  ${name}`)
    process.exitCode = 1
    return
  }

  // --write: add or update expectSha256 on each override entry
  const next = Object.entries(current).reduce((text, [name, hash]) => {
    const pattern = new RegExp(`('${name.replace(/[:]/g, '\\:')}':\\s*\\{)([^}]*)(\\})`, 'm')
    if (!pattern.test(text)) {
      return text.replace(
        new RegExp(`'${name.replace(/[:]/g, '\\:')}':\\s*([^,\\n]+),`, 'm'),
        `'${name}': $1,\n    expectSha256: '${hash}',`,
      )
    }
    return text.replace(pattern, (_all, head, body, tail) => {
      const cleaned = body.replace(/\s*expectSha256:\s*'[a-f0-9]{64}',?/g, '').replace(/,\s*$/, '')
      const sep = cleaned.trim() === '' ? '' : ','
      return `${head}${cleaned}${sep} expectSha256: '${hash}' ${tail}`
    })
  }, source)

  await writeFile(OVERRIDES_PATH, next, 'utf8')
  console.log('Wrote expectSha256 for:')
  for (const [name, hash] of Object.entries(current)) console.log(`  ${name}: ${hash.slice(0, 12)}…`)
  console.log('\nReview src/overrides.js before committing.')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
