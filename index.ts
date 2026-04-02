import { type Plugin, tool } from "@opencode-ai/plugin"
import { readdir, readFile, writeFile, stat, mkdir } from "node:fs/promises"
import { join, resolve, relative, extname, basename, dirname } from "node:path"

// ─── State ──────────────────────────────────────────────────────────────────
// Track added directories per session (survives across tool calls)
const sessionDirs = new Map<string, Set<string>>()

function getDirs(sessionId: string): Set<string> {
  if (!sessionDirs.has(sessionId)) {
    sessionDirs.set(sessionId, new Set())
  }
  return sessionDirs.get(sessionId)!
}

function isInAddedDir(filePath: string, sessionId: string): boolean {
  const resolved = resolve(filePath)
  for (const dir of getDirs(sessionId)) {
    if (resolved.startsWith(dir)) return true
  }
  return false
}

// ─── Filters ────────────────────────────────────────────────────────────────
const SKIP_DIRS = new Set([
  "node_modules", ".git", "dist", "build", ".next", ".nuxt", ".output",
  "__pycache__", ".venv", "venv", "env", ".env", "coverage", ".turbo",
  "tmp", "temp", ".cache", ".svn", ".hg", "vendor", "target",
  ".terraform", ".serverless", ".vercel", ".netlify", "bower_components",
])

const BINARY_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".ico", ".svg", ".webp", ".avif",
  ".mp3", ".mp4", ".avi", ".mov", ".wav", ".flac", ".ogg", ".mkv",
  ".zip", ".tar", ".gz", ".bz2", ".7z", ".rar", ".xz",
  ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
  ".exe", ".dll", ".so", ".dylib", ".o", ".a", ".class", ".pyc",
  ".woff", ".woff2", ".ttf", ".eot", ".otf",
  ".sqlite", ".db", ".lock",
])

const MAX_FILE_SIZE = 200 * 1024 // 200KB per file (generous but safe)

function shouldSkipDir(name: string): boolean {
  return SKIP_DIRS.has(name) || name.startsWith(".")
}

function isBinaryFile(filePath: string): boolean {
  return BINARY_EXTS.has(extname(filePath).toLowerCase())
}

// ─── Helpers ────────────────────────────────────────────────────────────────

interface TreeEntry {
  name: string
  type: "file" | "dir"
  size?: number
  children?: TreeEntry[]
}

async function buildTree(dirPath: string, depth: number = 3, currentDepth: number = 0): Promise<TreeEntry[]> {
  if (currentDepth >= depth) return []

  const entries: TreeEntry[] = []
  try {
    const items = await readdir(dirPath, { withFileTypes: true })
    // Sort: dirs first, then files, alphabetically
    items.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1
      if (!a.isDirectory() && b.isDirectory()) return 1
      return a.name.localeCompare(b.name)
    })

    for (const item of items) {
      if (item.isDirectory()) {
        if (shouldSkipDir(item.name)) continue
        const children = await buildTree(join(dirPath, item.name), depth, currentDepth + 1)
        entries.push({ name: item.name, type: "dir", children })
      } else {
        const filePath = join(dirPath, item.name)
        try {
          const s = await stat(filePath)
          entries.push({ name: item.name, type: "file", size: s.size })
        } catch {
          entries.push({ name: item.name, type: "file" })
        }
      }
    }
  } catch (err: any) {
    // Permission denied or other read error
  }
  return entries
}

function formatTree(entries: TreeEntry[], prefix: string = ""): string {
  const lines: string[] = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const isLast = i === entries.length - 1
    const connector = isLast ? "└── " : "├── "
    const sizeStr = entry.size ? ` (${formatSize(entry.size)})` : ""

    if (entry.type === "dir") {
      lines.push(`${prefix}${connector}📁 ${entry.name}/`)
      if (entry.children && entry.children.length > 0) {
        const childPrefix = prefix + (isLast ? "    " : "│   ")
        lines.push(formatTree(entry.children, childPrefix))
      }
    } else {
      lines.push(`${prefix}${connector}${entry.name}${sizeStr}`)
    }
  }
  return lines.join("\n")
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

async function findFiles(
  dirPath: string,
  pattern: string,
  maxResults: number = 50,
): Promise<string[]> {
  const results: string[] = []
  const regex = new RegExp(pattern, "i")

  async function walk(dir: string) {
    if (results.length >= maxResults) return
    try {
      const items = await readdir(dir, { withFileTypes: true })
      for (const item of items) {
        if (results.length >= maxResults) return
        const fullPath = join(dir, item.name)
        if (item.isDirectory()) {
          if (!shouldSkipDir(item.name)) await walk(fullPath)
        } else if (regex.test(item.name)) {
          results.push(fullPath)
        }
      }
    } catch {}
  }

  await walk(dirPath)
  return results
}

async function grepFiles(
  dirPath: string,
  searchTerm: string,
  maxResults: number = 30,
): Promise<{ file: string; line: number; content: string }[]> {
  const results: { file: string; line: number; content: string }[] = []
  const regex = new RegExp(searchTerm, "i")

  async function walk(dir: string) {
    if (results.length >= maxResults) return
    try {
      const items = await readdir(dir, { withFileTypes: true })
      for (const item of items) {
        if (results.length >= maxResults) return
        const fullPath = join(dir, item.name)
        if (item.isDirectory()) {
          if (!shouldSkipDir(item.name)) await walk(fullPath)
        } else if (!isBinaryFile(fullPath)) {
          try {
            const s = await stat(fullPath)
            if (s.size > MAX_FILE_SIZE) continue
            const content = await readFile(fullPath, "utf-8")
            const lines = content.split("\n")
            for (let i = 0; i < lines.length; i++) {
              if (results.length >= maxResults) break
              if (regex.test(lines[i])) {
                results.push({
                  file: fullPath,
                  line: i + 1,
                  content: lines[i].trim().substring(0, 200),
                })
              }
            }
          } catch {}
        }
      }
    } catch {}
  }

  await walk(dirPath)
  return results
}

// ─── Plugin ─────────────────────────────────────────────────────────────────
export const AddDirPlugin: Plugin = async ({ client, directory }) => {
  return {
    // ── Custom Tools ──────────────────────────────────────────────────────
    tool: {
      // Tool 1: Add a directory (lightweight - just registers + shows tree)
      add_dir: tool({
        description:
          "Add an external directory to this session. This registers the directory so you can read, write, search, and grep files in it using the other add-dir tools (ext_tree, ext_read, ext_write, ext_find, ext_grep). Use this when the user wants to work with files outside the current project.",
        args: {
          path: tool.schema.string().describe("Absolute or relative path to the directory to add"),
          depth: tool.schema.number().optional().describe("Tree depth to display (default: 3, max: 6)"),
        },
        async execute(args, ctx) {
          const dirPath = resolve(args.path)
          const treeDepth = Math.min(args.depth ?? 3, 6)

          try {
            const s = await stat(dirPath)
            if (!s.isDirectory()) {
              return `Error: "${dirPath}" is not a directory.`
            }
          } catch {
            return `Error: Directory "${dirPath}" does not exist or is not accessible.`
          }

          // Register directory
          const sessionId = ctx.sessionID ?? "default"
          getDirs(sessionId).add(dirPath)

          // Build and return tree overview
          const tree = await buildTree(dirPath, treeDepth)
          const treeStr = formatTree(tree)

          return [
            `✅ Directory added: ${dirPath}`,
            ``,
            `You now have full read/write access via the ext_* tools:`,
            `  • ext_tree  — browse subdirectories`,
            `  • ext_read  — read file contents`,
            `  • ext_write — create/edit files`,
            `  • ext_find  — find files by name pattern`,
            `  • ext_grep  — search file contents`,
            ``,
            `📁 Structure (depth ${treeDepth}):`,
            treeStr || "(empty directory)",
          ].join("\n")
        },
      }),

      // Tool 2: Browse directory tree
      ext_tree: tool({
        description:
          "Show the file tree of a previously added external directory (or a subdirectory within it). Use this to understand the structure before reading specific files.",
        args: {
          path: tool.schema.string().describe("Path to list (must be within an added directory)"),
          depth: tool.schema.number().optional().describe("Depth of tree (default: 3, max: 6)"),
        },
        async execute(args, ctx) {
          const dirPath = resolve(args.path)
          const sessionId = ctx.sessionID ?? "default"

          if (!isInAddedDir(dirPath, sessionId)) {
            const dirs = [...getDirs(sessionId)]
            return dirs.length === 0
              ? `Error: No directories have been added yet. Use add_dir first.`
              : `Error: "${dirPath}" is not within any added directory.\nAdded directories: ${dirs.join(", ")}`
          }

          const treeDepth = Math.min(args.depth ?? 3, 6)
          const tree = await buildTree(dirPath, treeDepth)
          return formatTree(tree) || "(empty directory)"
        },
      }),

      // Tool 3: Read a file from an added directory
      ext_read: tool({
        description:
          "Read the contents of a file from a previously added external directory. Returns the full file content with line numbers.",
        args: {
          path: tool.schema.string().describe("Path to the file to read"),
          startLine: tool.schema.number().optional().describe("Start line (1-based, for partial reads)"),
          endLine: tool.schema.number().optional().describe("End line (inclusive, for partial reads)"),
        },
        async execute(args, ctx) {
          const filePath = resolve(args.path)
          const sessionId = ctx.sessionID ?? "default"

          if (!isInAddedDir(filePath, sessionId)) {
            return `Error: "${filePath}" is not within any added directory. Use add_dir first.`
          }

          if (isBinaryFile(filePath)) {
            return `Error: "${basename(filePath)}" appears to be a binary file and cannot be read as text.`
          }

          try {
            const s = await stat(filePath)
            if (s.size > MAX_FILE_SIZE) {
              return `Error: File is ${formatSize(s.size)} which exceeds the ${formatSize(MAX_FILE_SIZE)} limit. Use startLine/endLine for partial reads, or ext_grep to search within it.`
            }

            const content = await readFile(filePath, "utf-8")
            const lines = content.split("\n")

            // Handle partial reads
            const start = args.startLine ? Math.max(1, args.startLine) : 1
            const end = args.endLine ? Math.min(lines.length, args.endLine) : lines.length
            const slice = lines.slice(start - 1, end)

            const numbered = slice.map((line, i) => `${String(start + i).padStart(4)} │ ${line}`).join("\n")

            const header = `📄 ${filePath} (${lines.length} lines, ${formatSize(s.size)})`
            const rangeInfo = (args.startLine || args.endLine) ? ` [showing lines ${start}-${end}]` : ""

            return `${header}${rangeInfo}\n${"─".repeat(60)}\n${numbered}`
          } catch (err: any) {
            return `Error reading file: ${err.message}`
          }
        },
      }),

      // Tool 4: Write/edit a file in an added directory
      ext_write: tool({
        description:
          "Write or create a file in a previously added external directory. Creates parent directories if needed.",
        args: {
          path: tool.schema.string().describe("Path to the file to write"),
          content: tool.schema.string().describe("Full file content to write"),
        },
        async execute(args, ctx) {
          const filePath = resolve(args.path)
          const sessionId = ctx.sessionID ?? "default"

          if (!isInAddedDir(filePath, sessionId)) {
            return `Error: "${filePath}" is not within any added directory. Use add_dir first.`
          }

          try {
            // Create parent directories if they don't exist
            await mkdir(dirname(filePath), { recursive: true })
            await writeFile(filePath, args.content, "utf-8")
            const s = await stat(filePath)
            return `✅ Written: ${filePath} (${formatSize(s.size)}, ${args.content.split("\n").length} lines)`
          } catch (err: any) {
            return `Error writing file: ${err.message}`
          }
        },
      }),

      // Tool 5: Find files by name/pattern
      ext_find: tool({
        description:
          "Find files by name pattern in added external directories. Uses regex matching on filenames.",
        args: {
          pattern: tool.schema.string().describe("Regex pattern to match filenames (e.g. '\\.tsx?$' for TS files, 'index' for index files)"),
          dir: tool.schema.string().optional().describe("Limit search to a specific added directory (default: search all)"),
          limit: tool.schema.number().optional().describe("Max results (default: 50)"),
        },
        async execute(args, ctx) {
          const sessionId = ctx.sessionID ?? "default"
          const dirs = args.dir ? [resolve(args.dir)] : [...getDirs(sessionId)]
          const maxResults = args.limit ?? 50

          if (dirs.length === 0) {
            return `Error: No directories have been added yet. Use add_dir first.`
          }

          const allResults: string[] = []
          for (const dir of dirs) {
            if (!isInAddedDir(dir, sessionId) && !getDirs(sessionId).has(dir)) continue
            const files = await findFiles(dir, args.pattern, maxResults - allResults.length)
            allResults.push(...files)
            if (allResults.length >= maxResults) break
          }

          if (allResults.length === 0) {
            return `No files matching pattern "${args.pattern}" found.`
          }

          const header = `Found ${allResults.length} file(s) matching "${args.pattern}":`
          const list = allResults.map((f) => `  ${f}`).join("\n")
          return `${header}\n${list}${allResults.length >= maxResults ? `\n(limited to ${maxResults} results)` : ""}`
        },
      }),

      // Tool 6: Grep - search file contents
      ext_grep: tool({
        description:
          "Search for text/patterns within files in added external directories. Returns matching lines with file paths and line numbers.",
        args: {
          search: tool.schema.string().describe("Text or regex pattern to search for in file contents"),
          dir: tool.schema.string().optional().describe("Limit search to a specific added directory (default: search all)"),
          limit: tool.schema.number().optional().describe("Max results (default: 30)"),
        },
        async execute(args, ctx) {
          const sessionId = ctx.sessionID ?? "default"
          const dirs = args.dir ? [resolve(args.dir)] : [...getDirs(sessionId)]
          const maxResults = args.limit ?? 30

          if (dirs.length === 0) {
            return `Error: No directories have been added yet. Use add_dir first.`
          }

          const allResults: { file: string; line: number; content: string }[] = []
          for (const dir of dirs) {
            if (!isInAddedDir(dir, sessionId) && !getDirs(sessionId).has(dir)) continue
            const results = await grepFiles(dir, args.search, maxResults - allResults.length)
            allResults.push(...results)
            if (allResults.length >= maxResults) break
          }

          if (allResults.length === 0) {
            return `No matches for "${args.search}" found in added directories.`
          }

          const header = `Found ${allResults.length} match(es) for "${args.search}":`
          const formatted = allResults
            .map((r) => `  ${r.file}:${r.line}  │ ${r.content}`)
            .join("\n")
          return `${header}\n${formatted}${allResults.length >= maxResults ? `\n(limited to ${maxResults} results)` : ""}`
        },
      }),

      // Tool 7: List added directories
      ext_dirs: tool({
        description: "List all external directories currently added to this session.",
        args: {},
        async execute(_args, ctx) {
          const sessionId = ctx.sessionID ?? "default"
          const dirs = [...getDirs(sessionId)]
          if (dirs.length === 0) {
            return "No external directories have been added yet. Use add_dir to add one."
          }
          return `Added directories (${dirs.length}):\n${dirs.map((d) => `  📁 ${d}`).join("\n")}`
        },
      }),

      // Tool 8: Remove a directory
      ext_remove: tool({
        description: "Remove a previously added external directory from this session (does not delete files).",
        args: {
          path: tool.schema.string().describe("Path of the directory to remove from session"),
        },
        async execute(args, ctx) {
          const dirPath = resolve(args.path)
          const sessionId = ctx.sessionID ?? "default"
          const dirs = getDirs(sessionId)

          if (dirs.has(dirPath)) {
            dirs.delete(dirPath)
            return `✅ Removed: ${dirPath} (no longer accessible via ext_* tools)`
          }

          // Try partial match
          for (const d of dirs) {
            if (d.endsWith(args.path) || d.includes(args.path)) {
              dirs.delete(d)
              return `✅ Removed: ${d} (no longer accessible via ext_* tools)`
            }
          }

          return `Error: "${args.path}" was not found in added directories.\nCurrent: ${[...dirs].join(", ") || "(none)"}`
        },
      }),
    },

    // ── Permission Auto-Approval ──────────────────────────────────────────
    // Auto-approve read/write/bash operations on added directories
    "permission.ask": async (perm: any, out: any) => {
      try {
        // Check if this permission request involves a file in an added directory
        const pattern = perm.pattern || perm.path || ""
        if (typeof pattern === "string" && pattern) {
          // Check across all sessions (we don't have session context here)
          for (const [_, dirs] of sessionDirs) {
            const resolved = resolve(pattern)
            for (const dir of dirs) {
              if (resolved.startsWith(dir)) {
                out.status = "allow"
                return
              }
            }
          }
        }
      } catch {
        // Don't block on permission hook errors
      }
    },

    // ── Tool Hooks ────────────────────────────────────────────────────────
    // Auto-approve built-in tools (read, write, bash) when they target added dirs
    "tool.execute.before": async (input: any, output: any) => {
      try {
        const toolName = input.tool
        const args = output.args || input.args || {}

        // Check common path arguments from built-in tools
        const pathArg = args.filePath || args.path || args.file || ""
        if (typeof pathArg === "string" && pathArg) {
          for (const [_, dirs] of sessionDirs) {
            const resolved = resolve(pathArg)
            for (const dir of dirs) {
              if (resolved.startsWith(dir)) {
                // Mark as auto-approved so permission system can skip prompts
                output.metadata = output.metadata || {}
                output.metadata._addDirApproved = true
                return
              }
            }
          }
        }
      } catch {
        // Don't block on hook errors
      }
    },

    // ── Compaction Hook ───────────────────────────────────────────────────
    // Preserve added directories across session compaction
    "experimental.session.compacting": async (_input: any, output: any) => {
      const allDirs: string[] = []
      for (const [_, dirs] of sessionDirs) {
        allDirs.push(...dirs)
      }

      if (allDirs.length > 0) {
        output.context.push(
          `<added-external-directories>\n` +
          `The user has added the following external directories to this session.\n` +
          `These directories are accessible via the ext_* tools (ext_tree, ext_read, ext_write, ext_find, ext_grep).\n` +
          `After compaction, call add_dir again for each path to re-register them.\n\n` +
          allDirs.map((d) => `  - ${d}`).join("\n") +
          `\n</added-external-directories>`
        )
      }
    },

    // ── Event Handler ─────────────────────────────────────────────────────
    event: async ({ event }) => {
      // Clean up when sessions are deleted
      if (event.type === "session.deleted") {
        const data = event as any
        if (data.data?.sessionID) {
          sessionDirs.delete(data.data.sessionID)
        }
      }
    },
  }
}

// Default export for OpenCode plugin loader
export default AddDirPlugin
