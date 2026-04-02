---
description: Add an external directory to this session for reading, writing, and searching
---

Add the directory at path `$ARGUMENTS` to this session's context using the `add_dir` tool.

This will register the directory and give you access to browse, read, write, find, and search files in it using the ext_* tools. Unlike dumping all files into context, this gives you on-demand access — only read what you actually need.

After adding, use:
- `ext_tree` to browse the structure
- `ext_read` to read specific files
- `ext_write` to create or edit files  
- `ext_find` to find files by name pattern
- `ext_grep` to search file contents
- `ext_dirs` to list all added directories
- `ext_remove` to remove a directory from the session
