// Test agent: the scene from its start (what to call them), for playtesting. It starts at the scene's
// "hello" beat, as if what came before had run.
import { readHandoff } from "../../../onboarding/handoff.ts";
import sample from "../../../onboarding/handoffs/sample.json";
import { fromBeat } from "../../../onboarding/parts/index.ts";
import { startOnboarding } from "../../../onboarding/server.ts";

await startOnboarding(
  {
    name: "Welcome: scene",
    description:
      "The scene from its start (what to call them), for playtesting.",
    parts: fromBeat("hello"),
    start: readHandoff(sample),
  },
  import.meta.path,
);
