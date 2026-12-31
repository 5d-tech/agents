// Which layout the scene is in: "phone" or "wide". The one place that
// decides it, so the two stay apart: whatever is for a phone sits behind
// this, and the wide layout never changes with it.
//
//   E.layout.phone         true in the phone layout
//   E.layout.name          "phone" | "wide", or null before the scene has a size
//   E.layout.keep(what)    the layout stays as it is while something is up that
//                          was laid out for it (by name), until
//   E.layout.free(what)    it's gone: a phone turned, or a window resized,
//                          meanwhile takes effect then
//
// In CSS: `[data-layout="phone"]`, on <html>. In an op: `phone: {…}` has the
// fields that differ on a phone (scene.js), as the agent doesn't know which
// it is.
(() => {
  const E = window.E;
  // A host has its own phone layout under 768 px. From there up it can have a
  // 256 px column beside the scene, so the scene can be as narrow as 512 px on
  // a computer. No phone held upright is that wide.
  const WIDE_FROM = 512;
  const kept = new Set();
  let name = null;
  const decide = () => {
    // A hidden frame has no size: nothing to go by yet.
    if (!innerWidth || (kept.size && name)) return;
    const next = innerWidth < WIDE_FROM ? "phone" : "wide";
    if (next === name) return;
    name = next;
    document.documentElement.dataset.layout = name;
  };
  decide();
  addEventListener("resize", decide);
  E.layout = {
    get name() {
      decide();
      return name;
    },
    get phone() {
      decide();
      return name === "phone";
    },
    keep(what) {
      decide();
      kept.add(what);
    },
    free(what) {
      kept.delete(what);
      decide();
    },
  };
})();
