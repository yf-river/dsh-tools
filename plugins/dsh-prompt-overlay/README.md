# @yf-river/dsh-prompt-overlay

Declarative overlay for DeepSeek Harness system-prompt sections.

Replaces, appends to, or removes any registered `system-prompt` section at
assembly time, with two upgrade guards: a **presence self-check** that fails
loudly when a section disappears, and a **content-drift warning** that fires when
an upstream section's wording changed since the overlay was authored.

Full operations manual (Chinese, for incident response):
`/data/ida/docs/tapd/20261203-Codex提示词研究/DSH提示词覆盖层-操作手册.md`

## Why

DSH composes its system prompt from ~20 plugins, each registering one section
ordered by `order`. Official sections cannot be re-registered (a duplicate name
throws), and `personaPrefix` / `personaSuffix` only reach two of them. This
plugin decorates the final assembly instead, so any section is reachable.

## Install

Add the package to the profile and list it in `dsh.profile.bundles`:

```json
{
  "dependencies": {
    "@yf-river/dsh-prompt-overlay": "link:/data/ida/ai/dsh-tools/plugins/dsh-prompt-overlay"
  },
  "dsh": {
    "profile": {
      "bundles": ["...", "@yf-river/dsh-prompt-overlay"]
    }
  }
}
```

The package ships its own `cordis.patch.yml`, so no separate patch entry is
needed. Restart the service; the patch is read only at boot.

## Configure

```yaml
- id: prompt-overlay
  config:
    enabled: true        # false = stock DSH, no uninstall needed
    failOnMissing: true  # throw when a required section is absent
    warnOnDrift: true    # warn when a section's original text changed
    promptDir: ''        # defaults to the package's prompts/
```

## Override table

Edit `src/overrides.js`:

```js
export const OVERRIDES = {
  'harness:identity': null,                              // remove
  'deployment:persona-prefix': { file: 'persona-prefix.md' },  // replace
  'tool:bash': { append: 'bash-extra.md' },              // keep text, append
  'tool:read': { prepend: 'read-extra.md' },             // keep text, prepend
  'plan:policy': { text: 'inline replacement' },         // inline
}
```

`REQUIRED_SECTIONS` lists sections the overlay depends on but does not modify;
a missing one fails the same way. `OPTIONAL_SECTIONS` documents sections that
legitimately come and go with their host plugin.

Sessions on the `buddy` or `consult` agent preset keep stock DSH sections: the
overlay skips both the presence self-check and the rewrite for them, because
their preset omits coding-only plugins. Other presets are checked on their own
first assembly and keep the overlay.

## Upgrade procedure

```bash
cd /data/ida/ai/dsh-tools/plugins/dsh-prompt-overlay
node tools/record-hashes.mjs --check   # report drift
node tools/record-hashes.mjs --write   # record new hashes after review
```

## Recovery

Set `enabled: false` and restart. If DSH is still broken, the fault is not this
plugin — see the operations manual's troubleshooting chapter.
