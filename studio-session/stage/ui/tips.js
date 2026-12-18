// Two kinds of small speech bubbles that keep teaching out of the chat:
//  - a caption on a row: one line the artist wrote when it added or changed
//    the track or an effect (`caption` op), with a "Why?" button that asks
//    the artist to explain (the `why` input). The bubble then stays and
//    shows the artist's answer as it streams in, so the explanation sits
//    next to the part it explains, not only in Agency's chat;
//  - editor tips: the first time a kind of editor opens in a chat, one tip
//    at a time, each shown after the person does the one before.
// Neither dims the studio or blocks a click. Both are live only.
(() => {
  const S = window.S;
  const h = S.h;
  const $ = (s) => document.querySelector(s);
  const arrange = $("#arrange");
  const byData = (attr, value) =>
    [...document.querySelectorAll(`[data-${attr}]`)].find(
      (e) => e.dataset[attr] === value,
    );

  // A bubble beside whatever `rectOf()` finds now, on `side` ("right" or
  // "above"), hidden while that is gone or scrolled out of the arrangement.
  function bubble(cls, rectOf, side, ...content) {
    const el = h(
      "div",
      { class: `tip ${cls}`, role: "status", "data-side": side },
      ...content,
      h("i", { class: "arrow" }),
    );
    document.body.append(el);
    const place = () => {
      const r = rectOf();
      const a = arrange.getBoundingClientRect();
      // On a phone an editor tip sits over the full-screen editor, and a
      // caption on a row waits while the editor or a panel covers the rows.
      const covered = S.phone && $("#overlay").childElementCount > 0;
      let visible;
      if (!r) visible = false;
      else if (S.phone && cls === "editor-tip") visible = covered;
      else if (covered) visible = false;
      else
        visible =
          r.bottom > a.top + $("#ruler").offsetHeight && r.top < a.bottom;
      el.hidden = !visible;
      if (!visible) return;
      const b = el.getBoundingClientRect();
      const M = 12;
      let x;
      let y;
      if (S.phone && cls === "editor-tip") {
        // Along the bottom, clear of the editor's Done and Play.
        el.dataset.side = "pinned";
        x = M;
        y = S.viewBottom() - M - b.height;
      } else if (S.phone && side === "right") {
        // No room beside a 92px name: under the row, or over it near the
        // bottom, with the arrow at the name.
        const below = r.bottom + 12 + b.height <= S.viewBottom() - M;
        el.dataset.side = below ? "below" : "above";
        x = M;
        y = below ? r.bottom + 12 : r.top - b.height - 12;
      } else if (side === "right") {
        x = r.right + 12;
        y = r.top + r.height / 2 - b.height / 2;
      } else {
        x = r.left + 24;
        y = r.top - b.height - 12;
      }
      x = Math.max(M, Math.min(innerWidth - M - b.width, x));
      y = Math.max(M, Math.min(S.viewBottom() - M - b.height, y));
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
    };
    return { el, place, remove: () => el.remove() };
  }
  const close = (onclick) =>
    h("button", {
      type: "button",
      class: "tip-x",
      title: "Close",
      "aria-label": "Close",
      text: "×",
      onclick,
    });

  // ── Captions ──
  let cap = null; // { b, timer }
  function endCaption() {
    if (!cap) return;
    clearTimeout(cap.timer);
    cap.b.remove();
    cap = null;
    why = null;
  }

  // The Why? answer: the caption's bubble keeps its line and shows the
  // answer under it. The agent answers on the side (harness why.ts), with a
  // `why` stage op carrying the `id` this bubble sent; nothing goes to the
  // chat. Live only: a replayed answer has no bubble to land in.
  let why = null; // { id, el }
  let whyIds = 0;
  /** How long a Why? may wait for its answer. */
  const WHY_GIVE_UP_MS = 90000;
  S.OPS.why = (op, replay) => {
    if (replay || !why || op.id !== why.id || op.text == null) return;
    why.el.textContent = op.text;
    why.el.classList.remove("waiting");
    cap?.b.place();
  };
  S.OPS.caption = (op, replay) => {
    if (replay || op.text == null || !op.track) return;
    endCaption();
    // A caption on an effect needs its row: expand the instrument.
    if (op.lever && S.expanded !== op.track) {
      S.expand(op.track);
      S.render();
    }
    const rectOf = () => {
      // A phone has no effect rows: an effect's caption points at its track.
      const row = op.lever
        ? byData("lever", `${op.track}:${op.lever}`) ||
          (S.phone ? byData("track", op.track) : null)
        : byData("track", op.track);
      return row?.querySelector(".head")?.getBoundingClientRect() || null;
    };
    const whyBtn = h("button", {
      type: "button",
      class: "tip-why",
      text: "Why?",
      onclick: () => {
        const id = `why-${Date.now().toString(36)}-${++whyIds}`;
        const question = { id, track: op.track };
        if (op.lever) question.lever = op.lever;
        question.text = op.text;
        S.askWhy(question);
        // The bubble stays until the person closes it or a new caption
        // replaces it: its 30 s timer becomes the answer's give-up timer.
        clearTimeout(cap.timer);
        whyBtn.remove();
        const el = h("p", {
          class: "tip-answer waiting",
          text: `${S.beat.persona?.name || "The artist"} is thinking…`,
        });
        body.append(el);
        b.el.classList.add("answering");
        why = { id, el };
        // A Why? waits behind a turn already running; past this, say so
        // rather than look stuck.
        cap.timer = setTimeout(() => {
          if (why?.id !== id || !el.classList.contains("waiting")) return;
          el.textContent = "No answer came back. Ask me in the chat.";
          el.classList.remove("waiting");
        }, WHY_GIVE_UP_MS);
        b.place();
      },
    });
    const body = h("div", { class: "tip-body" }, h("span", { text: op.text }));
    const b = bubble(
      "caption",
      rectOf,
      "right",
      body,
      h("div", { class: "tip-actions" }, whyBtn, close(endCaption)),
    );
    cap = { b, timer: setTimeout(endCaption, 30000) };
    requestAnimationFrame(b.place);
  };

  // ── Editor tips ──
  // Each tip waits for one action; the editors report actions to S.editorDid.
  const TIPS = {
    "piano roll": {
      anchor: ".editor .roll-grid",
      steps: [
        ["add", "Click an empty spot to drop a note in."],
        ["move", "Nice. Now grab a note and drag it somewhere else."],
        ["resize", "Drag a note's right edge to make it longer or shorter."],
        ["delete", "Click a note, then press Delete to take it out."],
      ],
    },
    "step grid": {
      anchor: ".editor .steps",
      steps: [
        ["add", "Click a square to place a hit. Drag across to place a few."],
        ["shape", "Shift-click a hit to make it harder, softer, or a roll."],
        ["remove", "Click a hit again to take it out."],
      ],
    },
  };
  // A phone has no shift-click, right-click or Delete key (editors.js).
  if (S.phone) {
    TIPS["piano roll"].steps = [
      ["add", "Tap an empty spot to drop a note in."],
      ["move", "Nice. Now drag a note somewhere else."],
      ["resize", "Drag a note's right edge to make it longer or shorter."],
      ["delete", "Press and hold a note to take it out."],
    ];
    TIPS["step grid"].steps = [
      ["add", "Tap a square to place a hit. Drag across to place a few."],
      ["shape", "Press and hold a hit to make it harder, softer, or a roll."],
      ["remove", "Tap a hit again to take it out."],
    ];
  }
  const DONE = "That's all of it. Hit play and hear what you changed.";
  let tour = null; // { kind, i, b, text }
  function endTour() {
    if (!tour) return;
    tour.b.remove();
    tour = null;
  }
  function showTip(text) {
    const t = TIPS[tour.kind];
    tour.b?.remove();
    tour.text = h("span", { text });
    tour.b = bubble(
      "editor-tip",
      () => $(t.anchor)?.getBoundingClientRect() || null,
      "above",
      tour.text,
      close(endTour),
    );
    requestAnimationFrame(tour.b.place);
  }
  S.startTips = (kind) => {
    if (!TIPS[kind]) return;
    endTour();
    tour = { kind, i: 0 };
    showTip(TIPS[kind].steps[0][1]);
  };
  S.editorDid = (kind, action) => {
    if (!tour || tour.kind !== kind) return;
    const steps = TIPS[kind].steps;
    if (steps[tour.i]?.[0] !== action) return;
    tour.i += 1;
    if (tour.i < steps.length) return showTip(steps[tour.i][1]);
    showTip(DONE);
    const done = tour;
    setTimeout(() => tour === done && endTour(), 6000);
  };

  const place = () => {
    cap?.b.place();
    tour?.b?.place();
  };
  const afterDraw = S.afterDraw;
  S.afterDraw = () => {
    afterDraw?.();
    place();
  };
  arrange.addEventListener("scroll", place, true);
  document.querySelector("#overlay").addEventListener("scroll", place, true);
  addEventListener("resize", place);
})();
