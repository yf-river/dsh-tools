import { access, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'

/** Path to the current DSH home, matching the plugin's identity store resolution. */
export function dshHomeDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return env.DSH_HOME || join(homedir(), '.dsh')
}

/**
 * Create the standalone `cua-mcp` profile manifest if it is missing. Returns the
 * manifest path and whether it was created; an existing manifest is left untouched.
 */
export async function ensureCuaMcpProfile(env: NodeJS.ProcessEnv = process.env): Promise<{ path: string; created: boolean }> {
  const directory = join(dshHomeDirectory(env), 'profiles', 'cua-mcp')
  const path = join(directory, 'package.json')
  try {
    await access(path)
    return { path, created: false }
  } catch { /* manifest does not exist yet */ }
  await mkdir(directory, { recursive: true })
  const manifest = {
    name: 'dsh-profile-cua-mcp',
    private: true,
    dependencies: {},
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-cua-mcp'] } },
  }
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return { path, created: true }
}

/** Split a command line into argv, honoring single and double quotes. */
export function parseCommandLine(command: string): string[] {
  const argv: string[] = []
  let current = ''
  let quote: '"' | '\'' | undefined
  let hasToken = false
  for (let index = 0; index < command.length; index++) {
    const char = command[index]!
    if (quote !== undefined) {
      if (char === quote) { quote = undefined; continue }
      if (char === '\\' && quote === '"' && index + 1 < command.length) { current += command[++index]!; continue }
      current += char
      continue
    }
    if (char === '"' || char === '\'') { quote = char; hasToken = true; continue }
    if (/\s/.test(char)) {
      if (hasToken) { argv.push(current); current = ''; hasToken = false }
      continue
    }
    current += char
    hasToken = true
  }
  if (quote !== undefined) throw new Error('Unterminated quote in command line.')
  if (hasToken) argv.push(current)
  return argv
}
