// The page's own scripts and styles, packed by the build (build-stage.ts)
// into one compressed block, and unpacked here, at the top of <head>, as
// the page parses: the styles go in at once, and each script runs where its
// <script> was (`__scenePack(i)`), in the same order and at the same moment
// as if it were written out. Synchronous on purpose: the host hands events
// only to handlers that are already registered.
import { inflateSync } from "fflate";

const el = document.getElementById("scene-pack");
const text = atob(el.textContent.trim());
const bytes = new Uint8Array(text.length);
for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
const pack = JSON.parse(new TextDecoder().decode(inflateSync(bytes)));
el.remove();

const style = document.createElement("style");
style.textContent = pack.css;
document.currentScript.after(style);

window.__scenePack = (i) => {
  const s = document.createElement("script");
  s.textContent = pack.js[i];
  pack.js[i] = "";
  document.currentScript.after(s);
};
