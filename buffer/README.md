# Buf

Buf is a coding agent with a Vim editor in the terminal scene. Its shell works in the project mounted by `aex`. Named tabs hold scratch text, code excerpts, instructions, and agent output. Buf appends each final reply to the output tab and takes you to its first line. If Buf opens a specific tab for you or answers beneath a selection, the scene shows that result.

## Run in the terminal

Build from the protocols checkout, then point `--workspace` at the project you want Buf to edit.

```sh
bun --filter @agency/buffer build
aex run ./buffer --workspace /absolute/path/to/project
```

In a Kitty-graphics terminal, press **Ctrl+]** to open the scene or return to chat. When mounting this protocols checkout, launch `aex` from a kit installation or a second checkout outside the mount. Its renderer and browser dependencies must also live outside the mount. If a run reports that the VM can write host renderer files, exit its TUI and repeat the command with the external CLI and `--resume` to reopen your session. [Terminal renderer setup](https://github.com/5d-tech/protocols/blob/main/tools/terminal-scene/README.md)

| In the editor | Action |
| --- | --- |
| `i`, then `Esc` | Edit text and return to Normal mode. |
| `:tabnew plan` | Create a scratch tab named `plan`. |
| `gt`, `gT`, `:b output` | Switch tabs or jump to one by name. |
| `:b audit` | Watch the read-only call history. Each row records the UTC time, source, tool name, and JSON arguments as a call starts. |
| `:b prompt` | Inspect the current chat's full coding-model request, including system instructions, buffer context, conversation, tool results, and tool definitions. |
| `:ask Implement [[plan]] and run its tests` | Ask Buf to work in the mounted project. Reference multiple tabs by their displayed names. |
| `v` and a motion, or `V`, then `gc` | Type a comment on the selected text. Enter saves it, Esc cancels. |
| Select text, then press `F7` or click **Copy** in the terminal footer | Copy the selection to the system clipboard. |
| `Ctrl-Enter` | Send the selection or current paragraph as a request. |

A comment stays attached as the text moves. Put the cursor on its underline to read it. Include the tab in a request, such as `:ask Review the comments in [[plan]] against [[draft]]`. Creating a comment costs no model call. Editing a scratch tab changes the saved Buf workspace. Ask Buf to apply changes to project files when ready.

The audit tab follows new calls while you are at the bottom. It records model tool calls, buffer tools invoked from shell commands, and runtime MCP calls, including calls made inside scripts and background tasks. Approval retries appear as separate calls. The history is saved with the workspace.

The read-only prompt tab starts with Buf's system instructions. Each coding-model call replaces its contents, including follow-up calls after tools run. Resuming the same chat restores its latest prompt.

## How it works

| Piece | Where |
| --- | --- |
| A buffer's text: the authority of CodeMirror's collab protocol, versioned changes | `src/doc.ts` |
| Buffers and spans: properties on ranges of text (face, read-only, data, action, keys, image, button, field, region name), moved with every edit | `src/buffers.ts` |
| What a script's operations do to the buffers, each one's arguments checked | `src/ops.ts` |
| The scripts: one Worker per mode, one per one-shot script; their messages checked | `src/script-host.ts` |
| The `buf` and `agent` objects a script sees, inside its Worker | `src/worker.ts` |
| The to-do mode, written by hand as an example for the model | `src/modes.ts` |
| The events, the model's tools, the views, and saving | `src/app.ts` |
| The system prompt (with the script API) and each turn's input | `src/prompt.ts` |
| Which model a request runs on: `@max`, `@fast`, or Jev | `src/route.ts` |
| The scene: tabs, CodeMirror with the spans, keys and clicks as commands, the minibuffer | `src/scene.html` |
| CodeMirror, bundled for the scene | `vendor/` ([README](vendor/README.md)) |

- **Typing is code.** The scene sends what you type in batches
  (`buffer.push`); the agent applies it, moves the spans, or refuses a
  change made at an old version, and the scene catches up and sends it
  again.
- **Keys and clicks are code.** A key on read-only text, or a click or
  Enter on a span with an action, is `buffer.command`: the buffer's mode
  runs that command in its Worker.
- **Modes run in the agent,** not in the scene: one copy however many chats
  are open, running with none, with the runtime's tools
  (`agent.tool`), images (`agent.image`), questions in the minibuffer
  (`agent.prompt`) and turns (`agent.ask`). A script's writes are applied
  to the state at once, then one `script.changed` event sends the views and
  saves.
- **Each request picks its model** (`src/route.ts`). `@max` in a request
  runs it on `max` (the strongest model) and `@fast` on `fast`. Otherwise
  Jev, a decision model (the `router` alias), sends what it is sure is
  small to `fast`, and the rest to `default`. With no router, or a slow
  one, everything goes to `default`. The minibuffer shows which model is
  thinking, and why.
- **Turns** come from Cmd-Enter, the minibuffer, or a mode. The model edits
  buffers by text (`buffer_replace`, `buffer_insert`), writes modes
  (`mode_write`, then `buffer_open` with the mode), and runs one-shot
  scripts (`script_run`). In a sandbox it also has `bash` and
  `bash_background` (scene-loop's `turns.shell`): a command writes to a
  buffer by printing an `__EVENT=` line that raises one of its tools.
- **Runtime tools in scripts.** On a host with the `agrt` binary and
  `RT_URL`, Buf can list tools, chain calls, and write the result to a tab
  in one `script_run`. Scripts use `(await agrt.tools()).tools` for names
  and schemas, then `await agrt.tool(name, args)` for a JSON reply.
  If approval is required, resume the pending call with
  `await agrt.tool(name, args, requestState)` after the person approves it.
- **Tabs are the scene's.** Changing tabs sends nothing to the agent, so it
  works during a turn (Portal takes no scene input while a turn runs). The
  `docs` view carries every buffer's recent changes; the agent learns the
  buffer on screen from edits, Cmd-Enter, commands and minibuffer lines, and
  shows one with the `show` cue.
- **Everything is saved** in `$STATE_ROOT/buffer/`: `buffer.json` holds the
  buffers, their spans and stores, the modes' code and what the model last
  saw; `images/` holds image bytes. At start, every buffer's mode runs
  again, and draws its buffer from its store.

## Run it

```sh
bun run build            # dist/agent.js
aex run . --workspace /absolute/path/to/project
bun run dev              # on your machine with a scripted model: http://localhost:4780
bun test
```

`bun run dev` (`dev/server.ts`) runs the agent's own code, modes and state
folder included, under scene-loop's test harness, and gives the page a
small kit over HTTP. Its model is scripted: ask the minibuffer for "a
counter" to see a mode the model writes. The local scene host in
`tools/scene-host` cannot run this agent, because it does not serve session
files to a scene.

## Known limits

- Modes run with the agent's own permissions, the internet included
  (`network: "*"` in agent.json: a mode calls `fetch` for live data). In a
  sandbox the VM is the boundary; outside one, run only modes you trust.
- A one-shot script cannot wait for `agent.tool`, `agent.image` or
  `agent.prompt` (it would wait for the turn that runs it).
- An attached file belongs to the chat it was attached in, so its image
  shows only there.
- There is no authorship: after a short highlight, the model's text looks
  like yours.
