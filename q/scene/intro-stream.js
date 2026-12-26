// Decorative reveal of fixed intro copy, not a model request. Preserve progress across redraws.
const pending = new WeakMap();
export function stopIntro(root) {
  const cancel = pending.get(root);
  if (cancel) cancel();
  pending.delete(root);
}
export function streamIntro(root, intro, state) {
  const win = root.ownerDocument.defaultView;
  if (
    win.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    state.introFinished
  ) {
    intro.dataset.streaming = "false";
    return;
  }
  state.introStarted ??= win.performance.now();
  const walker = root.ownerDocument.createTreeWalker(
    intro,
    win.NodeFilter.SHOW_TEXT,
  );
  const parts = [];
  for (let text = walker.nextNode(); text; text = walker.nextNode())
    parts.push({ node: text, text: text.textContent });
  const total = parts.reduce((sum, p) => sum + p.text.length, 0);
  let frame;
  const step = () => {
    if (!intro.isConnected) return;
    let remaining = Math.min(
      total,
      Math.floor((win.performance.now() - state.introStarted) * 0.12),
    );
    for (const part of parts) {
      const shown = part.text.slice(0, remaining);
      if (part.node.textContent !== shown) part.node.textContent = shown;
      remaining = Math.max(0, remaining - part.text.length);
    }
    const finished = win.performance.now() - state.introStarted >= total / 0.12;
    intro.dataset.streaming = String(!finished);
    if (finished) {
      state.introFinished = true;
      pending.delete(root);
    } else frame = win.requestAnimationFrame(step);
  };
  pending.set(root, () => win.cancelAnimationFrame(frame));
  step();
}
