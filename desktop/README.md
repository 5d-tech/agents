# Desktop 97

A Windows 95/98-inspired personal desktop. Calculator and Worm are built in.
Timer, List and Tracker install immediately from tested templates. Original apps
are designed by the primary model and implemented by a separate fast model.
Builds run in the background, so the desktop stays available for other apps,
saves and new requests.

From the repository root:

```sh
bun install
bun run --cwd desktop build
bun cli/index.ts run desktop --pic agency --port 8086 --model-alias fast=deepseek/deepseek-v4-flash
```

This uses the Agency account signed in with `bun cli/index.ts login`. The
example selects DeepSeek Flash for `fast` and uses your Agency default model
for design. For a local profile, replace `--pic agency` with `--pic <name>`
and choose a `fast` model from that profile's catalog.
The implementation worker disables optional reasoning and favors compact
canvas code for games to keep generation quick. Change them with `--model` and `--model-alias fast=<catalog-id>`.
No model call is needed to open the desktop, use an installed app, change its
name/accent, install a template, duplicate an app, undo an update or restore trash.

For a browser host connected to that running agent:

```sh
DESKTOP_AGENT_URL=http://127.0.0.1:8086 bun run --cwd desktop preview
```

Open `http://localhost:8083`. The preview forwards Portal to the aex agent.
Without `DESKTOP_AGENT_URL`, it runs a local agent using `PIC_TOKENS_URL` and
`PIC_AUTH_TOKEN`, or `OPENROUTER_API_KEY`, `TOKENS_MODEL` and
`DESKTOP_FAST_MODEL`. Templates and built-ins work without credentials.
`/desktop.html` is a labeled visual demo; it does not save or generate apps.
The host is intended for local development or access through a private tailnet.

## How it behaves

Ordinary requests first route to using an existing app, revising its functionality,
creating an app, or asking for clarification. For example, “add to my todo list,
tell Nicole a joke” opens the existing To-Do app and adds a reminder through its
controls. It does not create a joke app. Live operations use the normal versioned
save bridge, wait for acknowledgement, and verify the result before reporting
success. An operation cannot change source or fall back to app creation. Repeated
requests inspect for an existing result instead of adding duplicates. These tools
currently operate installed HTML apps and templates; built-in Calculator and Worm
are not live operator targets. Test automation remains isolated from real data. Recent conversation context is
saved per chat, so answering a clarification retains the original task. Routing
receives only app IDs, titles and plans; it does not receive every app's source.


The desktop is built on the scene kit (`createSceneKit` in `@5d-tech/agent-core`;
see `plans/2026-11-03-scenes-poc.md`). Everything the person does in the
scene is a typed call that code answers at once, even while a build runs:
saves, settings, templates, trash, and starting, steering or cancelling a
build. What the desktop shows is slots the agent sets in every open chat:
`app:<id>`, `data:<id>`, `job:<id>`, `trash`, `operation` and `desktop`.
What the agent needs a browser for is a request the scene answers:
`operate` (use an installed app through its controls), `automate` (the
worker's test desktop) and `check` (try a candidate before it installs). A
request waits until the scene is mounted and approved.

A build call commits a job and returns immediately. At most
two workers design/build apps concurrently. Jobs report queued, designing,
building, checking, ready, failed or cancelled. Cancel aborts model requests;
steering cancels that candidate and queues the changed request. A late result
cannot replace a cancelled job or an app that has changed in the meantime.
The desktop shows provisional job icons and ready badges without stealing focus.

The designer can select a template or delegate a custom implementation. Narrow
requests such as “a tea timer” take the template path directly. Custom apps use
the injected `app` SDK for state, controls, theme and lifecycle. Revisions receive
the existing app source and preserve its saved-state contract. App code runs in
an opaque-origin iframe with restrictive CSP and no ambient account credentials.

Apps may fetch live data from exact public HTTPS origins declared by the designer
in `connectDomains`. The desktop declares the union of needed origins through
Portal `csp.connectDomains`; each app and test iframe permits only that app's
origins. Adding an origin replaces the scene, so the host asks for approval.
Browser actions wait until the approved scene mounts instead of sending actions
that would be lost during approval. Revisions retain their declared permissions;
offline apps retain `connect-src 'none'`. At most 16 origins fit in one desktop
scene. Wildcards, local addresses, paths and non-HTTPS origins are rejected.

Use browser-compatible public APIs with CORS; CSP does not bypass CORS or provide
API credentials. Generated code must show loading/error states and verify real
responses rather than substitute mock data. External script imports and other
resource origins remain disabled. The local preview displays API origins in its
approval dialog and enforces them in the scene and app frames too.

Custom apps use a checkpointed coding worker. The designer's plan is saved before
implementation. The worker writes and edits index.html, style.css and app.js,
then hands browser-test direction to the primary model. The worker drives an
isolated test app through browser tools. It can inspect text,
controls, errors and saved state; click, type, press keys, scroll and drag; and
close/reopen the app. The test desktop also exposes its own open/close buttons.
“Watch testing” shows the sandbox without joining it to the user's app catalog.
Test saves never enter the live app's data.

Each worker has a five-minute cumulative budget and at most 40 tool rounds.
Model calls stream with a 45-second inactivity deadline and a separate total
limit. Transient call failures retry from saved files, with a final attempt on
the primary model. Repeated tool failures or stagnant steps also escalate to
the primary model. A failed job's Try again resumes its plan and workspace with
a fresh budget. Steering keeps the files but asks for an updated plan.

Installation requires valid source, an interaction, inspection, reopening, and
two distinct passing assertions against observations, including one after
reopening. Source edits invalidate previous evidence. These gates do not prove
all acceptance criteria: the model must choose meaningful tests. The tools use
synthetic DOM events rather than trusted OS input. Canvas observations include
drawn text and pixel fingerprints, not screenshot vision. The sandbox has a
small desktop shell; it is not a full clone of the user's desktop. Browser tools
need an approved, visible scene. Closing that scene can pause progress with a
recoverable error; reopening and resuming preserves the files.

The original smoke-validation path remains available for legacy integration
fixtures. Pre-tested templates install directly. Browser results are a quality
signal, not an authorization boundary for untrusted clients.

Every install creates an immutable version. Undo selects the previous version
while retaining saved data. Updates are guarded by the version on which the
build began; stale builds leave the newer version intact. Saves carry a data
revision so an older window cannot silently overwrite a newer edit. Rename and
accent are user settings rather than regenerated source. Trash retains app code
and data, and Duplicate creates an independent copy.

## Persistence and ownership

One server/store represents **one desktop**, shared by the chat sessions that
server serves. The desktop lives in `STATE_ROOT`, so how long it lasts is the
host's state scope (`rt://info` `config.files.state.scope`): with `chat` (every
new Agency chat), each chat has its own desktop; with `user_agent`, one owner's
chats share one. Do not point multiple users at one unauthenticated server and
expect separate desktops; tenant isolation belongs to the hosting deployment.

The store lives under `$STATE_ROOT/desktop-97` in axe, or `.desktop-state/` in
local development. `DESKTOP_STATE_DIR` overrides the local path. Metadata is
written atomically; app code is stored separately as versioned HTML artifacts.
Hosted runs pull state at startup and coalesce commits into `agrt files sync`.
App source is delivered through immutable, content-addressed Portal session
files under `desktop-apps/`. App slots and test requests carry metadata and a
`files:` reference; HTML never goes in an event. Each session gets its own
file announcements, published before the slot that names them, and bytes
remain available across server restarts. The scene loads those files in slot
order, preserving install/data ordering and old versions for undo and replay.
Full catalog sync (the kit's `sync`) happens when a scene is installed or a
session is loaded, not on every chat prompt. Apps installed by a chat from
before the store are imported from its log.
The local preview adapts these files to its srcdoc demo bridge in host memory;
it does not add source to the durable event log.

The durable store is authoritative; slots show its current view in each chat.
A chat whose scene predates the kit gets a new scene on its next prompt. Window positions and live game progress are temporary.

Interrupted model jobs resume their plan and workspace on the next connection
(with a bounded retry count). Browser evidence is rerun after a restart. A disk write failure does
not replace the in-memory state. The store is single-process: do not run two
servers against the same directory. Data is capped at 12 KB per app, candidates
at 45 KB serialized, with at most 12 pending jobs and 100 retained apps including
trash. Browser checks cannot run while the scene is hidden/read-only.

See the [Portal scene specification](https://github.com/5d-tech/protocols/blob/main/portal/specs/Portal.md) and
[model alias specification](https://github.com/5d-tech/protocols/blob/main/axe/specs/file-format.md).

## Development checks

```sh
bun run --cwd desktop typecheck
bun run --cwd desktop test
bun run --cwd desktop build
bun cli/index.ts pack desktop -o /tmp/desktop-97.axe
bun cli/index.ts check /tmp/desktop-97.axe
```

The integration tests use real Portal HTTP servers and a fake model broker.
They cover background admission, worker bounds, cancellation, steering, saves
while building, conflict handling, cross-chat state, restart recovery, validation
repair, versions, undo, templates, duplication and trash. Browser verification
also exercises template interactions and the hidden candidate checker.
