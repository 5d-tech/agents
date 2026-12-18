// The studio's top bar on a phone:
// Play, Undo and Redo, the artist with the tempo and key under it, and a ⋯
// menu holding what does not fit: the metronome, the tempo slider, the bars,
// Paste track and Export MP3. The menu holds the transport's own controls,
// moved, so transport.js and export.js drive them as on a desktop. It also
// keeps the open editor's Play, Undo and Redo (editors.js) in step with the
// transport. Nothing here runs on a desktop.
(() => {
  const S = window.S;
  if (!S.phone) return;
  const h = S.h;
  const $ = (s) => document.querySelector(s);

  const transport = $("#transport");
  const sub = h("span", { class: "ph-sub" });
  $("#artist").append(sub);

  const more = h("button", {
    type: "button",
    class: "ph-more",
    id: "more",
    title: "More",
    "aria-label": "More: metronome, tempo, bars, paste, export",
    "aria-expanded": "false",
    text: "⋯",
  });
  $(".controls").append(more);

  // The menu: the transport's own metronome, tempo and export, plus the bars
  // and Paste track, which the desktop keeps in the ruler.
  const dyn = h("div", { class: "ph-menu-dyn" });
  const tempoRow = h("div", { class: "ph-menu-row" }, $(".tempo"));
  const menu = h(
    "div",
    { class: "ph-menu", role: "menu", hidden: true },
    $("#metro"),
    tempoRow,
    dyn,
    $("#export"),
  );
  document.body.append(menu);

  function drawMenu() {
    if (menu.hidden) return;
    const b = S.beat;
    const armed = S.bars.armed();
    dyn.replaceChildren(
      h(
        "div",
        { class: "ph-menu-row" },
        h("span", {
          class: "ph-label",
          text: `${b.bars} bar${b.bars === 1 ? "" : "s"}`,
        }),
        h("button", {
          type: "button",
          class: "mini-btn",
          text: armed ? "Sure?" : "− bar",
          disabled: b.bars <= 1,
          title: S.bars.lastUsed()
            ? "Remove the last bar (it has notes: they stop playing)"
            : "Remove the last bar",
          onclick: S.bars.remove,
        }),
        h("button", {
          type: "button",
          class: "mini-btn",
          text: "+ bar",
          disabled: b.bars >= window.Beat.MAX_BARS,
          title: "Add a bar to the end",
          onclick: S.bars.add,
        }),
      ),
      h("button", {
        type: "button",
        class: "ph-item",
        text: S.clip
          ? `Paste “${S.clip.name}”`
          : "Paste track (copy one first)",
        disabled: !S.clip,
        onclick: () => {
          closeMenu();
          S.paste();
        },
      }),
    );
  }
  function openMenu() {
    menu.hidden = false;
    more.setAttribute("aria-expanded", "true");
    drawMenu();
    const r = transport.getBoundingClientRect();
    menu.style.top = `${r.bottom + 4}px`;
  }
  function closeMenu() {
    menu.hidden = true;
    more.setAttribute("aria-expanded", "false");
  }
  more.addEventListener("click", () =>
    menu.hidden ? openMenu() : closeMenu(),
  );
  // A press outside the menu closes it (and still reaches what was pressed).
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!menu.hidden && !menu.contains(e.target) && !more.contains(e.target))
        closeMenu();
    },
    true,
  );
  // Export shows its result as a note: close the menu so it shows.
  $("#export").addEventListener("click", closeMenu);

  // The artist's line: the tempo and key, as the desktop shows them beside
  // the slider. The editor's head keeps Play, Undo and Redo in step.
  const syncTransport = S.syncTransport;
  S.syncTransport = () => {
    syncTransport?.();
    const b = S.beat;
    sub.textContent = `${b.tempo} BPM · ${b.root} ${b.scale}`;
    const playing = S.engine().isPlaying();
    for (const p of document.querySelectorAll(".ph-play")) {
      p.classList.toggle("on", playing);
      p.setAttribute("aria-label", playing ? "Stop" : "Play");
      p.title = playing ? "Stop" : "Play";
    }
    const H = S.history;
    for (const u of document.querySelectorAll(".ph-undo"))
      u.disabled = !H?.canUndo();
    for (const r of document.querySelectorAll(".ph-redo"))
      r.disabled = !H?.canRedo();
  };

  // The height of the answer bar or the working strip, whichever shows (0
  // when neither does): an open editor ends above it (studio.css).
  // Kept on every redraw too, since a ResizeObserver waits for a frame.
  const bars = [$("#answers"), $("#working")];
  const syncBarH = () => {
    const px = Math.max(...bars.map((el) => el.offsetHeight));
    document.documentElement.style.setProperty("--ph-bar-h", `${px}px`);
  };
  const barH = new ResizeObserver(syncBarH);
  for (const el of bars) barH.observe(el);

  const afterDraw = S.afterDraw;
  S.afterDraw = () => {
    afterDraw?.();
    drawMenu();
    syncBarH();
  };
  S.syncTransport();
})();
