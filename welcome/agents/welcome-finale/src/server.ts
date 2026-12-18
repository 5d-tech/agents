// Test agent: the title drop, for playtesting. It starts at the scene's
// "finale" beat, as if what came before had run.
import { readHandoff } from "../../../onboarding/handoff.ts";
import sample from "../../../onboarding/handoffs/sample.json";
import { fromBeat } from "../../../onboarding/parts/index.ts";
import { startOnboarding } from "../../../onboarding/server.ts";

await startOnboarding(
  {
    name: "Welcome: finale",
    description: "The title drop, for playtesting.",
    parts: fromBeat("finale"),
    start: readHandoff(sample),
  },
  import.meta.path,
);
