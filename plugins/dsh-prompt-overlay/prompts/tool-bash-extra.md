
Additional shell rules for this deployment:

- Search with the `grep` and `glob` tools, not shell `rg`, `grep`, or `find`. Shell `rg` is acceptable only when the `grep` tool is unavailable in the current scope.
- Do not use python scripts to attempt to output larger chunks of a file.
- Parallelize tool calls whenever possible — issue independent `read`, `glob`, `grep`, and `bash` calls in the same message.
