// What the run says about itself: the `pic://info/v3` resource on the runtime's
// MCP endpoint (axe/specs/RuntimeMCP.md), read the way @5d-tech/agent-core's
// readPicInfo does. We only need one fact: whether the drawing model (the
// `default` alias) can see images. When it can, one model draws and looks
// (it is shown the board each pass); when not, the `vision` alias looks.
//
// The answer can change between turns (a host may switch an alias's model),
// so it is read at every turn start. The drawing starts on the last answer, so
// the first stroke never waits on it; the look, seconds later, uses the fresh one.

import { type RuntimeAccess, readPicInfo } from "@5d-tech/agent-core";

export { type RuntimeAccess, runtimeAccessFrom } from "@5d-tech/agent-core";

export interface AliasInfo {
  id?: string;
  available: boolean;
  capabilities: string[];
}

/** Read pinned model aliases through the SDK, including the legacy fallback. */
export async function readModelAliases(
  access: RuntimeAccess,
  signal: AbortSignal,
  fetcher: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<Record<string, AliasInfo>> {
  const { models } = await readPicInfo(access, signal, fetcher);
  const out: Record<string, AliasInfo> = {};
  for (const [alias, { id, available, capabilities }] of Object.entries(models))
    out[alias] = { id, available, capabilities };
  return out;
}

/** This turn's answer: `now` (the last one, at once) and `fresh` (this turn's read). */
export interface Sees {
  now: boolean;
  fresh: Promise<boolean>;
}

/**
 * Whether the drawing model can see, asked once per turn. Without a runtime
 * (a developer's machine) the answer is `fallback`.
 */
export function drawerSeesFrom(
  access: RuntimeAccess | undefined,
  fallback: boolean,
  log: (line: string) => void = console.log,
) {
  let last = fallback;
  return (signal: AbortSignal): Sees => {
    if (!access) return { now: fallback, fresh: Promise.resolve(fallback) };
    const now = last;
    const fresh = readModelAliases(
      access,
      AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    )
      .then((aliases) => {
        const sees = aliases.default?.capabilities.includes("vision") ?? false;
        if (sees !== last)
          log(
            `[runtime] drawing model ${aliases.default?.id ?? "?"} ${sees ? "sees: one model draws and looks" : "is text-only: the vision alias looks"}`,
          );
        last = sees;
        return sees;
      })
      .catch((error) => {
        log(
          `[runtime] pic://info/v3 unreadable (${error instanceof Error ? error.message : String(error)}); keeping the last answer`,
        );
        return last;
      });
    return { now, fresh };
  };
}
