// Welcome: the whole onboarding, Agency's chat then the scene. No test code
// here or anywhere it imports: the test agents are other folders.
import { EMPTY_HANDOFF } from "../../../onboarding/handoff.ts";
import { ARC } from "../../../onboarding/parts/index.ts";
import { startOnboarding } from "../../../onboarding/server.ts";

await startOnboarding(
  {
    name: "Welcome",
    description: "A first look at Agency.",
    parts: ARC,
    start: EMPTY_HANDOFF,
  },
  import.meta.path,
);
