# opencode-add-dir-pro

**On-demand `/add-dir` for OpenCode** — access external directories without flooding your context window.

> Like Claude Code's `/add-dir`, but smarter. Instead of dumping 500 files into context upfront, this gives the agent tools to browse and read files **on demand**.

## Why This Over the Original?

| Feature | `opencode-add-dir` (original) | `opencode-add-dir-pro` (this) |
|---------|-------------------------------|-------------------------------|
| **Context usage** | 🔴 Reads ALL files upfront into context | 🟢 Lazy — only reads what's needed |
| **Large projects** | 🔴 500 file limit, struggles with big repos | 🟢 No practical limit, reads on-demand |
| **File search** | 🔴 No search — must know exact paths | 🟢 Built-in `ext_find` and `ext_grep` |
| **Write access** | 🟡 Claims write but context-only | 🟢 Real file write via `ext_write` |
| **Directory browsing** | 🔴 Flat file dump | 🟢 Interactive tree with `ext_tree` |
| **Multiple directories** | 🟡 Works but each one dumps more files | 🟢 Lightweight — add as many as needed |
| **Compaction survival** | 🔴 Lost on session compaction | 🟢 Preserved via compaction hook |
| **Permission handling** | 🟢 Auto-approve | 🟢 Auto-approve via permission hook |
| **Partial file reads** | 🔴 Full file or nothing | 🟢 Line-range reads with `startLine`/`endLine` |

## Quick Start

### Install

```bash
cd ~/.config/opencode
npm install opencode-add-dir-pro
```

### Configure

Add to your `opencode.json` or `opencode.jsonc`:

```json
{
  "plugin": ["opencode-add-dir-pro"]
}
```

### Use

```
/add-dir ~/projects/backend-api
```

Then the agent can:
```
ext_tree ~/projects/backend-api/src         → browse structure
ext_read ~/projects/backend-api/src/app.ts  → read a specific file
ext_grep "authenticate" --dir ~/projects/backend-api  → search for text
ext_find "\\.test\\.ts$"                     → find test files
ext_write ~/projects/backend-api/src/new.ts  → create/edit files
```

## Tools Reference

### `add_dir` — Register a directory
Adds a directory and shows its tree structure. Lightweight — doesn't read file contents.

```
/add-dir /path/to/project
```

### `ext_tree` — Browse directory structure
View the file tree of any added directory or subdirectory.

```
ext_tree /path/to/project/src --depth 4
```

### `ext_read` — Read file contents
Read a specific file with line numbers. Supports partial reads.

```
ext_read /path/to/file.ts
ext_read /path/to/file.ts --startLine 50 --endLine 100
```

### `ext_write` — Write/create files
Write content to a file in an added directory. Creates parent dirs if needed.

### `ext_find` — Find files by name
Search for files matching a regex pattern across all added directories.

```
ext_find "\.tsx?$"                    → all TypeScript files
ext_find "index"                      → all index files
ext_find "config" --dir /path/to/dir  → search specific directory
```

### `ext_grep` — Search file contents
Search for text/patterns within files across added directories.

```
ext_grep "TODO"                       → find all TODOs
ext_grep "import.*React"              → find React imports
ext_grep "fetchUser" --dir /path/api  → search specific directory
```

### `ext_dirs` — List added directories
Show all directories currently registered in the session.

### `ext_remove` — Remove a directory
Unregister a directory (doesn't delete any files).

## How It Works

1. **`/add-dir <path>`** registers the directory path and shows a tree overview
2. **No files are read into context** — the agent uses tools to access what it needs
3. **Permission auto-approval** — operations on added directories skip permission prompts
4. **Compaction-safe** — added directories are preserved when the session compacts
5. **Session-scoped** — each session tracks its own added directories independently

## Filtered Content

### Skipped directories
`node_modules`, `.git`, `dist`, `build`, `.next`, `.nuxt`, `__pycache__`, `.venv`, `venv`, `coverage`, `.turbo`, `tmp`, `temp`, `.cache`, `vendor`, `target`, `.terraform`, `.serverless`, and all dot-directories.

### Binary files (not readable)
Images, PDFs, Office docs, archives, media files, executables, fonts, compiled files, lock files.

### File size limit
200KB per file for reads. Use `startLine`/`endLine` for partial reads of larger files, or `ext_grep` to search within them.

## Development

```bash
git clone https://github.com/virtuallifehub-del/opencode-add-dir-pro.git
cd opencode-add-dir-pro

bun install
bun run build

# Test locally
npm link
cd ~/.config/opencode
npm link opencode-add-dir-pro
```

## Architecture

```
src/index.ts     → Plugin with 8 custom tools + hooks
command/add-dir.md → Slash command definition
scripts/install.js → Post-install command file copy
```

The plugin uses:
- **Custom tools** (`tool()` from `@opencode-ai/plugin`) for all file operations
- **`permission.ask` hook** for auto-approving access to added directories
- **`tool.execute.before` hook** for marking built-in tool operations as approved
- **`experimental.session.compacting` hook** for preserving state across compaction
- **Session-scoped state** via `Map<sessionId, Set<dirPath>>`

## License

MIT
