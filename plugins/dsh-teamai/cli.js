#!/usr/bin/env node
/**
 * CLI for installing and configuring TeamAI for DSH.
 *
 *   dsh-teamai setup --endpoint URL --token TOKEN
 *   dsh-teamai status
 *
 * The token is passed through the child environment, not persisted in DSH
 * configuration. TeamAI's own CLI owns token storage and reuse.
 *
 * @module @yf-river/dsh-teamai/cli
 */
import { join } from 'node:path'

import { install, resolveConfig } from './index.js'

function parse(argv) {
  const args = argv.slice(2)
  const command = args[0] ?? 'help'
  const values = {}
  for (let i = 1; i < args.length; i++) {
    const arg = args[i]
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`)
    const value = args[i + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`)
    values[arg.slice(2)] = value
    i++
  }
  return { command, values }
}

const usage = `Usage:
  dsh-teamai setup --endpoint <url> --token <token>
  dsh-teamai status

Environment: TEAMAI_HTTP_ENDPOINT, TEAMAI_API_TOKEN, TEAMAI_HOME, TEAMAI_BIN, DSH_HOME, DSH_BIN
`

try {
  const { command, values } = parse(process.argv)
  if (command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(usage)
  } else if (command === 'status') {
    const config = resolveConfig({})
    process.stdout.write(`${JSON.stringify({
      endpointConfigured: Boolean(config.endpoint),
      tokenConfigured: Boolean(config.apiToken),
      teamaiHome: config.teamaiHome ?? join(config.home, '.teamai'),
      dshHome: config.dshHome,
    }, null, 2)}\n`)
  } else if (command === 'setup') {
    if (!values.endpoint && !process.env.TEAMAI_HTTP_ENDPOINT) throw new Error('--endpoint is required (or set TEAMAI_HTTP_ENDPOINT)')
    if (!values.token && !process.env.TEAMAI_API_TOKEN) throw new Error('--token is required (or set TEAMAI_API_TOKEN)')
    const report = await install({
      endpoint: values.endpoint ?? process.env.TEAMAI_HTTP_ENDPOINT,
      apiToken: values.token ?? process.env.TEAMAI_API_TOKEN,
    })
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    throw new Error(`unknown command: ${command}\n${usage}`)
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
}
