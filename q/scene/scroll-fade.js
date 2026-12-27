// Every scrolling text block fades at each edge that has more content behind it, so a long line or a long output is never cut without a sign
// (found in an app drive: a long result line stopped dead at the right edge). The fade is a CSS mask driven by data-fade-x / data-fade-y.
/** The blocks that scroll (or clip) text. tests/scroll-fade.test.js checks the scene's CSS: every rule that scrolls is listed here or exempted there with its reason. */
export const FADE_SELECTOR =
  ".code-content,.result-content,.saved-preview,.fork-test-stderr pre,.fork-test-capture-list,.markdown pre,.table-scroll,.context-body,.fork-invite";
const EPS = 1;
/** Which edges of a scroller have more content behind them: '' (fits), 'start', 'end' or 'both', for each axis. */
export function edges(m) {
  const axis = (pos, size, total) =>
    total <= size + EPS
      ? ""
      : pos > EPS
        ? pos + size < total - EPS
          ? "both"
          : "start"
        : "end";
  return {
    x: axis(m.scrollLeft, m.clientWidth, m.scrollWidth),
    y: axis(m.scrollTop, m.clientHeight, m.scrollHeight),
  };
}
export function updateFade(el) {
  const e = edges(el);
  for (const [axis, value] of [
    ["fadeX", e.x],
    ["fadeY", e.y],
  ]) {
    if (value) el.dataset[axis] = value;
    else delete el.dataset[axis];
  }
}
/** Keep every scroller under `root` up to date: on scroll, on content changes and on resize. Returns the refresh function. */
export function watchFades(root) {
  const run = () => {
    for (const el of root.querySelectorAll?.(FADE_SELECTOR) ?? [])
      updateFade(el);
  };
  let queued = false;
  const queue = () => {
    if (queued) return;
    queued = true;
    (globalThis.requestAnimationFrame ?? ((f) => setTimeout(f, 16)))(() => {
      queued = false;
      run();
    });
  };
  root.addEventListener?.(
    "scroll",
    (event) => {
      const t = event.target;
      if (t?.matches?.(FADE_SELECTOR)) updateFade(t);
    },
    true,
  );
  if (globalThis.MutationObserver !== undefined)
    new MutationObserver(queue).observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  globalThis.addEventListener?.("resize", queue);
  queue();
  return run;
}
