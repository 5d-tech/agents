// Test agent: the scene from its start (boxed in), for playtesting. It starts at the scene's
// "boxed" beat, as if what came before had run.
import { readHandoff } from "../../../onboarding/handoff.ts";
import sample from "../../../onboarding/handoffs/sample.json";
import { fromBeat } from "../../../onboarding/parts/index.ts";
import { startOnboarding } from "../../../onboarding/server.ts";

await startOnboarding(
  {
    name: "Welcome: boxed",
    description: "The scene from its start (boxed in), for playtesting.",
    parts: fromBeat("boxed"),
    start: readHandoff(sample),
  },
  import.meta.path,
);
