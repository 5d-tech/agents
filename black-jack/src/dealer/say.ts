// Picks Delphine's scripted lines for any table's cue timeline. The words
// live in prompts/<game>/dealer-lines.md (format in lines.ts); a line is
// chosen deterministically from the timeline's key, so a replay or a test
// hears the same words. A missing key or placeholder just says nothing.

import type { Channel, SayCue } from "../shared/delphine.ts";
import { type LineLibrary, line } from "./lines.ts";

export class LinePicker {
  readonly library: LineLibrary;
  readonly seedKey: string;
  #count = 0;

  constructor(library: LineLibrary, seedKey: string) {
    this.library = library;
    this.seedKey = seedKey;
  }

  /** The say cue for `key`, or undefined when there is no usable line. */
  say(
    key: string,
    vars: Record<string, string | number> = {},
    channel: Channel = "callout",
    interrupt = false,
  ): SayCue | undefined {
    const picked = line(this.library, key, `${this.seedKey}#${this.#count}`, {
      name: "Delphine",
      ...vars,
    });
    if (!picked) return undefined;
    this.#count += 1;
    const cue: SayCue = {
      k: "say",
      id: `${this.seedKey}:${this.#count}`,
      text: picked.text.charAt(0).toUpperCase() + picked.text.slice(1),
      emotion: picked.emotion,
      gesture: picked.gesture,
      channel,
    };
    if (interrupt) cue.interrupt = true;
    return cue;
  }
}
