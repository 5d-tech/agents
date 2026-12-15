// Test agent: from the arrival through the reel, for playtesting. It starts at the scene's
// "arrive" beat, as if what came before had run.
import { readHandoff } from "../../../onboarding/handoff.ts";
import sample from "../../../onboarding/handoffs/sample.json";
import { fromBeat } from "../../../onboarding/parts/index.ts";
import { startOnboarding } from "../../../onboarding/server.ts";

await startOnboarding(
  {
    name: "Welcome: arrive",
    description: "From the arrival through the reel, for playtesting.",
    parts: fromBeat("arrive"),
    start: readHandoff(sample),
  },
  import.meta.path,
);
