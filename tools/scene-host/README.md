# Scene host

A local page that hosts an agent's scene, for trying an agent without a
sandbox or an index. One Bun server serves the agent at `/portal.v1/*` and a
small browser host beside it: a chat box, an approval dialog, and the scene
in a sandboxed frame. The frame and its bridge are the SDK's
`mountSceneFrame`, the same bridge host that `aex` and the example hosts
run; `/sdk.js` is `@portal-protocol/core/v1` bundled for the browser at start.

```ts
import { serveSceneDemo } from "<repo>/tools/scene-host/serve.ts";
await serveSceneDemo(agent, 4760, { placeholder: "Message the agent" });
```

The scene-loop examples' `dev.ts` (`bun run dev` in `tally`,
`cube`, `assistant` and `triage`), `morphy` (`src/loop/dev.ts`) and
`desktop` (`src/preview.ts`) use it.

It is not a production host. It runs the scene in a sandboxed `srcdoc` frame
under a CSP meta tag, on the agent's origin; a real host serves a scene from
its own origin (Portal.md, "Scenes"). It cannot serve session files to a
scene by URL, so it refuses a scene bundle, or a scene that declares
`fileAccess`, with `bundle-unsupported`. A scene that reads files, such as
`croaker`'s, needs a real host: `aex run --web`. Never deploy it.
