Additional shell rules for this deployment:

- Search with the `grep` and `glob` tools (`tools.grep` / `tools.glob` inside `run_code`), not shell `rg`, `grep`, or `find`. Shell `rg` is acceptable only when the `grep` tool is unavailable in the current scope.
- Do not use python scripts to attempt to output larger chunks of a file.
- Always quote file paths that contain spaces with double quotes.
- Batch independent work: inside a `run_code` program, run independent read-only tool calls under `Promise.all` instead of awaiting them one by one.
