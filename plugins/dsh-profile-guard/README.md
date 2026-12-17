# Profile preset guard

Checks every agent preset saved in the DSH profile against the shipped
`dsh-web-app` preset templates, shows the result under Settings, and emails the
operator when a preset drifts after a DSH upgrade.

## Why

A preset in the Web editor is saved into the profile's `cordis.patch.yml` as a
complete plugin list. That saved list overrides the shipped template by id, so
an upgrade that renames a package or adds a row leaves the saved preset stale
with no boot error. On 2026-12-10 the `ptc` preset lost `tool-registry-ptc`:
the session header still said `agentPreset: "ptc"`, but the runtime had
silently fallen back to 203 native tools and `run_code` never appeared.

## What it checks

For every `preset-*` row in the profile patch that also has a shipped template:

- a template plugin row missing from the saved preset;
- a plugin id whose package name changed (`@deepseek-ai/dsh-tool-executor-ptc`
  → `@deepseek-ai/dsh-tool-registry-ptc`);
- a template config key missing from the saved row (for example
  `tool-fs-search.timeoutMs` or `skill-filesystem.customSkillDirs`).

Rows that only the profile has are reported as extras, not as failures. The
check runs on startup and every `intervalMs` (default one hour), and can be
triggered from the settings page.

## Alerts

When drift is found the guard emails the operator:

| Channel | How | Target |
|---|---|---|
| `wecom-mail` | `wecom-cli mail send --to ... --subject ... --content ... --content-type markdown` | `to`: list of email addresses |
| `command` | `/bin/sh -c <command>` with the subject in `DSH_ALERT_SUBJECT` and body in `DSH_ALERT_MESSAGE` | `command`: any script or webhook sender |

The same problem set is mailed once and then at most once per `repeatMs`
(default 24 hours). A new problem set mails immediately, and a recovery mails
once when the problems are fixed. The alert includes the profile directory,
the preset name, the missing rows and the remediation steps.

## Settings page

Settings → Profile preset guard shows the last check time, the checked preset
count, the problem count, each problem's missing rows or renamed packages, the
mail channel state, and two buttons: "Check now" and "Send test email".

## Routes

| Method | Path | Returns |
|---|---|---|
| GET | `/plugin/profile-guard` | `{ ok, config, report, lastRunAt, lastNotify }` |
| POST | `/plugin/profile-guard/check` | `{ ok, report, notify }` after one immediate check |
| POST | `/plugin/profile-guard/notify-test` | `{ ok, result }` from one test email; `409` when alerts are disabled |

All routes use `auth: 'required'` and accept only the owner principal.

## Configuration

```yaml
- id: profile-guard
  name: '@yf-river/dsh-profile-guard'
  config:
    enabled: true
    intervalMs: 3600000
    notify:
      enabled: true
      channel: wecom-mail
      to: [you@example.com]
      repeatMs: 86400000
      timeoutMs: 30000
```

- `profileDir` overrides the profile directory (defaults to the running
  `profileContext.dir`).
- `templateDir` overrides the shipped template directory (defaults to the
  `dsh-web-app/presets` beside the running `profileContext.installAnchor`).
- `enabled: false` mounts the settings page without periodic checks.

## Files

| Path | Role |
|---|---|
| `index.js` | Host half: scheduler, routes, durable journal and state, service |
| `lib/checker.js` | Profile/template comparison and email formatting |
| `lib/notifier.js` | Delivery channels, dedupe state, recovery mail |
| `client.js` | Settings page |
| `test/` | Unit tests for the checker and notifier |
