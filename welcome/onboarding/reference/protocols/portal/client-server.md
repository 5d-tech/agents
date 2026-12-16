# Connect a client and server

Run an echo agent from the kit and talk to it, with no model and no virtual machine.

The quickest way to see Portal work is the kit's `examples/one-file/echo.ts`, a Portal server that returns the text you send. It calls no model and needs no sign-in. You need Bun 1.3 or later.

```sh
cd "${AEX_HOME:-$HOME/.aex}/examples/one-file"
bun install
HOST=127.0.0.1 PORT=8787 bun echo.ts
```

In another terminal, read its card and start a session through the CLI:

```sh
curl http://127.0.0.1:8787/portal.v1/
aex chat http://127.0.0.1:8787
```

Type `Hello Portal`. The agent replies `You said: Hello Portal`. Stop the server with Ctrl+C.

The server uses `createAgentServer` to implement `runTurn` and serves the returned Fetch handler over HTTP. A TypeScript client can use the same base URL:

```ts
import { AgentClient } from "@portal-protocol/core/v1";

const agent = new AgentClient({ baseUrl: "http://127.0.0.1:8787" });
const session = await agent.createSession();
const reply = await session.promptAndWait("Hello Portal");
console.log(reply.text);
```

For live UI, iterate over `session.prompt(...)` and render deltas as they arrive. Use the durable message at the end. See the SDK reference and the turn sequence.

To protect a remote Portal server with OAuth sign-in, see Authentication and the Host a remote agent tutorial.
