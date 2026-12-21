/**
 * Declarative overlay table for DSH system-prompt sections.
 *
 * Each entry targets one section by its stable registered `name`. Actions:
 *   - `null`                     remove the section entirely
 *   - `{ file: 'x.md' }`         replace text with prompts/x.md
 *   - `{ append: 'x.md' }`       keep original text, append prompts/x.md
 *   - `{ prepend: 'x.md' }`      keep original text, prepend prompts/x.md
 *   - `{ text: '...' }`          inline replacement (short strings only)
 *
 * `expectSha256` is optional. When present, the loader compares it against the
 * ORIGINAL section text it saw at the last known-good run. A mismatch is a
 * drift warning: the upstream text changed and the override likely needs a
 * review. Use `tools/record-hashes.mjs` to regenerate the table.
 *
 * @module dsh-prompt-overlay/overrides
 */

/** @typedef {{ file: string } | { append: string } | { prepend: string } | { text: string } | null} OverlayAction */

/**
 * Target sections and what to do with each.
 * Keys must match the `name` passed to `ctx.systemPrompt.section({ name })`.
 */
export const OVERRIDES = /** @type {Record<string, OverlayAction>} */ ({
  // ── `harness:identity` stays untouched (user decision B, 2026-12-03):
  //    "You are an AI agent powered by DeepSeek Harness." is kept at order
  //    -1000, so the persona prefix below must not repeat "powered by …".

  // ── Behaviour contract (order 0, before every tool rule).
  'deployment:persona-prefix': { file: 'persona-prefix.md', expectSha256: 'e0eb4484e48650627aa9a07bae720c151efc5c331e6e237ad9861e255ba00743' },

  // ── `plan:policy` is deliberately NOT overridden. DSH resolves that section
  //    per step: the profile's `dsh-plan-mode.section` when plan mode is
  //    active, an empty string otherwise. Replacing it with fixed text made
  //    every session read plan-mode rules unconditionally, so a task that only
  //    asked a few clarifying questions stopped at a plan instead of finishing.

  // ── Team contract (order 600): DSH's shared-task-board rules stay; Codex's
  //    multi-agent guidance is appended. `close_agent` is dropped (DSH has no
  //    such tool); everything else is Codex verbatim.
  'team:policy': { append: 'team-policy-extra.md', expectSha256: '3568126e35077421f5e0d0751da70afa01d0b9dcb43c775840ff72c52b576680' },

  // ── Tool layer: DSH's per-tool rules stay verbatim. Codex's shell guidance is
  //    appended to `tool:bash` (grep/glob tools over shell rg, no python for file
  //    dumps, parallelize reads); `multi_tool_use.parallel` is dropped because DSH
  //    fans out tool calls natively.
  'tool:bash': { append: 'tool-bash-extra.md', expectSha256: '647bd85ba2e8c2a558ff8902caf03cf83f594bc35ac40ed905a10f61c73ec071' },

  // ── Tool-layer additions adapted from Claude Code's tool descriptions
  //    (the parts DSH's stock tool rules do not state). Appended, never
  //    replaced, so host improvements survive.
  'tool:read': { append: 'tool-read-extra.md', expectSha256: 'ee251f881398ada4f2c24d79aeb3b43e397b1664af33ef0b898cad09fa3e2dbf' },
  'tool:edit': { append: 'tool-edit-extra.md', expectSha256: '3f476ce7300f471e5fbd89d7bc5cdaf8539a78b205c99f4027eede5aad816cb5' },
  'tool:write': { append: 'tool-write-extra.md', expectSha256: '71257a6974fec3e32e81f386c8294d2d10a124e338f253dc212a43e86ee062a6' },

  // ── Goal contract (order 2400): Codex's completion/blocked/fidelity audits.
  //    Codex's token-budget machinery is dropped — DSH goals are round-capped.
  //    This section MUST exist: `dsh-tool-goal` ships with every profile that
  //    enables goals, so it is never listed as optional.
  'tool:goal': { file: 'tool-goal.md', expectSha256: 'ebf10b6ae98497f35a3af0f333cf99eb372e52e76c9046c18f0ffc4765e7cdfb' },

  // ── Output contract (order 10200, after every other rule).
  'deployment:persona-suffix': { file: 'persona-suffix.md', expectSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
})

/**
 * Sections the overlay must find at assembly time. Anything listed in
 * OVERRIDES is checked automatically; add names here when a section is
 * expected to exist but is not being modified (guards against a DSH upgrade
 * silently dropping a rule you depend on).
 */
export const REQUIRED_SECTIONS = [
  'deployment:persona-prefix',
  'deployment:persona-suffix',
  'team:policy',
  'tool:bash',
  'tool:read',
  'tool:write',
  'tool:edit',
  'tool:glob',
  'tool:grep',
  'tool:jobs',
  'tool:web_search',
  'tool:web_fetch',
  'ui:deliverable-file-references',
]

/**
 * Sections that are optional: created only when their host plugin is active.
 * Listed for documentation; the loader does not fail when these are absent.
 */
export const OPTIONAL_SECTIONS = [
  'mcp-resource-servers',
  'tool:pty',
  'tool:pty-panel',
  'tool:pwsh',
  'tool:ralph',
  'tool:schedule',
  'tool:session-query',
  'tool:apply_patch',
  'context:file-reference',
]
