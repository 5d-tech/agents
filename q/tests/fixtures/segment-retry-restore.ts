// Fresh-process restoration of retry suppression only: no models, connector access or live parent state.
// Reports which original roots a restored SegmentMemory sends to the (counting) summarizer.
import { createAgentServer } from "@portal-protocol/core/v1";
import { MODEL_CALL_TITLE } from "../../src/history";
import type { ProjectionMessage } from "../../src/model-results";
import { SavedResults } from "../../src/saved-results";
import { SegmentMemory } from "../../src/segment-memory";

const agent = createAgentServer({
  name: "Segment retry restore",
  runTurn: async (ctx) => {
    const saved = new SavedResults(ctx.history),
      segments = new SegmentMemory(ctx, saved);
    const ids = [
      ...new Set(
        ctx.history.flatMap((e) =>
          e.payload.type === "toolCall" &&
          e.payload.title?.startsWith(MODEL_CALL_TITLE)
            ? [e.payload.toolCallId]
            : [],
        ),
      ),
    ];
    const messages: ProjectionMessage[] = [
      { role: "system", content: "Rules" },
      ...ids
        .filter((id) => saved.has(id))
        .map((id) => ({
          role: "user" as const,
          content: saved.text(id),
          segmentRoots: [id],
        })),
    ];
    const seen: string[] = [];
    await segments.compact(
      messages,
      async (_p, _i, sources) => {
        seen.push(sources.turns[0]!.id);
        throw Error("counting fake never commits");
      },
      false,
    );
    const answer = ctx.message();
    answer.text(JSON.stringify({ seen }));
    answer.end();
  },
});
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: agent.fetch,
});
console.log(server.port);
