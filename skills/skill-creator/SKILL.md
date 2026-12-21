---
name: skill-creator
description: Create, improve, validate, and package DSH skills (SKILL.md). Use when the user wants to turn a workflow, document, or conversation into a reusable skill, edit an existing skill, write a good trigger description, or validate and package a skill directory.
---

# Skill Creator

Use the `skill-creator` plugin tools to draft, validate, and package skills. You own the content quality: the tools provide structure and checks, you write the instructions.

## Workflow

1. **Capture intent.** From the conversation or the user's request, extract: what the skill enables the agent to do, when it should trigger (user phrases and contexts), the expected output format, whether the workflow uses tools or scripts, and any hard boundaries. Ask only for what is genuinely missing; confirm before writing.
2. **Draft with `skill_new`.** Call it with `goal` and `confirm=false` first to review the proposed name, description, questions, and outline. Refine `name`/`description` if needed, pick `resources` (`scripts`, `references`, `assets`) only where the skill needs them. Call again with `confirm=true` to write `<name>/SKILL.md` under `$DSH_HOME/skills` (or pass `outputDir`).
3. **Write the real instructions.** Replace every `[TODO]` section in `SKILL.md` with concise, imperative guidance. Keep it focused on what the model would not already know. Move long reference material into `references/`, deterministic helpers into `scripts/`, and templates or binary inputs into `assets/`, referencing each file by relative path only when it is needed.
4. **Design the trigger description.** The `description` is the only routing signal: say what the skill does and when to use it, in the user's own words, not a content summary. Keep it under 1024 characters.
5. **Test before shipping.** Write 2–3 realistic prompts (positive cases, plus a near-miss negative case) and run them with a subagent that has access to the skill, ideally compared against a run without it. Read the outputs, fix ambiguities or wrong assumptions in the instructions, and repeat.
6. **Validate and package.** Run `skill_validate` on the skill directory and fix every error; clear TODO warnings. Then run `skill_package` to produce `<name>.skill`.

## Writing guidelines

- Prefer concrete steps and examples over abstract rules; explain why when a constraint is non-obvious.
- Keep `SKILL.md` short enough to load in every triggering conversation; push detail to `references/` and tell the agent when to open each file.
- Use one place per fact. Do not repeat the description in the body.
- Never include secrets, credentials, or machine-specific absolute paths unless the user explicitly requires them.
- Name skills in kebab-case; the directory name must equal the frontmatter `name`.

## Tool responsibilities

- `skill_new` scaffolds `SKILL.md` and optional resource directories; it never overwrites an existing skill unless `overwrite=true`.
- `skill_validate` parses frontmatter with the `yaml` package and reports PASS/FAIL checks plus warnings.
- `skill_package` refuses invalid skills and writes a ZIP `.skill` archive.

## Boundaries

- Do not write a skill until the user has confirmed the intent and content.
- Do not skip validation before packaging.
- This skill is about DSH skills (`SKILL.md` with YAML frontmatter); for MCP servers use the `mcp-builder` skill instead.
