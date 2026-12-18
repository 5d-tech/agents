// The one switch for the phone layout. A desktop browser has a fine pointer,
// so it never matches, however narrow its window: the desktop layout only
// ever renders without `.app-mobile`.
import { useEffect, useSyncExternalStore } from "react";

const PHONE =
  "(pointer: coarse) and (max-width: 760px), (pointer: coarse) and (max-height: 500px)";
const PORTRAIT = "(orientation: portrait)";

export type Mobile = "portrait" | "landscape" | null;

/** The layout the screen calls for now. */
function read(): Mobile {
  if (!("matchMedia" in globalThis) || !matchMedia(PHONE).matches) return null;
  return matchMedia(PORTRAIT).matches ? "portrait" : "landscape";
}

/** Calls `onChange` when the phone test or the orientation changes. */
function subscribe(onChange: () => void) {
  const lists = [matchMedia(PHONE), matchMedia(PORTRAIT)];
  for (const l of lists) l.addEventListener("change", onChange);
  return () => {
    for (const l of lists) l.removeEventListener("change", onChange);
  };
}

/** The phone layout's orientation, or null for the desktop layout. */
export function useMobile(): Mobile {
  const mobile = useSyncExternalStore(subscribe, read);

  // The part of the window not under the keyboard: `--vv-h` and `--vv-top`,
  // for `.app-mobile` to fill.
  //
  // In a host's sandboxed frame, `visualViewport` is the frame's own. It
  // follows the keyboard only when the host shrinks the frame with it (on
  // Chrome for Android, a host page with `interactive-widget=resizes-content`
  // in its viewport meta does). Portal gives a scene no other way to learn
  // the host's visible area, and a sandboxed frame cannot read it, so this
  // follows the frame, which is all a scene can see.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!mobile || !vv) return;
    const root = document.documentElement.style;
    const fit = () => {
      root.setProperty("--vv-h", `${vv.height}px`);
      root.setProperty("--vv-top", `${vv.offsetTop}px`);
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
      root.removeProperty("--vv-h");
      root.removeProperty("--vv-top");
    };
  }, [mobile]);

  return mobile;
}
