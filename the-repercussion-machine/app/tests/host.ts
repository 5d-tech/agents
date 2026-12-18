// Serves the built scene (the study-scene skill's assets/scene/index.html)
// the way a host runs it: on a separate origin, with the SDK's bootstrap and
// scene CSP, in an iframe that may only run scripts. The host page runs a
// script that plays the agent's side of the bridge.
import { readFileSync } from "node:fs";
import {
  buildSceneDocument,
  SCENE_DOCUMENT_CSP,
  SCENE_IFRAME_ALLOW,
  SCENE_IFRAME_SANDBOX,
} from "@portal-protocol/core/v1";

export const CHROME =
  process.env.CHROME ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** The host page's helpers, before the caller's own script. */
const HOST_PRELUDE = `
const frame = document.querySelector("iframe");
const log = (window.__log = []);
const generation = "g1";
let seq = 0;
let port;
let cue = 0;
const post = (m) => port.postMessage({ v: 1, generation, ...m });
const status = (busy) => post({ type: "status", mode: "live", busy, visible: true });
const custom = (name, data, replay) =>
  post({ type: "event", replay, event: { sequence: ++seq, payload: { type: "custom", sceneId: "s1", name, data } } });
const cues = (list, replay = false) => custom("study.cue", { id: "cue-" + ++cue, cues: list }, replay);
`;

export interface Host {
  url: string;
  stop: () => void;
}

/** Starts the scene and host servers. `script` runs in the host page. */
export function serveHost(script: string): Host {
  const sceneHtml = readFileSync(
    new URL(
      "../../.agents/skills/study-scene/assets/scene/index.html",
      import.meta.url,
    ),
    "utf8",
  );
  let hostOrigin = "";
  const sceneServer = Bun.serve({
    port: 0,
    fetch: () =>
      new Response(buildSceneDocument(sceneHtml), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": `${SCENE_DOCUMENT_CSP}; frame-ancestors ${hostOrigin}`,
          "x-content-type-options": "nosniff",
        },
      }),
  });
  const sceneOrigin = `http://localhost:${sceneServer.port}`;
  const hostServer = Bun.serve({
    port: 0,
    fetch: () =>
      new Response(
        `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content"><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%;display:block}</style></head><body>` +
          `<iframe sandbox="${SCENE_IFRAME_SANDBOX}" allow="${SCENE_IFRAME_ALLOW}" src="${sceneOrigin}/s/index.html"></iframe>` +
          `<script>${HOST_PRELUDE}${script}</script></body></html>`,
        { headers: { "content-type": "text/html; charset=utf-8" } },
      ),
  });
  hostOrigin = `http://localhost:${hostServer.port}`;
  return {
    url: hostOrigin,
    stop: () => {
      sceneServer.stop();
      hostServer.stop();
    },
  };
}
