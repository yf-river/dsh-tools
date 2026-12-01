# @yf-river/dsh-lens

Context insight and cost metering in one DeepSeek Harness plugin: the full context analysis surface of [dsh-context](https://github.com/bowenliang123/dsh-context), with [dsh-cost-meter](https://github.com/Han-1413141/dsh-cost-meter) built in.

Both upstream plugins keep their own price tables and UI entry points, so installing them side by side shows two sets of amounts. This plugin assembles them into a single Loader row, and costs come from one place.

## From dsh-context

| Entry | Content |
| --- | --- |
| Context Insights page | First-level sidebar panel: KPI band, 7-day usage chart, activity heatmap, composition ring, session cards with filtering and jump |
| Context tab | Context statistics, composition, per-request trend, events, file activity and command execution |
| Fleet tab | Live cards for the current agent, its parents and all subagents |
| Context panel | The same dashboard as a right-sidebar tab |
| `/context` command | Centered context-composition popup with the context browser |
| Preferences card | Panel entry, insight time range, trend and sort defaults, system-prompt prefix/suffix |

## From dsh-cost-meter

| Entry | Content |
| --- | --- |
| Session footer bar | This session's cost, cache hit rate, and input/cache/output buckets |
| Sidebar footer | Today's cost, official balance, peak/off-peak progress and switch reminders |
| Turn cost | A cost badge under each conversation turn |
| Cost settings | Model pricing, official price-table sync, quota queries, display options, history |

## The seam

Every session card on the Context Insights page reads its cost from the cost-meter ledger instead of dsh-context's own models.dev book. That book leaves unknown models blank (showing `—`), while the ledger bills every call it observed, including subscription-plan and wrapper providers.

## Install

```sh
dsh plugin --profile <profile> add /path/to/dsh-lens
```

Installed as `link:`, the profile's `node_modules` points at this package, so a rebuild is enough after editing sources:

```sh
pnpm install
pnpm run build
```

## Switching to this plugin

A profile must carry only this plugin's row: enabling both upstream plugins registers the
same slots and the same remote namespace.

```sh
# Dry run: print the changes without writing anything
scripts/switch-profile.sh /root/.dsh/profiles/web --dry-run

# Switch: back up package.json and pnpm-lock.yaml, rewrite, then install
scripts/switch-profile.sh /root/.dsh/profiles/web
```

Restart the DSH process serving that profile afterwards. To roll back, pass the backup stamp:

```sh
scripts/rollback-profile.sh /root/.dsh/profiles/web <stamp>
```

## Layout

```
src/host/          Context host half (from dsh-context)
src/client/        Context browser half; meterCost.ts reads the ledger
src/lens-meter.ts  Mounts the cost-meter host half as a child plugin and registers its Typert manifest
src/meter-client/  Cost-meter browser half, loaded on demand as package-local chunks
vendor/dsh-cost-meter*/  Cost-meter sources and build artifacts
```

## Upstream

- Context surface: [dsh-context](https://github.com/bowenliang123/dsh-context), Apache-2.0
- Cost surface: [dsh-cost-meter](https://github.com/Han-1413141/dsh-cost-meter), MIT

Cost-meter iterates on balance and currency frequently; upgrade by syncing `vendor/dsh-cost-meter` and `src/meter-client`, not by bumping a dependency version.
