// End-to-end live control against a running agent: how fast each message's
// first board event arrives, and what it was (instant control, model control,
// or drawing). Sent back to back, as a user would while a drawing animates.
//   bun dev/live-e2e.ts [baseUrl]
import { AgentClient } from "@portal-protocol/core/v1";
import {
  CONTROL_EVENT,
  currentSceneId,
  OPS_EVENT,
} from "../src/harness/agent.ts";

const baseUrl = process.argv[2] ?? "http://localhost:4761";
const MESSAGES = [
  "write the alphabet in two rows",
  "faster",
  "text slower",
  "stop",
  "resume",
  "whoa, take it easy on the writing",
  "go back to the usual pace and add a circle under it",
  "clear",
  "draw a smiley",
];

const client = new AgentClient({ baseUrl });
const session = await client.createSession();
await session.connect();
const deadline = Date.now() + 15000;
while (!currentSceneId(session.log) && Date.now() < deadline)
  await Bun.sleep(10);

for (const message of MESSAGES) {
  const before = session.log.length;
  const t0 = performance.now();
  let first = 0;
  let what = "";
  const watch = setInterval(() => {
    if (first) return;
    const e = session.log
      .slice(before)
      .find((e) => e.payload.type === "custom");
    if (!e || e.payload.type !== "custom") return;
    first = performance.now() - t0;
    what =
      e.payload.name === CONTROL_EVENT
        ? `control ${JSON.stringify(e.payload.data)}`
        : e.payload.name === OPS_EVENT
          ? "ops"
          : e.payload.name;
  }, 1);
  await session.promptAndWait(message);
  clearInterval(watch);
  const done = performance.now() - t0;
  const said = session.log
    .slice(before)
    .flatMap((e) => (e.payload.type === "messageEnd" ? e.payload.content : []))
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("");
  console.log(
    `${JSON.stringify(message).padEnd(58)} first event ${String(Math.round(first)).padStart(5)} ms · turn ${String(Math.round(done)).padStart(5)} ms · ${what} · "${said}"`,
  );
}
session.dispose();
process.exit(0);
