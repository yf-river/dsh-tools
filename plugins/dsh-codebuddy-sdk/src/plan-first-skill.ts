import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'

interface SkillInvocation {
  readonly modelInvocable: boolean
  readonly userInvocable: boolean
}

interface SkillCandidate {
  readonly name: string
  readonly description: string
  readonly provider: string
  readonly source: string
  readonly rank: number
  readonly invocation: SkillInvocation
  readonly resourceBase: { readonly kind: 'directory'; readonly path: string }
  readonly locator: unknown
}

interface SkillDefinition {
  readonly name: string
  readonly description: string
  readonly provider: string
  readonly source: string
  readonly invocation: SkillInvocation
  readonly resourceBase?: { readonly kind: 'directory'; readonly path: string }
  readonly content: string
}

interface SkillProvider {
  readonly name: string
  readonly list: () => Promise<readonly SkillCandidate[]>
  readonly get: (candidate: SkillCandidate, options: { readonly signal?: AbortSignal }) => Promise<SkillDefinition | undefined>
}

interface SkillsService {
  registerProvider(create: () => SkillProvider): () => void
}

const PROVIDER = 'dsh-codebuddy-sdk'
const SKILL_NAME = 'plan-first'
const SKILL_FILE = fileURLToPath(new URL('../skills/plan-first/SKILL.md', import.meta.url))
const SKILL_DIR = dirname(SKILL_FILE)
/** Same rank as other bundled skills; user and project skills outrank it. */
const SKILL_RANK = 600

function parseSkill(raw: string): { description: string; content: string } {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  const description = /^description:\s*(.+)$/m.exec(frontmatter?.[1] ?? '')?.[1]?.trim()
  if (description === undefined || description.length === 0) throw new Error(`plan-first skill has no description: ${SKILL_FILE}`)
  return { description, content: raw.slice(frontmatter?.[0].length ?? 0).trim() }
}

/**
 * Register the CodeBuddy-only plan-first skill with DSH's skills service.
 * The skill compensates for CodeBuddy's system-prompt cache invalidation on
 * every plan-mode switch; it ships with the plugin and disappears when the
 * plugin is disabled or removed. A composition without a skills service
 * simply skips this registration.
 * @param ctx - Plugin context whose injection scope owns the registration.
 */
export function registerPlanFirstSkill(ctx: Context): void {
  ctx.inject(['skills'], (skillsCtx) => {
    const skills = skillsCtx.get('skills') as SkillsService
    const invocation: SkillInvocation = { modelInvocable: true, userInvocable: true }
    const resourceBase = { kind: 'directory' as const, path: SKILL_DIR }
    skills.registerProvider(() => ({
      name: PROVIDER,
      list: async () => {
        const { description } = parseSkill(await readFile(SKILL_FILE, 'utf8'))
        return [{
          name: SKILL_NAME,
          description,
          provider: PROVIDER,
          source: 'bundled',
          rank: SKILL_RANK,
          invocation,
          resourceBase,
          locator: SKILL_FILE,
        }]
      },
      get: async (_candidate, options) => {
        const { description, content } = parseSkill(await readFile(SKILL_FILE, { encoding: 'utf8', signal: options.signal }))
        return { name: SKILL_NAME, description, provider: PROVIDER, source: 'bundled', invocation, resourceBase, content }
      },
    }))
  })
}
