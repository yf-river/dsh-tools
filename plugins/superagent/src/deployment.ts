/** 本地任务插件的安装配置。 */
import { LIMITS } from './limits.ts'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Volatile } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import { z } from 'zod'
import { packageRoot } from './infra/paths.ts'

const absolute = (description: string) => s.string().pattern(/^\//).description(`${description} Absolute path.`)
/** Plugin configuration of the dsh-superagent entry. Volatile fields apply without a restart because dsh-superagent reads them on each use; changing `stateDir` remounts the plugin. */
export const Config = s.object({
  clientOnly: s.boolean().default(false).description('Load the task interface without starting a local Router or Worker; use on a remote desktop client.'),
  stateDir: absolute('Directory for task state and execution history.').default(join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'state', 'superagent')),
  promptMaxChars: s.number().min(LIMITS.promptMaxChars.min).max(LIMITS.promptMaxChars.max).step(1).default(100000)
    .description('Largest saved prompt configuration, in characters.').volatile(),
  admissionContextMaxPages: s.number().min(LIMITS.admissionContextMaxPages.min).max(LIMITS.admissionContextMaxPages.max).step(1).default(10)
    .description('Pages of thread context one assessment may read.').volatile(),
  admissionContextTimeoutMs: s.number().min(LIMITS.admissionContextTimeoutMs.min).max(LIMITS.admissionContextTimeoutMs.max).step(1)
    .default(15000).description('Time limit of one context read during an assessment, in milliseconds.').volatile(),
  upstreamRepoRoot: absolute('Monorepo root that holds the plugin forks.')
    .default(resolve(packageRoot(), '..', '..')).description('Defaults to two directories above this package.'),
  upstreamBatchSize: s.number().min(1).max(300).step(1).default(50)
    .description('Maximum upstream commits inspected in one sync batch.').volatile(),
  upstreamGitTimeoutMs: s.number().min(1000).max(600000).step(1).default(60000)
    .description('Time limit of one git observation command, in milliseconds.').volatile(),
  upstreamScanMinutes: s.number().min(0).max(1440).step(1).default(0)
    .description('Minutes between automatic upstream scans; 0 disables the schedule.').volatile(),
})
export type DeploymentConfig = ReturnType<typeof Config>
export interface Machine {
  stateDir: string
  promptMaxChars: Volatile<number>
  admissionContextMaxPages: Volatile<number>
  admissionContextTimeoutMs: Volatile<number>
  upstreamRepoRoot: string
  upstreamBatchSize: Volatile<number>
  upstreamGitTimeoutMs: Volatile<number>
  upstreamScanMinutes: Volatile<number>
}
const MOVED: Record<string, string> = {
  repository: 'on the GitHub Source', branchPrefix: 'in the prepare command of the Execution settings', github: 'on the GitHub Source',
  feishu: 'on the Feishu Source', author: 'prompt text', repositoryPath: 'in the prepare command of the Execution settings',
  worktreeRoot: 'the ticket directory of the Execution settings', blockedCommands: 'in the Execution settings',
}

/** Read machine settings and reject unknown configuration keys (naming where deprecated keys moved). */
export function machineOf(config: DeploymentConfig): Machine {
  const unknown = Object.keys(config).filter(key => !(key in (Config.dict ?? {})))
  if (unknown.length) throw new Error(`dsh-superagent configuration has keys it does not use: ${unknown.map(key => MOVED[key] ? `${key} (now ${MOVED[key]})` : key).join(', ')}; docs/006-deployment.md lists the keys`)
  const { stateDir, promptMaxChars, admissionContextMaxPages, admissionContextTimeoutMs,
    upstreamRepoRoot, upstreamBatchSize, upstreamGitTimeoutMs, upstreamScanMinutes } = config
  return { stateDir, promptMaxChars, admissionContextMaxPages, admissionContextTimeoutMs,
    upstreamRepoRoot, upstreamBatchSize, upstreamGitTimeoutMs, upstreamScanMinutes }
}

/** 部署只使用当前 DSH 实例的本地配置与凭据。 */
export type Deployment = Machine
