# File Discovery & Search (`glob` and `grep`)

- ALWAYS use `glob` for finding files by name patterns (NOT `find`, `ls`, or `Get-ChildItem -Recurse`):
  - Supports glob patterns like `**/*.js` or `src/**/*.ts` (a pattern with no `/` matches the basename at any depth; include a separator to anchor depth).
  - Searches hidden and ignored files as well, and accepts an optional `path` directory (defaults to the session workspace).
  - Returns matching file paths sorted by modification time.
- ALWAYS use `grep` for content search tasks (NOT `grep`, `rg`, or `Select-String` as a shell command). The `grep` tool is optimized for permissions, output limits, and workspace path resolution:
  - `pattern` supports full ripgrep regular expression syntax (e.g., `"log.*Error"`, `"function\\s+\\w+"`).
  - Literal braces in ripgrep regex syntax need escaping (use `interface\\{\\}` to find `interface{}` in Go code).
  - Use `path` to narrow the file or directory searched (defaults to the session workspace).
  - Use `include` with a single glob filter for which files to search (e.g., `"*.ts"`, `"*.{js,jsx}"`). Negation patterns are not supported.
- Use `subagent` (or `subagent_fork`) for open-ended searches requiring multiple rounds.
