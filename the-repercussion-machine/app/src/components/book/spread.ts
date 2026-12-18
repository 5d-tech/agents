// Which spread (a pair of facing pages) shows a 1-based page number. Shared by
// OpenBook's first render and its `goTo` handle method, so "page 5 of 6" means
// the same spread in both. Kept free of React so a plain bun test can run it.

/** The 0-based spread that holds `page` in a book of `pageCount` pages, clamped to the book. */
export function spreadFor(page: number, pageCount: number): number {
  const last = Math.max(0, Math.ceil(pageCount / 2) - 1);
  return Math.max(0, Math.min(Math.floor((page - 1) / 2), last));
}

/** What an `open` book does with a page: see `goToAction`. */
export type BookPhase = "opening" | "open" | "closing";

/** What `goTo` does: start there, flip now, wait for the turn, or tell the caller to reopen. */
export type GoToAction = "start" | "flip" | "queue" | "reopen";

/**
 * The decision behind OpenBook's `goTo`. An opening book starts on the page.
 * An open book flips to it, or, while a page turn runs, keeps the target to go
 * there when the turn ends. A closing book cannot show it: the caller must
 * reopen the book at that page.
 */
export function goToAction(phase: BookPhase, turning: boolean): GoToAction {
  if (phase === "opening") return "start";
  if (phase === "closing") return "reopen";
  return turning ? "queue" : "flip";
}

/**
 * The target of a queued `goTo`: the latest one wins. `undefined` means none
 * is waiting. A target equal to the spread already shown needs no flip.
 */
export function queuedSpread(
  queued: number | undefined,
  shown: number,
): number | undefined {
  return queued === undefined || queued === shown ? undefined : queued;
}
