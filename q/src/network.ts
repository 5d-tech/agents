// Fresh host permission metadata only; this helper neither grants nor enforces network access.
import {
  type RuntimeNetwork,
  readRuntimeInfo,
} from "../vendor/axe-kit/runtime-info.ts";
import type { RuntimeAccess } from "../vendor/axe-kit/runtime-tools.ts";

export interface NetworkState {
  internet: boolean | null;
  source: RuntimeNetwork["source"] | null;
  /** Diagnostic only; never an authorization grant. */
  reason?: "metadata_unavailable" | "metadata_request_failed";
}

/** Missing/failed metadata remains unknown, including older or unenforced hosts. */
export async function networkState(
  access: RuntimeAccess,
  signal: AbortSignal,
): Promise<NetworkState> {
  try {
    const info = await readRuntimeInfo(access, signal);
    return info.network
      ? { internet: info.network.internet, source: info.network.source }
      : { internet: null, source: null, reason: "metadata_unavailable" };
  } catch {
    signal.throwIfAborted();
    return { internet: null, source: null, reason: "metadata_request_failed" };
  }
}
