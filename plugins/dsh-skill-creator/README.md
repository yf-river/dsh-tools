# @yf-river/dsh-skill-creator

DSH Host-side tools for creating skills from a workflow description, validating skill directories, and packaging them as `.skill` archives.

## Tools

| Tool | Purpose |
|---|---|
| `skill_new` | Dry-run by default to get name, trigger description, clarifying questions and an outline; `confirm=true` writes `<outputDir>/<name>/SKILL.md` plus optional `scripts/`, `references/`, `assets/` skeletons. Refuses to overwrite existing directories without `overwrite=true`. |
| `skill_validate` | Checks SKILL.md presence, frontmatter (parsed with the `yaml` package), kebab-case name matching the directory, description length; warns on `[TODO: ...]` placeholders and missing referenced resources. |
| `skill_package` | Validates, then writes `<name>.skill` (ZIP, stored entries). Refuses invalid skills and symlinks; excludes `node_modules`, `__pycache__`, `*.pyc`, `.DS_Store`, `.skill`. |

## Config

```yaml
- insert:
    - id: skill-creator
      name: '@yf-river/dsh-skill-creator'
      config:
        outputDir: /root/.dsh/skills   # optional; default $DSH_HOME/skills
```

## Install

```sh
dsh plugin --profile web add /data/ida/ai/dsh-tools/plugins/dsh-skill-creator
```

The plugin does no directory scanning at startup. Newly written skills under `$DSH_HOME/skills` are discovered by DSH's built-in `skill-filesystem` provider.
