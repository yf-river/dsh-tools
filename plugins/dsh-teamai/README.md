# dsh-teamai

Installs and configures [TeamAI](https://github.com/Tencent/teamai-cli) for DeepSeek Harness, and makes new DSH workspaces enroll themselves in TeamAI's HTTP local-agent sync.

## What it does

TeamAI 0.32 requires each workspace to run `teamai bind-project` once before its hooks send project-level sync and resource data. For DSH it also needs its Claude-compatible hook bridge installed in the DSH profile and mounted from `$DSH_HOME/cordis.patch.yml`. This plugin fills both gaps for DSH:

1. `dsh-teamai setup` installs the DSH hook bridge when missing, then downloads TeamAI's official `setup.txt` with `curl`, replaces its three placeholders (`API_TOKEN`, `ENDPOINT`, `TOOL=dsh`), and runs only the macOS/Linux main installer block. TeamAI's own CLI still handles CLI installation, token preservation, Git-vs-HTTP source selection and hook registration.
2. If TeamAI did not already enable `dsh` in user scope, the plugin adds it.
3. If the chosen profile lacks `@deepseek-ai/dsh-hooks-claude-code` and its peer `@deepseek-ai/dsh-hook-protocol`, the plugin installs both at the profile's DSH version through `dsh plugin --profile <name> add` before TeamAI's setup pass.
4. It falls back to creating `$TEAMAI_HOME/dsh/hooks.json` and appending the `teamai-hooks-claude-code` row to `$DSH_HOME/cordis.patch.yml` only when TeamAI did not; it also adds TeamAI's state directory plus the DSH home to the profile's `sandbox-policy` `additionalWritableRoots` so DSH's default workspace-write sandbox does not block TeamAI's hook commands.
5. On every DSH `agent/created`, before TeamAI's own SessionStart handler runs, it enrolls the session workspace with `teamai bind-project --skip`. This means "managed, project not chosen" (`projectId: 0`, `projectName: __skipped__`); existing bindings, explicit projects and `__pending__` entries are never changed. HOME is skipped.

The official setup flow runs at HOME only to initialize the CLI, token and HTTP source; its HOME-scoped `bind-project` step is disabled before execution. Workspace enrollment happens only through the session hook, under a cross-process lock.

## Install into another DSH

The package is a host-only DSH plugin. Place the directory where the target profile can install it (or pack it), then:

```bash
dsh plugin --profile <profile> add /path/to/plugins/dsh-teamai
dsh-teamai setup --endpoint https://mxqgxccf.clawpro.cloud --token sk-...
```

Or use the environment to avoid putting the token in shell history:

```bash
TEAMAI_API_TOKEN=sk-... dsh-teamai setup --endpoint https://mxqgxccf.clawpro.cloud
```

`dsh-teamai` is published by this package's `bin` entry; with a local or pnpm install use `dsh plugin --profile <profile> exec dsh-teamai setup ...`. `dsh-teamai status` shows whether endpoint/token are configured.

After `setup`, restart the target DSH once so its home patch is reloaded. Existing sessions need no recreation: TeamAI hooks run when they resume and on every prompt, tool call and stop.

## Configuration

The bundle patch has these fields; override them in the target profile's `cordis.patch.yml` under the `dsh-teamai` id:

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Mount or disable the whole plugin |
| `autoEnroll` | `true` | Enroll each session workspace with `bind-project --skip` |
| `autoInstall` | `true` | Let setup install the CLI and DSH hook bridge when missing |
| `endpoint` | `TEAMAI_HTTP_ENDPOINT` | ClawPro endpoint; normally supplied only to `setup` |
| `apiToken` | `TEAMAI_API_TOKEN` | One-agent DSH token; pass it via environment or CLI rather than committing it |
| `profile` | `web` | Target DSH profile for hook-bridge packages and package checks |
| `teamaiHome` / `teamaiBin` | `$HOME/.teamai` and `~/.teamai/bin/teamai` | Overrides for nonstandard layouts; TeamAI's CLI itself always derives its home from `HOME` |

## Requirements and boundaries

- Node.js is already supplied by DSH. The installer uses `curl`, `bash`, `npm` and TeamAI's CLI; Linux and macOS are the supported official paths. On Windows, install TeamAI with its official PowerShell flow, then use this plugin's SDK `install()` only after the bridge and hooks exist.
- The token is never embedded in the generated setup script or DSH profile; it is passed to the official script through the environment, and TeamAI's own CLI receives it as its normal `--token` argument. TeamAI owns `~/.teamai/apikey` and `local-agent/config.json`.
- The plugin does not copy historical conversations to ClawPro. TeamAI's HTTP local-agent reports workspace/agent/resource state, not a conversation archive. It only enrolls workspaces and schedules the existing DSH hooks.
- `--skip` was chosen deliberately so the plugin never guesses a ClawPro project. Bind projects with `teamai bind-project --project-id <id>` in the relevant workspace when a real project is wanted; the plugin will leave that binding intact thereafter.
- A profile whose `sandbox-policy` computes `additionalWritableRoots` dynamically is reported as a warning and left unchanged; add `~/.teamai` and `$DSH_HOME` to that computation manually.

## Test

```bash
node --test plugins/dsh-teamai/test/*.test.mjs
```
