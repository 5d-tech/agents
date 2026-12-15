// The onboarding's parts, in the order of the arc. Agents pick a slice.

import { chat } from "./1-chat/part.ts";
import { type Start, scenePart } from "./2-scene/part.ts";

export const PARTS = { chat, scene: scenePart } as const;

/** The whole arc: Agency's chat, then the scene. */
export const ARC = [chat, scenePart()] as const;

/** The scene alone, from a later beat (a test agent). */
export const fromBeat = (start: Start) => [scenePart(start)] as const;
