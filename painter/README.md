# Painter

The smallest agent that uses an image model. Ask it for a picture in words, or
upload a picture and ask for a change. Each picture comes back in the chat as a
session file.

It shows the `image` model type ([`file-format.md`](https://github.com/5d-tech/protocols/blob/main/axe/specs/file-format.md),
§5.1) and the broker's image routes
([`ModelBroker.md`](https://github.com/5d-tech/protocols/blob/main/axe/specs/ModelBroker.md#image-routes)):

- `agent.json` declares two model aliases: `default`, a text model with
  `tool_use` that runs the conversation, and `art`, an `image` model with the
  `edit` capability. The host pins a model to each one at launch.
- `src/painter.ts` is a Pi agent (`createAxeAgent`) with four modules.
  `models()` gives the model the `generate_image` tool when `rt://info` names
  an available `image` alias. The tool's parameters are the alias's request
  schema from `rt://info` (`requestSchemas`), so the model sees the sizes and
  formats that the pinned model makes. The tool sends each request with an
  `Idempotency-Key`, and publishes each picture as a session file under
  `images/`.
- `SYSTEM.md` tells the model how to choose a size, how to pass an upload for
  an edit (`files:uploads/<name>`), and how to show a picture
  (`![title](files:<path>)`).

When the host pins no image model (the `art` alias is unavailable), the agent
has no `generate_image` tool, and it says so.

The docs site explains each part: the model types in the manifest
(`docs/content/pages/protocols/axe/manifest.mdx`, "Model types"), the broker's
image rules (`protocols/axe/runtime.mdx`, "Image aliases"), and the tool
(`sdks/axe-kit.mdx`, "Make images").

## Build and run

```sh
bun install            # at the repository root
cd painter
bun run build          # dist/agent.js
bun test               # over HTTP, on a fake broker and a fake runtime
aex run . --web
```

Choose a PIC profile with a tool-calling language model and an image model
that supports editing. For a local profile, select the image model with
`aex providers use <account> --for models --profile personal --alias art --type image`
and run with `--pic personal`. From the repository root you can also run the
CLI from source with `bun cli/index.ts run painter --web`.
