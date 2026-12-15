// The arrangement: a ruler, one row per track with its part drawn as a
// coloured region, lever sub-rows when a track has levers, and the editor
// (step grid or piano roll) open under one row. S.render() redraws it all from
// S.beat; it is cheap, so every change just calls it.
(() => {
  const S = window.S;
  const h = S.h;
  const $ = (s) => document.querySelector(s);
  const STEPS = 16;
  S.open = null; // the id of the track whose editor is open
  // The one expanded instrument: its effects show (and its editor, when
  // open). Expanding another collapses it and closes its editor. A view
  // state, not part of the beat: a reload starts collapsed.
  S.expanded = null;
  S.expand = (id) => {
    S.expanded = id;
    // On a phone the editor covers the studio on its own; an effect the
    // agent shows on another track must not close it.
    if (S.open && S.open !== id && !S.phone) S.open = null;
  };
  S.clip = null; // a copied track
  // On a phone, the track whose panel is open (Mute, Solo, volume, effects,
  // Copy, Delete, Edit part): what the desktop shows in the track's header.
  S.panel = null;

  // The part drawn small: drums as ticks, notes as bars by pitch.
  function preview(t, from, to) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${(to - from + 1) * STEPS} 100`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("class", "mini");
    const rect = (x, y, w, hh) => {
      const r = document.createElementNS(NS, "rect");
      r.setAttribute("x", x);
      r.setAttribute("y", y);
      r.setAttribute("width", w);
      r.setAttribute("height", hh);
      svg.append(r);
    };
    const x0 = from * STEPS;
    if (t.kind === "drums")
      for (const k of t.hits) rect(k.at - x0, 25, 0.7, 50);
    else if (t.notes.length) {
      const ps = t.notes.map((x) => x.p);
      const lo = Math.min(...ps);
      const span = Math.max(8, Math.max(...ps) - lo + 1);
      for (const x of t.notes)
        rect(x.at - x0, 90 - ((x.p - lo + 1) / span) * 80, x.len, 10);
    }
    return svg;
  }

  // The first and last bar a part touches, or null when it is empty.
  function extent(t) {
    const starts =
      t.kind === "drums" ? t.hits.map((x) => x.at) : t.notes.map((x) => x.at);
    if (!starts.length) return null;
    const ends =
      t.kind === "drums" ? starts : t.notes.map((x) => x.at + x.len - 1);
    return [
      Math.floor(Math.min(...starts) / STEPS),
      Math.floor(Math.max(...ends) / STEPS),
    ];
  }

  const button = (text, title, on, pressed) =>
    h("button", {
      type: "button",
      class: "mini-btn",
      text,
      title,
      "aria-pressed": pressed === undefined ? undefined : String(pressed),
      onclick: (e) => {
        e.stopPropagation();
        on();
      },
    });

  let armed = null; // the track whose delete button asks "Sure?"
  // Removing the last bar: at once when it is empty, after a "Sure?" when
  // something plays in it.
  let barArmed = false;
  const lastBarUsed = () => {
    const from = (S.beat.bars - 1) * STEPS;
    const to = from + STEPS;
    return S.beat.tracks.some(
      (t) =>
        t.hits.some((x) => x.at >= from && x.at < to) ||
        t.notes.some((x) => x.at < to && x.at + x.len > from),
    );
  };
  function removeBar() {
    if (lastBarUsed() && !barArmed) {
      barArmed = true;
      S.render();
      setTimeout(() => {
        if (barArmed) {
          barArmed = false;
          S.render();
        }
      }, 3000);
      return;
    }
    barArmed = false;
    S.edit([{ op: "setTransport", bars: S.beat.bars - 1 }]);
  }
  function deleteClick(t) {
    if (armed === t.id) {
      armed = null;
      if (S.open === t.id) S.open = null;
      S.edit([{ op: "removeTrack", id: t.id }]);
      return;
    }
    armed = t.id;
    S.render();
    setTimeout(() => {
      if (armed === t.id) {
        armed = null;
        S.render();
      }
    }, 2500);
  }

  // A phone's track header: the name and whether it is muted or soloed. A
  // tap opens the track's panel.
  function phoneHead(t) {
    const state = [t.mute && "Muted", t.solo && "Solo"]
      .filter(Boolean)
      .join(" · ");
    return h(
      "div",
      {
        class: "head",
        role: "button",
        "aria-label": `${t.name}: mute, solo, volume, effects`,
        onclick: () => {
          S.panel = t.id;
          S.render();
        },
      },
      h("span", { class: "name", text: t.name }),
      state ? h("span", { class: "ph-state", text: state }) : null,
    );
  }

  function trackRow(t) {
    const ext = extent(t);
    const region = ext
      ? h(
          "div",
          {
            class: "region",
            style: { "--from": ext[0], "--len": ext[1] - ext[0] + 1 },
          },
          preview(t, ext[0], ext[1]),
        )
      : h("span", {
          class: "hint",
          text: S.phone ? "Empty. Tap to add." : "Empty. Click to add.",
        });
    if (S.phone)
      return h(
        "div",
        {
          class: `row track${S.open === t.id ? " open" : ""}${t.mute ? " muted" : ""}`,
          "data-track": t.id,
          style: { "--c": S.trackColor(t) },
        },
        phoneHead(t),
        h(
          "div",
          {
            class: "lane",
            role: "button",
            "aria-label": `Edit ${t.name}`,
            onclick: () => {
              S.panel = null;
              S.open = t.id;
              S.noteOpened?.(t);
              S.render();
            },
          },
          region,
        ),
      );
    return h(
      "div",
      {
        class: `row track${S.open === t.id ? " open" : ""}${S.expanded === t.id ? " expanded" : ""}${t.mute ? " muted" : ""}`,
        "data-track": t.id,
        style: { "--c": S.trackColor(t) },
      },
      h(
        "div",
        {
          class: `head${effectsOf(t).length ? " foldable" : ""}`,
          title: effectsOf(t).length
            ? S.expanded === t.id
              ? "Click to hide this instrument's effects"
              : "Click to show this instrument's effects"
            : undefined,
          onclick: () => {
            if (!effectsOf(t).length) return;
            S.expand(S.expanded === t.id ? null : t.id);
            S.render();
          },
        },
        h("span", { class: "name", text: t.name }),
        creditLine(t),
        effectsOf(t).length
          ? h("span", {
              class: "fx-count",
              text: `${S.expanded === t.id ? "▾" : "▸"} ${effectsOf(t).length} effect${effectsOf(t).length === 1 ? "" : "s"}`,
            })
          : null,
        h(
          "span",
          { class: "btns" },
          button(
            "M",
            "Mute",
            () => S.edit([{ op: "updateTrack", id: t.id, mute: !t.mute }]),
            t.mute,
          ),
          button(
            "S",
            "Solo",
            () => S.edit([{ op: "updateTrack", id: t.id, solo: !t.solo }]),
            t.solo,
          ),
          button("⧉", "Copy this track", () => {
            S.clip = structuredClone(t);
            S.render();
          }),
          button(armed === t.id ? "Sure?" : "✕", "Delete this track", () =>
            deleteClick(t),
          ),
        ),
        volumeSlider(t),
      ),
      h(
        "div",
        {
          class: "lane",
          title:
            S.open === t.id
              ? "Click to close the editor"
              : "Click to edit the part",
          onclick: () => {
            if (S.open === t.id) {
              S.open = null;
              // Nothing else to show: collapse it too.
              if (!effectsOf(t).length) S.expand(null);
            } else {
              S.expand(t.id);
              S.open = t.id;
              S.noteOpened?.(t);
            }
            S.render();
          },
        },
        region,
      ),
    );
  }

  // Every instrument shows its volume in its header; the other levers are
  // its effects, shown as rows under it when it is expanded.
  const effectsOf = (t) => t.levers.filter((l) => l.kind !== "volume");
  function volumeSlider(t) {
    const v =
      t.levers.find((l) => l.kind === "volume")?.value ??
      window.Beat.leverDefault("volume");
    const input = h("input", {
      type: "range",
      class: "vol",
      min: "0",
      max: "1",
      step: "0.01",
      value: String(v),
      title: "Volume",
      "aria-label": `Volume of ${t.name}`,
    });
    input.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      S.hold();
    });
    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("input", () =>
      S.edit([
        {
          op: "setLever",
          id: t.id,
          kind: "volume",
          value: Number(input.value),
        },
      ]),
    );
    return h(
      "label",
      { class: "vol-wrap", onclick: (e) => e.stopPropagation() },
      h("span", { class: "vol-icon", text: "🔊", "aria-hidden": "true" }),
      input,
    );
  }

  // Credits for sounds downloaded in this chat: who made the recording and
  // its licence, under the name. Each arrives as a `credit` stage op when the
  // agent saves the sound (save_sound), and replays with the chat.
  const credits = new Map(); // sound -> { title, creator, license }
  S.OPS.credit = (op) => {
    if (!String(op.sound ?? "").startsWith("sounds/")) return;
    credits.set(op.sound, {
      title: String(op.title ?? ""),
      creator: String(op.creator ?? ""),
      license: String(op.license ?? ""),
    });
    S.render();
  };
  function creditLine(t) {
    if (!t.sound?.startsWith("sounds/")) return null;
    const c = credits.get(t.sound);
    if (!c) return null;
    const license = c.license === "cc0" ? "CC0" : "public domain";
    return h("span", {
      class: "credit",
      text: `“${c.title}” by ${c.creator} · ${license}`,
      title: "A free sound from Freesound, found for this beat",
    });
  }

  function leverRow(t, l) {
    const input = h("input", {
      type: "range",
      min: "0",
      max: "1",
      step: "0.01",
      value: String(l.value),
      "aria-label": `${S.LEVER_LABEL[l.kind]} on ${t.name}`,
    });
    input.addEventListener("pointerdown", () => S.hold());
    input.addEventListener("input", () =>
      S.edit([
        { op: "setLever", id: t.id, kind: l.kind, value: Number(input.value) },
      ]),
    );
    return h(
      "div",
      {
        class: "row lever",
        "data-lever": `${t.id}:${l.kind}`,
        style: { "--c": S.trackColor(t) },
        title: l.note || S.LEVER_LABEL[l.kind],
      },
      h(
        "div",
        { class: "head" },
        h("span", { class: "name", text: S.LEVER_LABEL[l.kind] }),
        input,
        button("✕", "Hide this lever", () =>
          S.edit([{ op: "removeLever", id: t.id, kind: l.kind }]),
        ),
      ),
      h(
        "div",
        { class: "lane" },
        l.note ? h("span", { class: "hint", text: l.note }) : null,
      ),
    );
  }

  // Pastes the copied track as a new one at the end, with a fresh id.
  function paste() {
    if (!S.clip) return;
    const track = {
      ...structuredClone(S.clip),
      id: S.newId(S.clip.name),
      name: `${S.clip.name} copy`,
      solo: false,
    };
    S.edit([{ op: "addTrack", track }]);
  }
  // The ⋯ menu (phone.js) shows these on a phone, where the ruler has no room.
  S.paste = paste;
  S.bars = {
    remove: removeBar,
    add: () => S.edit([{ op: "setTransport", bars: S.beat.bars + 1 }]),
    armed: () => barArmed,
    lastUsed: lastBarUsed,
  };

  // ── A phone's track panel ── the desktop header's controls and the
  // track's effects, in a sheet over the studio's lower part.
  const closePanel = () => {
    S.panel = null;
    S.render();
  };
  function trackPanel(t) {
    const effects = effectsOf(t).map((l) => {
      const input = h("input", {
        type: "range",
        min: "0",
        max: "1",
        step: "0.01",
        value: String(l.value),
        "aria-label": `${S.LEVER_LABEL[l.kind]} on ${t.name}`,
      });
      input.addEventListener("pointerdown", () => S.hold());
      input.addEventListener("input", () =>
        S.edit([
          {
            op: "setLever",
            id: t.id,
            kind: l.kind,
            value: Number(input.value),
          },
        ]),
      );
      return h(
        "div",
        { class: "ph-lever" },
        h("span", { class: "ph-label", text: S.LEVER_LABEL[l.kind] }),
        input,
        button("✕", `Hide ${S.LEVER_LABEL[l.kind]}`, () =>
          S.edit([{ op: "removeLever", id: t.id, kind: l.kind }]),
        ),
        l.note ? h("span", { class: "ph-note", text: l.note }) : null,
      );
    });
    return h(
      "div",
      {
        class: "ph-backdrop",
        "data-panel": t.id,
        onclick: (e) => e.target === e.currentTarget && closePanel(),
      },
      h(
        "section",
        {
          class: "ph-sheet",
          role: "dialog",
          "aria-label": t.name,
          style: { "--c": S.trackColor(t) },
        },
        h(
          "div",
          { class: "ph-sheet-head" },
          h("b", { class: "ph-title", text: t.name }),
          h("button", {
            type: "button",
            class: "ph-done",
            text: "Done",
            onclick: closePanel,
          }),
        ),
        creditLine(t),
        h("button", {
          type: "button",
          class: "ph-primary",
          text: t.kind === "drums" ? "Edit the hits" : "Edit the notes",
          onclick: () => {
            S.panel = null;
            S.open = t.id;
            S.noteOpened?.(t);
            S.render();
          },
        }),
        h(
          "div",
          { class: "btns" },
          button(
            "Mute",
            "Mute",
            () => S.edit([{ op: "updateTrack", id: t.id, mute: !t.mute }]),
            t.mute,
          ),
          button(
            "Solo",
            "Solo",
            () => S.edit([{ op: "updateTrack", id: t.id, solo: !t.solo }]),
            t.solo,
          ),
          button("Copy", "Copy this track", () => {
            S.clip = structuredClone(t);
            S.notice("Copied. Paste it from the ⋯ menu.");
            S.render();
          }),
          button(armed === t.id ? "Sure?" : "Delete", "Delete this track", () =>
            deleteClick(t),
          ),
        ),
        h(
          "div",
          { class: "ph-lever" },
          h("span", { class: "ph-label", text: "Volume" }),
          volumeSlider(t),
        ),
        effects.length
          ? h("p", { class: "ph-sub-head", text: "Effects" })
          : null,
        ...effects,
      ),
    );
  }

  // On a phone, the bars share the width beside the 92px names: four fit,
  // a longer song scrolls (--bar-w in px, so the code that reads it can).
  const arrangeEl = $("#arrange");
  if (S.phone)
    new ResizeObserver(() => {
      const w =
        arrangeEl.clientWidth -
        parseFloat(getComputedStyle(arrangeEl).getPropertyValue("--header-w"));
      arrangeEl.style.setProperty(
        "--bar-w",
        `${Math.max(56, Math.floor(w / 4))}px`,
      );
    }).observe(arrangeEl);

  function draw() {
    S.dirty = false;
    const b = S.beat;
    $("#arrange").style.setProperty("--bars", b.bars);
    $("#ruler").replaceChildren(
      h(
        "div",
        { class: "corner" },
        h("button", {
          type: "button",
          class: "mini-btn",
          text: "Paste track",
          disabled: !S.clip,
          title: S.clip
            ? `Paste “${S.clip.name}” as a new track`
            : "Copy a track first (⧉)",
          onclick: paste,
        }),
      ),
      ...Array.from({ length: b.bars }, (_, i) =>
        h("span", { class: "bar-no", text: String(i + 1) }),
      ),
      h("button", {
        type: "button",
        class: "mini-btn add-bar",
        text: barArmed ? "Sure?" : "− bar",
        disabled: b.bars <= 1,
        title: lastBarUsed()
          ? "Remove the last bar (it has notes: they stop playing)"
          : "Remove the last bar",
        onclick: removeBar,
      }),
      h("button", {
        type: "button",
        class: "mini-btn add-bar plus-bar",
        text: "+ bar",
        disabled: b.bars >= window.Beat.MAX_BARS,
        title: "Add a bar to the end",
        onclick: () => S.edit([{ op: "setTransport", bars: S.beat.bars + 1 }]),
      }),
    );

    // Keep the open editor's scroll across the redraw (on a phone, its
    // up-and-down scroll too).
    const old = $(S.phone ? "#overlay .ed-scroll" : "#tracks .ed-scroll");
    const keep = old && { x: old.scrollLeft, y: old.scrollTop, id: S.open };
    if (S.open && !b.tracks.some((t) => t.id === S.open)) S.open = null;
    if (S.panel && !b.tracks.some((t) => t.id === S.panel)) S.panel = null;
    // Bars can shrink under the start point.
    if (S.cursor !== null && S.cursor >= b.bars * STEPS) {
      S.cursor = null;
      if (!S.engine().isPlaying()) S.stopPlayhead();
    }

    const rows = [];
    if (!b.tracks.length)
      rows.push(
        h("div", { class: "empty", text: "Your tracks will show up here." }),
      );
    for (const t of b.tracks) {
      // A phone has no cards: effects are in the track's panel, the editor
      // covers the studio (below).
      if (S.phone || S.expanded !== t.id) {
        rows.push(trackRow(t));
        continue;
      }
      // The expanded instrument: its row, editor and effects in one card.
      const card = h(
        "div",
        { class: "card", style: { "--c": S.trackColor(t) } },
        trackRow(t),
      );
      if (S.open === t.id)
        card.append(t.kind === "drums" ? S.gridEditor(t) : S.rollEditor(t));
      for (const l of effectsOf(t)) card.append(leverRow(t, l));
      rows.push(card);
    }
    // A slider the person is moving with the keyboard keeps its focus.
    const focused = document.activeElement?.matches?.(
      "#tracks input[type=range]",
    )
      ? document.activeElement.getAttribute("aria-label")
      : null;
    $("#tracks").replaceChildren(...rows, S.playhead);
    if (focused)
      [...document.querySelectorAll("#tracks input[type=range]")]
        .find((x) => x.getAttribute("aria-label") === focused)
        ?.focus();
    if (S.phone) drawOverlay(b, keep);
    else if (keep && keep.id === S.open) {
      const sc = $("#tracks .ed-scroll");
      if (sc) sc.scrollLeft = keep.x;
    }
    S.syncTransport?.();
    S.afterDraw?.();
  }

  // A phone's overlay: the open editor, full screen, or a track's panel.
  function drawOverlay(b, keep) {
    const ov = $("#overlay");
    const t = S.open && b.tracks.find((x) => x.id === S.open);
    // While an editor is open, the answer bar and the working strip show over
    // its lower edge (studio.css), so a question can still be answered.
    document.documentElement.classList.toggle("ph-editing", Boolean(t));
    if (!t) {
      const p = S.panel && b.tracks.find((x) => x.id === S.panel);
      // The same panel redrawn keeps its scroll (it can hold every effect).
      const was = ov.querySelector(".ph-backdrop");
      const y =
        was && was.dataset.panel === S.panel
          ? was.querySelector(".ph-sheet").scrollTop
          : 0;
      ov.replaceChildren(...(p ? [trackPanel(p)] : []));
      if (p) ov.querySelector(".ph-sheet").scrollTop = y;
      return;
    }
    ov.replaceChildren(t.kind === "drums" ? S.gridEditor(t) : S.rollEditor(t));
    // The editor scrolls both ways in its .ed-scroll (studio.css), so the
    // bar numbers stay at its top and the keys at its left.
    const sc = ov.querySelector(".ed-scroll");
    holdWhileScrolling(sc);
    if (keep && keep.id === S.open) {
      sc.scrollLeft = keep.x;
      sc.scrollTop = keep.y;
      return;
    }
    // Just opened: the part's notes in view, a little below the top.
    const notes = [...ov.querySelectorAll(".note")];
    if (!notes.length) return;
    const top = Math.min(...notes.map((n) => n.getBoundingClientRect().top));
    sc.scrollTop = Math.max(
      0,
      top - sc.getBoundingClientRect().top - 3 * px("--key-h"),
    );
  }

  // A redraw replaces the editor's scroller: one under a finger, or still
  // gliding after it, would stop dead. Hold redraws from the touch until the
  // scroll has been still for a moment (S.render draws what was held).
  function holdWhileScrolling(sc) {
    let touching = false;
    let still = 0;
    const settle = () => {
      clearTimeout(still);
      still = setTimeout(() => {
        // A newer touch (on a redrawn editor) owns the hold now.
        if (touching || S.scrollHold !== sc) return;
        S.scrollHold = null;
        S.holding = false;
        if (S.dirty) S.render();
      }, 150);
    };
    sc.addEventListener(
      "touchstart",
      () => {
        touching = true;
        clearTimeout(still);
        S.scrollHold = sc;
        S.holding = true;
      },
      { passive: true },
    );
    const lift = () => {
      touching = false;
      settle();
    };
    sc.addEventListener("touchend", lift, { passive: true });
    sc.addEventListener("touchcancel", lift, { passive: true });
    sc.addEventListener("scroll", () => !touching && S.holding && settle(), {
      passive: true,
    });
  }

  // ── The playhead ──
  S.playhead = h("div", { class: "playhead", hidden: true });
  const px = (name) =>
    parseFloat(getComputedStyle($("#arrange")).getPropertyValue(name));
  S.engine().onStep((step) => {
    const s = step % (S.beat.bars * STEPS);
    S.playhead.hidden = false;
    S.playhead.style.setProperty("--step", s);
    for (const f of S.stepHooks || []) f(s);
    // On each bar, keep the playhead in view, unless the person scrolled away.
    if (s % STEPS === 0 && !S.free.has("arrange")) {
      const a = $("#arrange");
      const x = px("--header-w") + (s / STEPS) * px("--bar-w");
      if (
        x < a.scrollLeft + px("--header-w") ||
        x > a.scrollLeft + a.clientWidth - px("--bar-w")
      )
        a.scrollLeft = Math.max(0, x - px("--header-w"));
    }
  });
  S.onSideScroll($("#arrange"), () => S.free.add("arrange"));

  // Where Play starts (a step), or null for the top. Stopped, the playhead
  // waits there; with no start set it hides.
  S.cursor = null;
  S.stopPlayhead = () => {
    S.playhead.hidden = S.cursor === null;
    S.playhead.style.setProperty("--step", S.cursor ?? 0);
  };
  /** Moves the playhead to `step`: playback jumps there, or starts there next. */
  function seek(step) {
    S.cursor = step;
    S.free.clear();
    const E = S.engine();
    if (!E.isPlaying()) return S.stopPlayhead();
    S.listening = false; // a "Hear this" loop ends; the song plays on from here
    E.play(step);
    S.syncTransport();
  }
  // A click on the ruler seeks to the nearest beat.
  const seekAt = (clientX) => {
    const first = $("#ruler .bar-no");
    if (!first) return;
    const x = clientX - first.getBoundingClientRect().left;
    const total = S.beat.bars * STEPS;
    if (x < 0) return;
    seek(
      Math.min(
        total - STEPS / 4,
        Math.round((x / px("--bar-w")) * 4) * (STEPS / 4),
      ),
    );
  };
  $("#ruler").addEventListener("pointerdown", (e) => {
    if (
      e.button !== 0 ||
      !$("#ruler .bar-no") ||
      e.target.closest("button, .corner, .listen-chip")
    )
      return;
    // On a phone the ruler is also where a finger swipes the song sideways:
    // seek on a tap only (a swipe ends in pointercancel, or moves too far).
    if (S.phone && e.pointerType === "touch") {
      const x0 = e.clientX;
      const y0 = e.clientY;
      const end = (ev) => {
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        if (
          ev.type === "pointerup" &&
          Math.hypot(ev.clientX - x0, ev.clientY - y0) <= 8
        )
          seekAt(x0);
      };
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
      return;
    }
    seekAt(e.clientX);
  });

  let raf = 0;
  S.render = () => {
    if (S.holding) {
      S.dirty = true;
      return;
    }
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(draw);
  };
  draw();
})();
