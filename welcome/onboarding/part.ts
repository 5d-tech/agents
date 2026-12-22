// What a part of the onboarding is. The director (director.ts) runs parts in
// order; each part only knows its own beats.
//
// Welcome has two parts: the chat, in Agency's own chat, and the scene, one
// installation for everything after it. A part spans turns: it's entered
// once, then gets the scene inputs and the prompts that belong to it until it
// says it's done. It keeps no state between turns: what it needs to remember
// goes in the handoff, and where it waits goes in `beat`. The director
// records both in the log after every step.

import type {
  JsonObject,
  SceneView,
  TurnOutputContext,
} from "@portal-protocol/core/v1";
import type { Op } from "../engine/harness/src/creation.ts";
import type { Outcome } from "../engine/harness/src/stage.ts";
import type { AsideKind } from "./aside.ts";
import type { Handoff } from "./handoff.ts";

export type { Op, Outcome };

/** What a part can do in a turn. */
export type PartIO = {
  ctx: TurnOutputContext;
  /** The scene, once it's installed; undefined before. */
  readonly sceneId: string | undefined;
  /** Installs the one scene now, if it isn't yet, and returns its id. Its
   * bundle's files are published first. */
  installScene(view?: SceneView): Promise<string>;
  /** Lets the opening turn's scene be installed, once something is on
   * screen. Agency shows its loading screen, not the chat, when a scene is
   * on its way and nothing has been said yet; after that, a small "scene is
   * starting" line under the chat. */
  letSceneIn(): void;
  /** Shows the installed scene (it's installed hidden, in Agency's chat
   * view): the part says when. */
  showScene(): void;
  /** Lines in chat and ops for the scene, in order, sent at once. Ops are
   * dropped while there's no scene. */
  send(outcome: Outcome): void;
  /** Waits `ms` at the agent's pace (`WELCOME_PACE`). A cancel doesn't cut
   * it short: the welcome plays its lines at their pace whatever is
   * pressed, and the turn ends when they're said. For pacing lines in
   * Agency's own chat, which shows them as they come; the scene paces its
   * own. */
  sleep(ms: number): Promise<void>;
  /** One short line from the model, in Welcome's voice: `task` says what to
   * write, `said` is what the person typed. Undefined if the model fails or
   * is late; the part has its own line then. */
  line(
    task: string,
    said: string,
    opts?: { timeoutMs?: number },
  ): Promise<string | undefined>;
  /** A whole answer from the model (several lines, JSON, …): `task` is its
   * whole system prompt, `input` what it works from. Undefined if the model
   * fails or takes longer than `timeoutMs` (default 20 s). */
  ask(
    task: string,
    input: string,
    opts?: { timeoutMs?: number },
  ): Promise<string | undefined>;
};

/** A part's answer to being entered, to an input or to a prompt. */
export type PartStep = {
  handoff: Handoff;
  /** True when the part is over and the director moves on. */
  done: boolean;
  /** Where the part waits now, in its own names. */
  beat?: string;
};

/** One scene input routed to the current part. */
export type PartInput = { name: string; data: JsonObject };

export type Part = {
  /** Stable id, recorded in the log. */
  id: string;
  /** For people reading logs and test output. */
  title: string;
  /** Where it runs: Agency's own chat, or the one scene. */
  where: "chat" | "scene";
  /** The session folders its scene code reads. The scene declares them as
   * its `fileAccess`, and Agency asks the person before it opens a scene that
   * declares any, so a part asks for none it doesn't need. */
  fileAccess?: readonly string[];
  /** The part begins. `beat` is where to begin, when a test agent starts
   * the part later than its first beat. */
  enter(
    io: PartIO,
    handoff: Handoff,
    beat?: string,
  ): Promise<PartStep> | PartStep;
  /** A scene input while this part is current. Inputs the onboarding owns
   * are named `part.*` (director.ts `isOnboardingInput`). */
  input?(
    io: PartIO,
    input: PartInput,
    handoff: Handoff,
    beat?: string,
  ): Promise<PartStep> | PartStep;
  /** What the person typed, when `takesPrompt` says this beat takes it.
   * Otherwise, until the welcome is over, the director answers with an
   * aside (aside.ts), and after it, what they type goes to the model. */
  prompt?(
    io: PartIO,
    text: string,
    handoff: Handoff,
    beat?: string,
  ): Promise<PartStep> | PartStep;
  /** The beats at which `prompt` takes what they type. */
  takesPrompt?(beat: string | undefined): boolean;
  /** How an aside shows at a beat that doesn't take what they type
   * (aside.ts). Default: "chat" for a part in Agency's chat, "stage" in
   * the scene. */
  asideAt?(beat: string | undefined): AsideKind;
};
