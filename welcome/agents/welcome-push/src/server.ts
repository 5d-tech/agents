// Test agent: the three interactive agents, for playtesting. It starts at the scene's
// "hockey" beat, as if what came before had run.
import { readHandoff } from "../../../onboarding/handoff.ts";
import sample from "../../../onboarding/handoffs/sample.json";
import { fromBeat } from "../../../onboarding/parts/index.ts";
import { startOnboarding } from "../../../onboarding/server.ts";

await startOnboarding(
  {
    name: "Welcome: hockey",
    description: "The three interactive agents, for playtesting.",
    parts: fromBeat("hockey"),
    start: readHandoff(sample),
  },
  import.meta.path,
);
