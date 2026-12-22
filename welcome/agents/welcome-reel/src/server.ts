// Test agent: the reel, then the title drop, for playtesting. It starts at
// the scene's "reel" beat, as if what came before had run.
import { readHandoff } from "../../../onboarding/handoff.ts";
import sample from "../../../onboarding/handoffs/sample.json";
import { fromBeat } from "../../../onboarding/parts/index.ts";
import { startOnboarding } from "../../../onboarding/server.ts";

await startOnboarding(
  {
    name: "Welcome: reel",
    description: "The reel, then the title drop, for playtesting.",
    parts: fromBeat("reel"),
    start: readHandoff(sample),
  },
  import.meta.path,
);
