// The artist's own studio palette, made on the `design` model (models.ts) in
// the background once the persona is set. It is a variation on the era theme
// (stage/themes.css), checked by `cleanLook` in beat.ts for valid colours and
// readable text, and applied as a `setLook` op at the start of the next turn
// (studio.ts), since a finished job can only reach the studio inside one.

import { cleanLook, LOOK_TOKENS, type Look, type Theme } from "./beat.ts";
import type { Models } from "./models.ts";

const LOOK_TOOL = {
  name: "look",
  description: "The palette.",
  parameters: {
    type: "object",
    properties: Object.fromEntries(
      LOOK_TOKENS.map((k) => [k, { type: "string", description: "#rrggbb" }]),
    ),
    required: [...LOOK_TOKENS],
  },
};

const SYSTEM = `You design the colour palette of a small music studio app so it feels like a particular artist's world: their album art, stage and era. Stay a variation on the era theme you're given, not a rainbow.
Tokens: bg (page), panel and panel-2 (raised surfaces, a step away from bg), ink (headings), body (text), muted (secondary text), accent (buttons, highlights), drums (the first track's colour; others are hue-rotated from it), bubble-me (the person's chat bubble, ink text on it), bubble-them (the artist's chat bubble, white text on it).
Match the era theme's lightness: it is given as light or dark. A light theme keeps a light bg with dark ink; a dark theme keeps a dark bg with light ink.
Rules: every value #rrggbb. Text must be easy to read: ink on bg at least 7:1 contrast, ink on panel and panel-2 4.5:1, body and muted on both bg and panel 4.5:1, white on bubble-them 4.5:1, ink on bubble-me 4.5:1, and the accent must carry white or near-black text at 4.5:1. When in doubt, more contrast. Never use a brand's or label's logo colours as an imitation of their identity; evoke the mood instead.`;

/** The era themes with a light background (stage/themes.css). */
const LIGHT_THEMES = new Set<Theme>(["y2k-2000s", "modern-2020s", "classical"]);

/** One chat's palette job: its artist and era (`key`), the answer once it
 * has finished (`look`), and whether it was applied. */
type Job = {
  key: string;
  theme: Theme;
  done: Promise<Look | null>;
  look?: Look | null;
  applied: boolean;
};

/** Each chat's palette job, applied once. */
export class Design {
  private jobs = new Map<string, Job>();

  constructor(private models: Models) {}

  /** Starts a palette for this artist and era, unless one is running. */
  start(
    sessionId: string,
    artist: string,
    theme: Theme,
    color: string | undefined,
  ): void {
    const key = `${artist}|${theme}`;
    if (this.jobs.get(sessionId)?.key === key) return;
    const user = `Artist: ${artist}\nEra theme: ${theme} (${LIGHT_THEMES.has(theme) ? "light" : "dark"})\nPersona accent colour: ${color ?? "(none)"}`;
    const job: Job = {
      key,
      theme,
      applied: false,
      done: this.models
        .ask("design", SYSTEM, user, LOOK_TOOL, { timeoutMs: 25_000 })
        .then((a) => {
          const look = cleanLook(a);
          if (!look)
            console.warn(
              `the-studio: the ${artist} palette was refused (bad colours or contrast)`,
            );
          return look;
        })
        .catch((e) => {
          console.warn(
            `the-studio: the ${artist} palette failed: ${e instanceof Error ? e.message : e}`,
          );
          return null;
        }),
    };
    job.done.then((l) => (job.look = l));
    this.jobs.set(sessionId, job);
  }

  /** Waits up to `ms` for this chat's palette, then takes it like `take`. */
  async wait(
    sessionId: string,
    theme: Theme,
    ms: number,
  ): Promise<Look | null> {
    const job = this.jobs.get(sessionId);
    if (!job) return null;
    await Promise.race([job.done, Bun.sleep(ms)]);
    return this.take(sessionId, theme);
  }

  /** The finished palette not yet applied, for a beat still on its theme. */
  take(sessionId: string, theme: Theme): Look | null {
    const job = this.jobs.get(sessionId);
    if (!job || job.applied || !job.look || job.theme !== theme) return null;
    job.applied = true;
    return job.look;
  }

  /** Drops chats that are no longer open. */
  keepOnly(live: ReadonlySet<string>): void {
    for (const id of this.jobs.keys()) if (!live.has(id)) this.jobs.delete(id);
  }
}
