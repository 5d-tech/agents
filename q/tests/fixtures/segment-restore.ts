// Fresh-process restoration only: no models, connector access or live parent state.
import { createAgentServer } from "@portal-protocol/core/v1";
import { MODEL_CALL_TITLE } from "../../src/history";
import type { ProjectionMessage } from "../../src/model-results";
import { SavedResults } from "../../src/saved-results";
import { SegmentMemory } from "../../src/segment-memory";

const agent = createAgentServer({
  name: "Segment restore",
  runTurn: async (ctx) => {
    const saved = new SavedResults(ctx.history),
      segments = new SegmentMemory(ctx, saved);
    const refs = ctx.prompt
      .filter((p) => p.type === "text")
      .map((p) => p.text)
      .join("");
    if (process.env.COMPACT_RESTORED === "1") {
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
      await segments.compact(
        messages,
        async (_previous, _input, sources) =>
          JSON.stringify({
            objective: "Finish artifact",
            constraints: [],
            decisions: [],
            openIssues: [],
            nextActions: [],
            evidence: [
              {
                field: "objective",
                index: 0,
                refs: [sources.refs[0]],
                status: "current",
              },
            ],
            archives: sources.turns.map((t) => ({
              id: t.id,
              label: "Artifact data",
              terms: ["artifact"],
            })),
          }),
        true,
      );
    }
    const answer = ctx.message();
    answer.text(
      JSON.stringify({
        pid: process.pid,
        note: segments.note(),
        visible: segments
          .view(ctx.history)
          .flatMap((e) =>
            e.payload.type === "toolCall" ? [e.payload.toolCallId] : [],
          ),
        original: saved.text(refs),
      }),
    );
    answer.end();
  },
});
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: agent.fetch,
});
console.log(server.port);
