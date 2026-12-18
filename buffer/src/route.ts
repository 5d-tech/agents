// Picks the model for each request the person makes (Cmd-Enter, the
// minibuffer, a mode's agent.ask), so small things are fast:
//   - "@max" in the request runs it on the strongest model (`max`), and
//     "@fast" on the quick one (`fast`); the tag is taken out of the text;
//   - otherwise Jev, the decision model (the `router` alias), says whether
//     it is small (an answer, an edit, a lookup) or big (a mode to write, a
//     plan); small, when Jev is sure, goes to `fast`;
//   - anything else goes to `default`: Jev unsure, slow, failing, or not
//     served.
// The aliases are in agent.json.

import type { Loop, Questions } from "@5d-tech/scene-loop";

/** The model aliases a request can run on (agent.json). */
export const MODELS = {
  fast: "fast",
  default: "default",
  max: "max",
} as const;
export type Model = (typeof MODELS)[keyof typeof MODELS];

/** The `systemone` alias that routes (agent.json). */
export const ROUTER = "router";

/** How sure Jev must be that a request is small before it goes to `fast`. */
export const SURE = 0.7;

/** How long a request waits for Jev before it goes to `default`. Jev's
 * answer holds the event loop, so the wait is short. */
export const ROUTE_WAIT_MS = 1_500;

/** The one question Jev answers about a request. */
const ROUTE = {
  size: {
    type: "choice",
    instructions:
      "The person asks a coding agent that works in a project and shares Vim buffers with them. How much work is the request?",
    criteria: {
      small:
        "Small: answer a question, look something up, write or fix a few lines, tick or add an item, change a word, summarize a paragraph.",
      big: "Big: investigate a codebase, implement or debug a feature, review changes across files, write tests, or plan work in several steps.",
    },
  },
} as const satisfies Questions;

/** A tag in the text that names the model: "@max" or "@fast", alone. */
const TAG = /(^|\s)@(max|fast)(?=\s|$|[.,!?])/iu;

/** Where a request goes, and why, for the scene to show. */
export type Route = { model: Model; why: string; text: string };

/** The model a tag in `text` asks for, and the text without the tag. */
export function tagged(
  text: string,
): { model: Model; text: string } | undefined {
  const found = TAG.exec(text);
  if (found === null) return undefined;
  const model = found[2]?.toLowerCase() === "max" ? MODELS.max : MODELS.fast;
  const rest = `${text.slice(0, found.index)}${found[1] ?? ""}${text.slice(found.index + found[0].length)}`;
  const cleaned = rest.replace(/[ \t]{2,}/gu, " ").replace(/ ([.,!?])/gu, "$1");
  return { model, text: cleaned.trim() };
}

/** Where `request` goes: its tag, else Jev, else `default`. `context` is
 * what Jev reads besides the request (the buffer it is about). */
export async function route<A, S>(
  loop: Pick<Loop<A, S>, "decide">,
  request: string,
  context: string,
): Promise<Route> {
  const tag = tagged(request);
  if (tag !== undefined) return { ...tag, why: `@${tag.model}` };
  const answer = await Promise.race([
    loop
      .decide(ROUTER, `${context}\nRequest: ${request}`, ROUTE)
      .then((answers) => answers.size)
      .catch(() => undefined),
    new Promise<undefined>((resolve) =>
      setTimeout(() => resolve(undefined), ROUTE_WAIT_MS),
    ),
  ]);
  if (answer === undefined)
    return { model: MODELS.default, why: "no router", text: request };
  const small = answer.probabilities.small ?? 0;
  const why = `router: small ${Math.round(small * 100)}%`;
  return small >= SURE
    ? { model: MODELS.fast, why, text: request }
    : { model: MODELS.default, why, text: request };
}
