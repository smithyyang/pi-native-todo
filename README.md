# pi-native-todo

Minimal, native todo extension for Pi. Array-based, zero overhead, live widget above editor.

## Philosophy

- **One tool** — `todo` to read or replace the full task list
- **No IDs** — no numbering, no `nextId`, no `blockedBy`
- **No action verbs** — no `create`/`update`/`delete`. Pass the complete `tasks` array to set the list. Omit a task to remove it.
- **No background processes** — no polling, no watchers, no timers
- **No files** — state lives in `toolResult.details`, survives via session branch replay
- **Live widget** — shows the current todo list above the editor

## Install

```bash
pi install npm:pi-native-todo
```

Then restart pi or run `/reload`.

## Usage

### Read current todo list

```json
todo({})
```

### Replace the full todo list

```json
todo({
  "tasks": [
    { "content": "Do something", "status": "in_progress" },
    { "content": "Do something else", "status": "pending" }
  ]
})
```

### Clear all tasks

```json
todo({ "tasks": [] })
```

## Statuses

- `pending` — not started
- `in_progress` — actively working
- `completed` — finished

## Prompt guidelines

The tool injects these guidelines into the system prompt:

- Proactively call `todo` for any task with 3+ distinct steps.
- Pass the complete `tasks` array to set the full todo list. Omit a task to remove it.
- Call `todo` with no arguments to read the current list.
- Mark tasks `in_progress` before starting work, and `completed` immediately after finishing (don't batch completions).
- Exactly ONE task `in_progress` at a time. Complete current tasks before starting new ones.
- Break complex work into specific, actionable items.
- Remove tasks that are no longer relevant.
- Todo list content must be written in Chinese.

## License

MIT
