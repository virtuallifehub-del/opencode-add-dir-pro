#!/usr/bin/env node

/**
 * Post-install script for opencode-add-dir-pro
 * Copies the /add-dir command to OpenCode's command directory
 */

const fs = require("fs")
const path = require("path")
const os = require("os")

const COMMAND_SRC = path.join(__dirname, "..", "command", "add-dir.md")

// Possible OpenCode config locations
const CONFIG_DIRS = [
  path.join(os.homedir(), ".config", "opencode"),
  path.join(process.cwd(), ".opencode"),
]

// Also check OPENCODE_CONFIG_DIR env var
if (process.env.OPENCODE_CONFIG_DIR) {
  CONFIG_DIRS.unshift(process.env.OPENCODE_CONFIG_DIR)
}

function install() {
  let installed = false

  for (const configDir of CONFIG_DIRS) {
    if (!fs.existsSync(configDir)) continue

    const commandDir = path.join(configDir, "commands")
    try {
      fs.mkdirSync(commandDir, { recursive: true })
      const dest = path.join(commandDir, "add-dir.md")
      fs.copyFileSync(COMMAND_SRC, dest)
      console.log(`✅ Installed /add-dir command to ${dest}`)
      installed = true
      break
    } catch (err) {
      console.warn(`⚠️  Could not write to ${commandDir}: ${err.message}`)
    }
  }

  if (!installed) {
    console.log(`
⚠️  Could not auto-install the /add-dir command.

To install manually, copy this file:
  ${COMMAND_SRC}

To one of these locations:
  ~/.config/opencode/commands/add-dir.md
  .opencode/commands/add-dir.md

The plugin tools (add_dir, ext_read, etc.) will still work without the command.
`)
  }
}

install()
