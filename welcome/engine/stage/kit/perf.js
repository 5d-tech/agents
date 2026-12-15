// A frame meter, for finding lag on a real machine (headless Chrome draws in
// software and can't show what a Mac's GPU does). Option+P (Alt+P) shows it
// over the stage; again hides it. It's off otherwise and costs nothing.
//
// It shows the frame rate, the share of slow frames (over 20 ms) and the
// worst, and how long each animation's frame takes on the main thread
// (requestAnimationFrame callbacks, by function name, in ms a frame):
// world's waves, the presence, the playfield, the globe…
//
//   Perf.show(on)   Perf.report()   the numbers, as an object
(() => {
  let on = false;
  let box = null;
  const cost = new Map(); // name → ms over the window
  let frames = [];
  let last = 0;
  const raf = window.requestAnimationFrame.bind(window);

  // Each callback timed by its name while the meter is on.
  window.requestAnimationFrame = (fn) =>
    raf((t) => {
      if (!on) return fn(t);
      const t0 = performance.now();
      try {
        fn(t);
      } finally {
        const k = fn.name || "anonymous";
        cost.set(k, (cost.get(k) ?? 0) + performance.now() - t0);
      }
    });

  function tick(t) {
    if (!on) return;
    if (last) frames.push(t - last);
    last = t;
    raf(tick);
  }

  function report() {
    const n = frames.length || 1;
    const total = frames.reduce((a, b) => a + b, 0) || 1;
    const per = [...cost.entries()]
      .map(([k, v]) => [k, v / n])
      .sort((a, b) => b[1] - a[1]);
    return {
      fps: Math.round((1000 * n) / total),
      slow: Math.round((100 * frames.filter((f) => f > 20).length) / n),
      worst: Math.round(Math.max(0, ...frames)),
      dpr: devicePixelRatio,
      callbacks: Object.fromEntries(
        per.slice(0, 8).map(([k, v]) => [k, Math.round(v * 100) / 100]),
      ),
    };
  }

  function paint() {
    if (!on || !box) return;
    const r = report();
    box.textContent =
      `${r.fps} fps · ${r.slow}% slow · worst ${r.worst} ms · dpr ${r.dpr}\n` +
      Object.entries(r.callbacks)
        .map(([k, v]) => `${k.padEnd(14)} ${v.toFixed(2)} ms`)
        .join("\n");
    // A rolling window of about two seconds.
    if (frames.length > 120) {
      frames = frames.slice(-60);
      for (const k of cost.keys()) cost.set(k, (cost.get(k) ?? 0) / 2);
    }
    setTimeout(paint, 500);
  }

  function show(v) {
    on = v;
    if (on) {
      box = document.createElement("pre");
      box.style.cssText =
        "position:fixed;left:8px;top:8px;z-index:99;margin:0;padding:8px 10px;border-radius:8px;background:rgba(0,0,0,.72);color:#cfe;font:11px/1.4 ui-monospace,monospace;pointer-events:none;white-space:pre";
      document.body.append(box);
      frames = [];
      cost.clear();
      last = 0;
      raf(tick);
      setTimeout(paint, 500);
    } else {
      box?.remove();
      box = null;
    }
  }

  addEventListener("keydown", (e) => {
    if (e.altKey && e.code === "KeyP") {
      e.preventDefault();
      show(!on);
    }
  });
  window.Perf = { show, report };
})();
