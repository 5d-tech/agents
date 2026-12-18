// The transport: one play/stop button, the metronome, tempo, the key, and the artist
// shown beside them. Play and stop drive the audio engine; the metronome and
// tempo are edits like any other, so they survive a reload.
(() => {
  const S = window.S;
  const $ = (s) => document.querySelector(s);
  const tempo = $("#tempo");
  const play = $("#play");

  // Brings the transport in line with S.beat; the timeline calls it on every draw.
  S.syncTransport = () => {
    const b = S.beat;
    if (document.activeElement !== tempo) tempo.value = b.tempo;
    $("#bpm").textContent = b.tempo;
    $("#metro").setAttribute("aria-pressed", String(b.metronome));
    $("#key").textContent = `${b.root} ${b.scale}`;
    const name = b.persona?.name || "Studio Session";
    $("#artist .name").textContent = name;
    $("#artist .dot").style.background = b.persona?.color || "";
    const playing = S.engine().isPlaying();
    play.classList.toggle("on", playing);
    play.setAttribute("aria-label", playing ? "Stop" : "Play");
    play.title = playing ? "Stop (space)" : "Play (space)";
    const H = S.history;
    if (H) {
      const u = $("#undo");
      const r = $("#redo");
      u.disabled = !H.canUndo();
      r.disabled = !H.canRedo();
      const wait = H.busy() ? `Wait for ${name} to finish` : null;
      u.title = H.canUndo()
        ? `Undo: ${H.undoLabel()} (Cmd/Ctrl+Z)`
        : wait || "Nothing to undo";
      r.title = H.canRedo()
        ? `Redo: ${H.redoLabel()} (Shift+Cmd/Ctrl+Z)`
        : wait || "Nothing to redo";
    }
  };

  $("#undo").addEventListener("click", () => S.history?.undo());
  $("#redo").addEventListener("click", () => S.history?.redo());
  tempo.addEventListener("pointerdown", () => S.hold());
  tempo.addEventListener("input", () => {
    $("#bpm").textContent = tempo.value;
    S.edit([{ op: "setTransport", tempo: Number(tempo.value) }]);
  });
  $("#metro").addEventListener("click", () =>
    S.edit([{ op: "setTransport", metronome: !S.beat.metronome }]),
  );
  /** The longest Play waits for sounds still arriving. */
  const LOAD_WAIT_MS = 8000;
  /** Ends the current wait at once (a second press while loading). */
  let skipWait = null;
  // Play when stopped, stop when playing.
  async function toggle() {
    const E = S.engine();
    // A second press while sounds load plays now, without the ones still
    // missing: one sound that never arrives must not hold the song back (a
    // probe saw Play stay busy while one downloaded sound 404'd, 2026-11-15).
    if (skipWait) return skipWait();
    if (E.isPlaying()) {
      E.stop();
      S.stopPlayhead();
    } else {
      await E.start();
      E.setBeat(S.beat);
      // The kit arrives after the studio opens; if a sound in the beat is
      // still landing, wait for it (up to LOAD_WAIT_MS) rather than play a
      // silent row.
      play.setAttribute("aria-busy", "true");
      play.title = "Loading sounds… (press again to play now)";
      await Promise.race([
        E.ready().catch(() => {}),
        new Promise((r) => setTimeout(r, LOAD_WAIT_MS)),
        new Promise((r) => (skipWait = r)),
      ]);
      skipWait = null;
      play.removeAttribute("aria-busy");
      play.title = "Play (space)";
      S.free.clear();
      E.play(S.cursor ?? 0);
      silentSwitchNote();
    }
    S.syncTransport();
  }
  play.addEventListener("click", toggle);
  // An iPhone without the Audio Session API (before Safari 16.4) mutes the
  // studio when the ring/silent switch is on, and a page cannot tell. On the
  // first Play on such a phone, say where to look (engine.js ensureCtx sets
  // the session where it can).
  let noted = false;
  function silentSwitchNote() {
    if (
      noted ||
      navigator.audioSession ||
      !matchMedia("(pointer: coarse)").matches
    )
      return;
    noted = true;
    S.notice("No sound? Turn off your phone's silent switch.");
  }
  // Space plays and stops, unless the person is typing or on another control.
  document.addEventListener("keydown", (e) => {
    if (e.code !== "Space" || e.repeat) return;
    const el = document.activeElement;
    if (
      el &&
      el !== document.body &&
      el !== play &&
      el.matches("input, textarea, select, button, [contenteditable]")
    )
      return;
    e.preventDefault();
    toggle();
  });
  S.syncTransport();
})();
