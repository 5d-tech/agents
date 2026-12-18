// Asides: when the person types while the welcome plays and no beat waits
// for it (onboarding/aside.ts). The ops run the moment they arrive, ahead
// of the queue (scene.js E.immediate), so whatever the queue is waiting on
// can't hold them up. Replayed, none plays.
//
//   aside.hold          the welcome pauses (E.hold: the queue, its waits and
//                       paced lines, the reel, the rally) and the blob shows
//                       it's thinking ("…" beside it), while its answer is
//                       written. A blob that's away (in the globe, out of the
//                       beatmaker) comes out first. With no `aside` after it
//                       in HOLD_MS, it all goes on
//   aside {text, note, typed}
//                       the blob says it beside itself (pausing first, if no
//                       hold came before it), then it all goes on from where
//                       it was: a blob that came out goes back, and a line it
//                       was saying comes back for the time it had left. While
//                       the reel plays, which never pauses (a hold doesn't
//                       either), `note` shows instead, and the scene sends
//                       part.aside.unused {typed}: the reply isn't used up
//   aside.note {text}   a small line at the bottom, just over the composer;
//                       it fades after a few seconds, and a new one starts it
//                       over. Nothing pauses
//
// window.Aside: { playing, thinking, note } for tests.
(() => {
  const room = document.getElementById("room");
  // Real time, not the stage's: the stage clock is held while it speaks.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const read = (text) => (1100 + text.length * 48) / (window.PACE || 1);
  // Where the blob comes out to, when it's away: low on the left, clear of
  // the globe and the beatmaker's console.
  const OUT = [0.14, 0.72];

  // The longest a hold waits for its line.
  const HOLD_MS = 8000;
  let playing = false;
  // While a hold waits for its line: gives it the line (or null: none).
  let give = null;
  // Pauses, then says `text`, or, with none, thinks until it's given one.
  async function aside(text) {
    const before = window.Words?.current?.() ?? null;
    const away = !Pr.shown && !window.Reel?.rolling;
    playing = true;
    E.hold(true);
    try {
      if (away) {
        Pr.at(OUT[0], OUT[1], 84, 1);
        Pr.snap();
        Pr.show(true, { s: 0.45 });
        await wait(500);
      }
      Pr.pulse = 0.2;
      let line = text;
      if (line == null) {
        if (!away) await wait(250);
        Words.speak("…", { hold: HOLD_MS });
        line = await new Promise((done) => {
          const t = setTimeout(() => done(null), HOLD_MS);
          give = (l) => {
            clearTimeout(t);
            done(l);
          };
        });
        give = null;
      }
      if (line) {
        Words.speak(line, { hold: read(line) + 600 });
        await wait(read(line));
      } else Words.speak("");
      if (away) {
        Words.speak("");
        Pr.show(false, { s: 0.5 });
        await wait(550);
      }
    } finally {
      E.hold(false);
      playing = false;
    }
    if (!away && before && before.left > 400)
      Words.speak(before.text, { ...before.opts, hold: before.left });
  }

  let noteEl = null,
    noteT = 0;
  function note(text) {
    if (!noteEl) {
      noteEl = document.createElement("div");
      noteEl.className = "aside-note";
      noteEl.setAttribute("role", "status");
      room.append(noteEl);
    }
    noteEl.textContent = text;
    noteEl.classList.remove("on");
    // a frame apart, so a note already up fades in again
    requestAnimationFrame(() => noteEl.classList.add("on"));
    clearTimeout(noteT);
    noteT = setTimeout(() => noteEl.classList.remove("on"), 4200);
  }

  // Not on the stage yet (the scene's own chat), or in the talk: no pause.
  const offStage = () => E.state.mode !== "stage" || !!E.talk?.on;
  // The reel never pauses: a hold waits, and the line becomes the note.
  const noPause = () => !!window.Reel?.rolling;
  E.immediate["aside.hold"] = () => {
    if (playing || offStage() || noPause()) return;
    aside(null).catch((e) => console.error(e));
  };
  E.immediate.aside = ({ text, note: noted, typed } = {}) => {
    if (!E.is.string(text) || !text.trim()) return;
    if (give) return give(text);
    if (!playing && !offStage() && noPause() && E.is.string(noted)) {
      note(noted);
      E.send("part.aside.unused", { typed: E.is.string(typed) ? typed : "" });
      return;
    }
    // Off the stage, or one already playing: the note instead.
    if (playing || offStage()) return note(text);
    aside(text).catch((e) => console.error(e));
  };
  E.immediate["aside.note"] = ({ text } = {}) => {
    if (E.is.string(text) && text.trim()) note(text);
  };

  window.Aside = {
    get playing() {
      return playing;
    },
    get thinking() {
      return !!give;
    },
    get note() {
      return noteEl?.classList.contains("on") ? noteEl.textContent : null;
    },
  };
})();
