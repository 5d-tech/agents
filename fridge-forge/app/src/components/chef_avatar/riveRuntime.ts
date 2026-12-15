// Rive's runtime (2.3 MB of wasm) is the scene's largest download. A scene
// host gzips text but not wasm, so the harness publishes it gzipped (0.9 MB)
// as a session file the scene may read, and the scene unpacks it here and
// hands Rive the bytes. Rive never fetches a runtime itself.

import { RuntimeLoader } from "@rive-app/react-webgl2";
import { useEffect, useState } from "react";

/** The session file the harness publishes (fridge-forge.ts, RIVE_RUNTIME). */
const RUNTIME_GZ = "files/kitchen/rive.wasm.gz";
const TRIES = 4;
const RETRY_MS = 400;

// No CDN fallback: scene sandboxes block remote requests anyway.
RuntimeLoader.setWasmFallbackUrl(null);

async function fetchRuntime(): Promise<ArrayBuffer> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(RUNTIME_GZ).catch(() => undefined);
    if (response?.ok && response.body)
      return new Response(
        response.body.pipeThrough(new DecompressionStream("gzip")),
      ).arrayBuffer();
    // A host can be a moment behind the file's announcement; try again.
    if (attempt === TRIES)
      throw new Error(`Rive runtime: ${response?.status ?? "no response"}`);
    await new Promise((done) => setTimeout(done, RETRY_MS * attempt));
  }
}

let loading: Promise<void> | undefined;

/** Fetches, unpacks and compiles the runtime, once it works. A failed load
 * is logged and forgotten, so the next call starts again. */
export function loadRiveRuntime(): Promise<void> {
  if (loading) return loading;
  const attempt = fetchRuntime().then((wasm) => {
    RuntimeLoader.setWasmBinary(wasm);
    return RuntimeLoader.awaitInstance().then(() => undefined);
  });
  loading = attempt;
  attempt.catch(console.error);
  attempt.then(
    () => {},
    () => {
      if (loading === attempt) loading = undefined;
    },
  );
  return attempt;
}

// Start now, alongside the kitchen picture, not when she first renders.
loadRiveRuntime().catch(() => {}); // logged above; useRiveRuntime retries

/** How long the hook waits before loading again after a failed load. */
const RELOAD_MS = 3000;

/** True once Rive can draw. Until then, nothing may call useRive. A failed
 * load is tried again every few seconds while she is on screen. */
export function useRiveRuntime(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      loadRiveRuntime().then(
        () => live && setReady(true),
        () => {
          if (live) timer = setTimeout(load, RELOAD_MS);
        },
      );
    load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);
  return ready;
}
