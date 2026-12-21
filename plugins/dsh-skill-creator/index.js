import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { validateSkillDir, formatValidation } from './lib/validate.js'
import { packSkillDir } from './lib/package.js'
import { buildClarifyingQuestions, buildSkillDraft, extractIntent, writeSkillDraft } from './lib/scaffold.js'
import { isValidSkillName } from './lib/names.js'

export const name = 'skill-creator'
export const inject = ['tools']

function defaultSkillsRoot() {
  const dshHome = process.env.DSH_HOME && process.env.DSH_HOME.length > 0 ? process.env.DSH_HOME : join(homedir(), '.dsh')
  return join(dshHome, 'skills')
}

function resolveRoot(config, explicit) {
  const chosen = explicit && String(explicit).trim() ? String(explicit).trim() : (config.outputDir && String(config.outputDir).trim() ? String(config.outputDir).trim() : defaultSkillsRoot())
  const absolute = isAbsolute(chosen) ? chosen : resolve(chosen)
  if (chosen.includes('..')) throw new Error('outputDir must not contain ..: ' + chosen)
  return absolute
}

const textOutput = (schemaProperties, required = ['text']) => ({
  schema: {
    type: 'object',
    additionalProperties: true,
    properties: { text: { type: 'string' }, ...schemaProperties },
    required,
  },
  render: (_args, value) => [{ type: 'text', text: String(value && value.text || '') }],
})

export function apply(ctx, rawConfig = {}) {
  const config = rawConfig && typeof rawConfig === 'object' ? rawConfig : {}
  ctx.tools.register({
    name: 'skill_new',
    description: 'Create a DSH skill (SKILL.md) from a workflow description. Dry-run by default: returns suggested name, trigger description, clarifying questions and an outline without writing. Pass confirm=true to write under the skills root (default $DSH_HOME/skills, or outputDir). Refuses to overwrite an existing skill unless overwrite=true. After writing, complete the [TODO] sections and validate with skill_validate.',
    parameters: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'The workflow to freeze into a skill: steps, tools, input/output formats, boundaries, examples.' },
        name: { type: 'string', description: 'Optional skill name (kebab-case). Default: derived from the goal.' },
        description: { type: 'string', description: 'Optional trigger description. Default: generated "Use when ..." line.' },
        outputDir: { type: 'string', description: 'Directory that will contain <name>/SKILL.md. Default: plugin outputDir, then $DSH_HOME/skills.' },
        resources: { type: 'array', items: { type: 'string' }, description: 'Optional resource directories to create: scripts, references, assets.' },
        examples: { type: 'boolean', description: 'With confirm=true, also add placeholder example files inside the selected resources.' },
        overwrite: { type: 'boolean', description: 'Allow writing into an existing skill directory (replaces SKILL.md).' },
        confirm: { type: 'boolean', description: 'false (default) = dry-run, writes nothing; true = write the skill.' },
      },
      required: ['goal'],
    },
    output: textOutput({
      status: { type: 'string' },
      skillName: { type: 'string' },
      description: { type: 'string' },
      dir: { type: 'string' },
      path: { type: 'string' },
      created: { type: 'array', items: { type: 'string' } },
      questions: { type: 'array', items: { type: 'string' } },
      outline: { type: 'string' },
    }),
    async execute(args) {
      const goal = typeof args?.goal === 'string' ? args.goal.trim() : ''
      if (!goal) throw new Error('goal is required')
      const extraction = extractIntent(goal)
      const questions = buildClarifyingQuestions(goal, extraction)
      const draft = buildSkillDraft(goal, { name: args.name, description: args.description })
      if (args.name !== undefined && !isValidSkillName(args.name)) throw new Error('invalid skill name: ' + JSON.stringify(args.name) + ' (kebab-case, lowercase letters, digits, hyphens)')
      if (!args.confirm) {
        return {
          status: 'dry-run',
          skillName: draft.name,
          description: draft.description,
          questions,
          outline: draft.markdown,
          text: 'Dry run (nothing written). Proposed name: ' + draft.name + '\nDescription: ' + draft.description + '\n\nClarify before writing:\n' + questions.map((q) => '- ' + q).join('\n') + '\n\nDraft outline:\n' + draft.markdown + '\nRe-run with confirm=true (and any name/description refinements) to write.',
        }
      }
      const root = resolveRoot(config, args.outputDir)
      const written = await writeSkillDraft(root, draft, { resources: args.resources, examples: args.examples === true, overwrite: args.overwrite === true })
      return {
        status: 'created',
        skillName: draft.name,
        description: draft.description,
        dir: written.dir,
        path: written.path,
        created: written.created,
        questions,
        text: 'Created ' + written.path + '\nFiles: ' + written.created.join(', ') + '\nNext: fill every [TODO] section, then run skill_validate on ' + written.dir + '.',
      }
    },
  })

  ctx.tools.register({
    name: 'skill_validate',
    description: 'Validate a skill directory: SKILL.md exists and is readable, frontmatter is a valid YAML mapping, name is kebab-case and matches the directory, description is present and within 1024 characters. Reports errors and warnings (unfinished [TODO] placeholders, referenced resource files that do not exist).',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Path to the skill directory.' } },
      required: ['path'],
    },
    output: textOutput({ ok: { type: 'boolean' }, checks: { type: 'array', items: { type: 'object', additionalProperties: true } }, errors: { type: 'array', items: { type: 'string' } }, warnings: { type: 'array', items: { type: 'string' } } }, ['text', 'ok']),
    async execute(args) {
      const dir = typeof args?.path === 'string' ? args.path.trim() : ''
      if (!dir) throw new Error('path is required')
      const result = await validateSkillDir(dir)
      return { ...result, text: formatValidation(result) }
    },
  })

  ctx.tools.register({
    name: 'skill_package',
    description: 'Validate a skill directory and package it as <name>.skill (ZIP archive) for distribution. Refuses to package an invalid skill and returns the validation checks. Excludes node_modules, __pycache__, *.pyc, .DS_Store and existing .skill files; refuses symbolic links.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to the skill directory.' },
        outputDir: { type: 'string', description: 'Where to write <name>.skill. Default: the directory containing the skill.' },
      },
      required: ['path'],
    },
    output: textOutput({ ok: { type: 'boolean' }, skillName: { type: 'string' }, outPath: { type: 'string' }, entries: { type: 'array', items: { type: 'string' } }, errors: { type: 'array', items: { type: 'string' } } }, ['text', 'ok']),
    async execute(args) {
      const dir = typeof args?.path === 'string' ? args.path.trim() : ''
      if (!dir) throw new Error('path is required')
      const result = await packSkillDir(dir, args.outputDir)
      return result
    },
  })

  ctx.logger.info('[skill-creator] loaded: 3 tools (skill_new, skill_validate, skill_package); default output root ' + resolveRoot(config))
}
