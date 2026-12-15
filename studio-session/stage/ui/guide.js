// Three ways the studio points people at what matters:
//  - a glow on a row or lever the harness just added or changed (no model);
//  - a coach mark: a speech bubble and spotlight on one thing (`cue` op);
//  - a "Hear this" loop over a range of bars (`listen` op).
// `cue` and `listen` are live only: a replayed log shows neither.
(() => {
  const S = window.S;
  const h = S.h;
  const $ = (s) => document.querySelector(s);
  const STEPS = 16;
  const arrange = $("#arrange");
  const byData = (attr, value) =>
    [...document.querySelectorAll(`[data-${attr}]`)].find(
      (e) => e.dataset[attr] === value,
    );

  // Scrolls an element's row into the arrangement's visible part, below the ruler.
  function reveal(el) {
    if (!el) return;
    const r = el.getBoundingClientRect();
    const a = arrange.getBoundingClientRect();
    const top = a.top + $("#ruler").offsetHeight;
    if (r.top < top) arrange.scrollTop -= top - r.top + 12;
    else if (r.bottom > a.bottom) arrange.scrollTop += r.bottom - a.bottom + 12;
  }

  // ── Glow ──
  const GLOW_MS = 2500;
  const glowing = new Map(); // "t:<track>" or "l:<track>:<kind>" → { tag, since }
  let scrollTo = null;
  S.glow = (items) => {
    // An effect the agent just set shows: its instrument expands.
    const lever = items.find((g) => g.lever);
    if (lever) S.expand?.(lever.lever.split(":")[0]);
    for (const g of items) {
      const key = g.lever ? `l:${g.lever}` : `t:${g.track}`;
      const prev = glowing.get(key);
      const since = Date.now();
      glowing.set(key, { tag: prev?.tag === "new" ? "new" : g.tag, since });
      setTimeout(() => {
        if (glowing.get(key)?.since === since) {
          glowing.delete(key);
          S.render();
        }
      }, GLOW_MS);
    }
    scrollTo = items[0].lever ? `l:${items[0].lever}` : `t:${items[0].track}`;
    S.render();
  };
  function drawGlow() {
    arrange.style.setProperty("--glow", S.beat.persona?.color || "");
    for (const [key, g] of glowing) {
      // A phone has no effect rows: an effect glows on its track.
      const el = key.startsWith("l:")
        ? byData("lever", key.slice(2)) ||
          (S.phone ? byData("track", key.slice(2).split(":")[0]) : null)
        : byData("track", key.slice(2));
      if (!el) continue;
      const age = -(Date.now() - g.since);
      el.classList.add("glow");
      el.style.setProperty("--age", `${age}ms`);
      el.querySelector(".head")?.append(
        h("span", {
          class: "tag",
          text: g.tag,
          style: { "--age": `${age}ms` },
        }),
      );
      if (scrollTo === key) {
        scrollTo = null;
        reveal(el);
      }
    }
  }

  // ── Coach marks ──
  const CONTROLS = {
    play: "#play",
    metronome: "#metro",
    tempo: ".tempo",
    editor: ".editor .ed-stage",
  };
  // Where the target is on screen now, or null when it is gone.
  function rectOf(target) {
    let el = null;
    if (target.track)
      el = byData("track", target.track)?.querySelector(".head");
    // A phone shows effects in the track's panel: point at the track.
    else if (target.lever)
      el = (
        byData("lever", `${target.lever.track}:${target.lever.kind}`) ||
        (S.phone ? byData("track", target.lever.track) : null)
      )?.querySelector(".head");
    // On a phone the metronome, tempo and bars are in the ⋯ menu.
    else if (S.phone && ["metronome", "tempo", "bars"].includes(target.control))
      el = $("#more");
    else if (target.control === "bars") el = $(".plus-bar");
    else if (target.control) el = $(CONTROLS[target.control]);
    else if (target.bars) {
      const spans = [...document.querySelectorAll("#ruler .bar-no")].slice(
        target.bars[0] - 1,
        target.bars[1],
      );
      if (!spans.length) return null;
      const a = spans[0].getBoundingClientRect();
      const b = spans[spans.length - 1].getBoundingClientRect();
      return {
        left: a.left,
        top: a.top,
        right: b.right,
        bottom: a.bottom,
        width: b.right - a.left,
        height: a.height,
      };
    }
    return el ? el.getBoundingClientRect() : null;
  }

  // A coach mark is open (dimmed, with its bubble) or minimized to a small dot
  // pinned at the target; clicking the dot opens it again.
  let coach = null; // { target, spot, bubble, dot, open, timer }
  function endCoach() {
    if (!coach) return;
    clearTimeout(coach.timer);
    coach.spot.remove();
    coach.bubble.remove();
    coach.dot.remove();
    document.removeEventListener("pointerdown", onPointer, true);
    document.removeEventListener("keydown", onKey, true);
    coach = null;
  }
  function minimizeCoach() {
    if (!coach?.open) return;
    coach.open = false;
    clearTimeout(coach.timer);
    // The dot stays for about a minute, or until the target is used.
    coach.timer = setTimeout(endCoach, 60000);
    placeCoach();
  }
  function openCoach() {
    if (!coach || coach.open) return;
    coach.open = true;
    clearTimeout(coach.timer);
    coach.timer = setTimeout(minimizeCoach, 12000);
    placeCoach();
  }
  // Any press, anywhere, minimizes an open mark (and still reaches what was
  // pressed: this only watches). A press on the target ends a minimized one.
  function onPointer(e) {
    if (!coach) return;
    if (coach.open) return minimizeCoach();
    if (e.target === coach.dot) return;
    const r = rectOf(coach.target);
    if (
      r &&
      e.clientX >= r.left &&
      e.clientX <= r.right &&
      e.clientY >= r.top &&
      e.clientY <= r.bottom
    )
      endCoach();
  }
  function onKey(e) {
    if (e.key === "Escape") minimizeCoach();
  }
  // Puts the spotlight on the target and the bubble beside it, on the side
  // with room, never past the window's edge.
  function placeCoach() {
    if (!coach) return;
    const r = rectOf(coach.target);
    if (!r) return endCoach();
    const { spot, bubble, dot } = coach;
    spot.hidden = bubble.hidden = !coach.open;
    dot.hidden = coach.open;
    if (!coach.open) {
      // A small dot on the target's top-right corner, kept on screen.
      dot.style.left = `${Math.max(4, Math.min(innerWidth - 16, r.right - 5))}px`;
      dot.style.top = `${Math.max(4, Math.min(S.viewBottom() - 16, r.top - 5))}px`;
      return;
    }
    const GAP = 14;
    const M = 12;
    const PAD = 6;
    Object.assign(spot.style, {
      left: `${r.left - PAD}px`,
      top: `${r.top - PAD}px`,
      width: `${r.width + 2 * PAD}px`,
      height: `${r.height + 2 * PAD}px`,
    });
    const b = bubble.getBoundingClientRect();
    const vw = innerWidth;
    const vh = S.viewBottom();
    const cx = (r.left + r.right) / 2;
    const cy = (r.top + r.bottom) / 2;
    const clampX = (x) => Math.max(M, Math.min(vw - M - b.width, x));
    const clampY = (y) => Math.max(M, Math.min(vh - M - b.height, y));
    const fits = {
      below: r.bottom + PAD + GAP + b.height <= vh - M,
      above: r.top - PAD - GAP - b.height >= M,
      right: r.right + PAD + GAP + b.width <= vw - M,
      left: r.left - PAD - GAP - b.width >= M,
    };
    const side =
      ["below", "above", "right", "left"].find((s) => fits[s]) || "below";
    let x;
    let y;
    if (side === "below" || side === "above") {
      x = clampX(cx - b.width / 2);
      y =
        side === "below" ? r.bottom + PAD + GAP : r.top - PAD - GAP - b.height;
    } else {
      y = clampY(cy - b.height / 2);
      x = side === "right" ? r.right + PAD + GAP : r.left - PAD - GAP - b.width;
    }
    y = clampY(y);
    bubble.dataset.side = side;
    bubble.style.left = `${x}px`;
    bubble.style.top = `${y}px`;
    // The arrow points at the target's centre, kept inside the bubble.
    const along = side === "below" || side === "above" ? cx - x : cy - y;
    const len = side === "below" || side === "above" ? b.width : b.height;
    bubble.style.setProperty(
      "--arrow",
      `${Math.max(16, Math.min(len - 16, along))}px`,
    );
  }
  function showCoach(target, text) {
    endCoach();
    const spot = h("div", { class: "coach-spot" });
    const bubble = h(
      "div",
      { class: "coach-bubble", role: "status" },
      h("span", { text }),
      h("i", { class: "arrow" }),
    );
    const dot = h("button", {
      type: "button",
      class: "coach-dot",
      title: "Show the tip",
      "aria-label": "Show the tip",
      hidden: true,
      onclick: openCoach,
    });
    document.body.append(spot, bubble, dot);
    coach = {
      target,
      spot,
      bubble,
      dot,
      open: true,
      timer: setTimeout(minimizeCoach, 12000),
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    // Bring the target into view, then place the bubble.
    if (target.bars) {
      const cs = getComputedStyle(arrange);
      const barW = parseFloat(cs.getPropertyValue("--bar-w"));
      const x =
        parseFloat(cs.getPropertyValue("--header-w")) +
        (target.bars[0] - 1) * barW;
      arrange.scrollLeft = Math.max(0, x - 2 * barW);
    } else if (target.control === "editor") {
      reveal($(".editor"));
    } else if (target.track || target.lever) {
      reveal(
        target.track
          ? byData("track", target.track)
          : byData("lever", `${target.lever.track}:${target.lever.kind}`) ||
              (S.phone ? byData("track", target.lever.track) : null),
      );
    }
    requestAnimationFrame(placeCoach);
  }
  S.OPS.cue = (op, replay) => {
    if (replay || !op.target || op.text == null) return;
    showCoach(op.target, op.text);
  };
  arrange.addEventListener("scroll", placeCoach);
  addEventListener("resize", placeCoach);

  // ── "Hear this" loops ──
  let listen = null; // { from, to, label, sig }
  // The part of the song in these bars, to notice when it changes.
  const sig = (from, to) =>
    JSON.stringify(
      S.beat.tracks.map((t) => [
        t.id,
        t.hits.filter((x) => x.at >= (from - 1) * STEPS && x.at < to * STEPS),
        t.notes.filter((x) => x.at >= (from - 1) * STEPS && x.at < to * STEPS),
      ]),
    );
  function endLoop() {
    if (!S.listening) return;
    S.listening = false;
    S.engine().stop();
    S.stopPlayhead();
  }
  function clearListen() {
    endLoop();
    listen = null;
    S.render();
  }
  async function hear() {
    const E = S.engine();
    if (S.listening && E.isPlaying()) {
      endLoop();
    } else {
      await E.start();
      E.setBeat(S.beat);
      E.play((listen.from - 1) * STEPS, listen.to * STEPS);
      S.listening = true;
    }
    S.syncTransport();
  }
  S.OPS.listen = (op, replay) => {
    if (replay) return;
    const from = Math.round(Number(op.from));
    const to = Math.round(Number(op.to));
    if (!(from >= 1 && to >= from && to <= S.beat.bars)) return;
    endLoop();
    listen = {
      from,
      to,
      label: String(op.label || "this"),
      sig: sig(from, to),
    };
    S.render();
    S.syncTransport();
  };
  const chipLabel = () =>
    `${S.listening && S.engine().isPlaying() ? "■ Stop" : "▶ Hear this"}: ${listen.label}`;
  function drawListen() {
    if (!listen) return;
    if (listen.to > S.beat.bars || sig(listen.from, listen.to) !== listen.sig) {
      listen = null;
      endLoop();
      return;
    }
    document.querySelectorAll("#ruler .bar-no").forEach((el, i) => {
      el.classList.toggle("listen", i + 1 >= listen.from && i + 1 <= listen.to);
    });
    $("#ruler").append(
      h(
        "div",
        { class: "listen-chip" },
        h("button", {
          type: "button",
          class: "mini-btn hear",
          text: chipLabel(),
          onclick: hear,
        }),
        h("button", {
          type: "button",
          class: "mini-btn",
          text: "✕",
          title: "Dismiss",
          "aria-label": "Dismiss",
          onclick: clearListen,
        }),
      ),
    );
    $("#tracks").append(
      h("div", {
        class: "listen-band",
        style: {
          "--from": listen.from - 1,
          "--len": listen.to - listen.from + 1,
        },
      }),
    );
  }

  const syncTransport = S.syncTransport;
  S.syncTransport = () => {
    syncTransport?.();
    if (S.listening && !S.engine().isPlaying()) S.listening = false;
    const btn = $(".listen-chip .hear");
    if (btn && listen) btn.textContent = chipLabel();
  };

  S.afterDraw = () => {
    drawGlow();
    drawListen();
    placeCoach();
  };
  S.afterDraw();
})();
