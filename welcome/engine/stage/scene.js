// Bob's scene: the engine. The kit (kit/) draws; this connects it to Bob.
//
// Agency hides its chat timeline while a scene is open, so this scene draws the
// conversation itself: every message the person types and every message
// Bob sends arrives as an event and is mirrored here, including what was
// said in Agency's own chat before the scene opened, so the chat simply
// carries on. The person types in Agency's own composer.
//
// Bob → scene: `stage` custom events carrying `{ ops }` (harness/src/stage.ts):
//   chips {items}              suggested replies; an item with `input` sends that
//                              input (with its `data`) instead of a reply
//   cue                        Bob is making something: the presence comes in and waits
//   mood {energy, tone, making, ease}   aim the mood bus (kit/mood.js); ease in
//                              seconds. Replayed, it lands at once
//   wait {s}                   hold everything after it for s seconds (the
//                              ops, lines and chips that follow). Replayed, none
//   world {open}               open the world: the chat out of the way, the
//                              waves full screen, lines as captions (open: false
//                              goes back to the plain chat)
//   presence {x, y, d, size, form, show, wander}   where the presence is:
//                              fractions of the room, a depth (1 usual, more
//                              nearer), a size in px, one of presence.js's forms.
//                              Only the fields given change. Placing it stops
//                              its own motion
//   presence.path {points, s, size}   fly through [[x, y, d?], …] in s seconds
//                              (it doesn't hold what follows: add a wait).
//                              Replayed, it lands on the last point
//   motion {mode, speed, area, near, far, moves, seed}   its own motion
//                              (kit/motion.js): mode "roam" keeps it moving, one
//                              move after another, chosen by chance and the
//                              mood; "tune" changes its settings as it goes;
//                              "hold" stops choosing
//   motion.move {kind, speed}  one of motion.js's moves, now
//   camera {x, y, zoom, roll, follow, ease}   aim the camera (kit/camera.js);
//                              ease in seconds. Replayed, it lands at once
//   camera.shake {amount, s}   a short shake. Replayed, none
//   captions {at, voice, label}   where lines show on the stage: "bottom" (the
//                              default) or "top", out of the way of something
//                              low on screen. A line showing fades out before
//                              they move, rather than jumping. `voice` (a name)
//                              and `label` make the lines after it another
//                              voice's (kit/captions.js); `voice: null` gives
//                              them back to the blob
//   creation.*                 what Bob makes: runtime/creations.js
//   chat.*                     the chat component, on pages that use it (chat/README.md)
//   music, music.*, sfx, sound, ambience, ambience.*, audio, volume, mute, listener
//                              the audio engine's ops (engine/audio/SKILL.md), on
//                              pages that load it (kit/sound.js). Replayed, they
//                              make no sound, but a song, an ambience or a
//                              volume they set is there when sound starts
//   volume.panel {show, level, input, ok}   mute, a volume slider and OK (kit/sound.js)
// Scene → Bob (custom inputs):
//   example.show {key, text}   a chip: show something made earlier
//   creation.report {id, v, part, of, chunk}   a part of a check's report
//   creation.event {id, event, data, ask}      a creation on stage says something happened
//   creation.poll              something is cooking: anything ready? (every few seconds)
//   creation.cancel            ✕ on the cooking status
//   creation.show {id}         Show on a creation's trace, or on the shelf
//   creation.close             "← Chat" on the shelf
//   say {text}                 a chip, as if typed
//   stage.opened               once per installation, the first time the scene is
//                              live, on a page that asks for it (<body
//                              data-announce-open>): what the agent sends after it
//                              plays live, not as a replay
//
// A moment that plays by itself, cut short by a reload, plays again. In a
// replay, from the first op in E.replayAgain after the person's last input
// (the last echo), what follows is held back ({ op: seconds }, or
// (op) => seconds; 0 for none). Once live, it plays live from there if it
// began less than those seconds ago (by the events' `createdAt`);
// otherwise it's redrawn at once, like the rest. It plays before
// E.whenLive runs. A scene that isn't live soon after the replay (a stored
// chat, which never is) draws it at once.
//
// Any op can carry `phone: {…}`: the fields that are different in the phone
// layout (kit/layout.js).
//
// A page can add ops that run the moment they arrive, ahead of the queue
// (E.immediate, by name: (op) => void): a stage update made only of them
// skips the queue, so a `wait` ahead can't hold it up. Live only: replayed,
// they're skipped. E.echoed holds the names of the custom inputs the log
// has echoed so far, so a page can tell what it already sent. E.run(ops)
// runs ops at once, in order, outside the queue: for what the page does by
// itself (a button that closes something without waiting for the agent).
//
// Events are handled in order, through one queue. Live, Bob's lines are
// paced (a typing indicator, then the bubble); replayed (a reopened chat),
// everything is drawn at once and nothing is sent. A creation left up comes
// back once live.
(() => {
  // ── The bridge. Opened as a plain file, there is none: log instead. ──
  const bridge = window.scene || {
    onInit() {},
    onEvent() {},
    onStatus() {},
    send: async (name, data) => console.log("scene.send", name, data),
    openLink: async (url) => console.log("scene.openLink", url),
  };

  // Opens a link through the host: a link to the web (the host asks the
  // person first), or a path to one of the host's own pages, such as
  // "/agents" (opened in the same tab with no question; Portal.md "Host
  // pages"). A host without host pages refuses a path. Resolves to "opened",
  // "declined" (the person said no) or the host's refusal code.
  E.openLink = (url) =>
    bridge
      .openLink(String(url))
      .then(() => "opened")
      .catch((e) => {
        const why = String(e?.message || e);
        console.warn("scene.openLink:", why);
        return why;
      });

  // ── Scene → Bob: held while Bob is busy, then sent in order ──
  const RETRY = new Set([
    "not-ready-or-busy",
    "not-visible",
    "scene-not-connected",
    "turn-in-progress",
  ]);
  const outbox = [];
  let sending = false;
  // Queues an input for Bob. Only the latest six are kept, except those
  // sent with `keep` (the parts of a report), which all go, in order. With
  // `once`, it isn't queued if one of the same name is already waiting.
  // With `merge(waiting) → data | null`, one of the same name still waiting
  // can take this one in (answers to Bob's steps, while he's busy: one
  // answer, so one turn).
  E.send = (
    name,
    data = {},
    { keep = false, once = false, merge = null } = {},
  ) => {
    if (once && outbox.some((o) => o[0] === name)) return;
    if (merge)
      for (const o of outbox) {
        if (o[0] !== name) continue;
        const both = merge(o[1]);
        if (both) {
          o[1] = both;
          flush();
          return;
        }
      }
    outbox.push([name, data, keep]);
    let extra = outbox.filter((o) => !o[2]).length - 6;
    for (let i = 0; extra > 0 && i < outbox.length; )
      if (outbox[i][2]) i++;
      else {
        outbox.splice(i, 1);
        extra--;
      }
    flush();
  };
  // Sends the oldest held input when Bob is live, idle and visible.
  async function flush() {
    const s = E.status;
    if (
      sending ||
      !outbox.length ||
      s.mode !== "live" ||
      s.busy ||
      s.visible === false
    )
      return;
    sending = true;
    const item = outbox.shift();
    const [name, data] = item;
    try {
      await bridge.send(name, data);
    } catch (error) {
      const code = String(error?.message || error);
      if (RETRY.has(code)) outbox.unshift(item);
      else console.warn("scene.send failed:", code);
    }
    sending = false;
    setTimeout(flush, 120);
  }

  // ── One queue for everything Bob sends ──
  let queue = new Promise((ready) =>
    document.readyState === "loading"
      ? document.addEventListener("DOMContentLoaded", () => ready())
      : ready(),
  );
  // Runs fn after everything queued before it; an error is logged, not fatal.
  const enqueue = (fn) =>
    (queue = queue.then(fn).catch((e) => console.error(e)));

  // Sends a chip: as its own input when it has one (an example to show),
  // otherwise as if typed.
  E.choose = (it) => {
    if (it.input) E.send(it.input, { ...it.data, text: it.label });
    else E.send("say", { text: it.label });
  };

  // ── The ops ──
  // A page built on the engine adds ops of its own to E.ops (core.js).
  const OPS = {
    chips({ items }) {
      E.state.chips = items?.length ? { items } : null;
      E.chips(items);
    },
    cue() {
      // Bob has asked for something to be made: the presence comes in and waits.
      E.companion?.hold();
    },
    mood({ energy, tone, making, hue, ease }) {
      Mood.set({ energy, tone, making, hue, ease: E.replaying() ? 0 : ease });
    },
    async wait({ s }) {
      const ms = Math.max(0, Math.min(60, Number(s) || 0)) * 1000;
      if (ms && !E.replaying()) await E.sleep(ms);
    },
    async world({ open = true }) {
      if (open) await E.room.up();
      else E.room.down({ instant: E.replaying() });
    },
    presence({ x, y, d, size, form, show, wander, fade }) {
      if (E.is.number(x) && E.is.number(y)) {
        Motion.stop();
        Pr.at(x, y, size, d);
      } else if (E.is.number(size)) Pr.resize(size);
      if (form) Pr.become(form);
      if (E.is.number(wander)) Pr.wander = wander;
      // Shown from hidden, it's simply there, rather than flying in.
      const appearing = show === true && !Pr.shown;
      if (E.is.boolean(show)) Pr.show(show, { s: E.replaying() ? 0 : fade });
      if (E.replaying() || appearing) Pr.snap();
    },
    "presence.path"({ points, s, size }) {
      if (!Array.isArray(points) || !points.length) return;
      Motion.stop();
      if (E.replaying()) {
        const [x, y, d] = points.at(-1);
        Pr.at(x, y, size, d);
        Pr.snap();
        return;
      }
      Pr.path(points, Number(s) || 3, E.is.number(size) ? size : undefined);
    },
    motion({ mode = "roam", speed, area, near, far, moves, seed }) {
      if (mode === "roam") Motion.roam({ speed, area, near, far, moves, seed });
      else if (mode === "tune") Motion.tune({ speed, area, near, far, moves });
      else Motion.hold();
    },
    "motion.move"({ kind, speed }) {
      if (!E.replaying()) Motion.move(kind, { speed });
    },
    camera({ x, y, zoom, roll, follow, ease }) {
      Cam.move({ x, y, zoom, roll, follow, ease: E.replaying() ? 0 : ease });
    },
    "camera.shake"({ amount, s }) {
      if (!E.replaying()) Cam.shake(amount, s);
    },
    async captions({ at, voice, label, swap }) {
      if (voice !== undefined) {
        E.captionSwap = swap ?? null;
        E.captionVoice = voice
          ? { name: String(voice), label: label ? String(label) : "" }
          : null;
      }
      if (at === undefined) return;
      const room = document.getElementById("room");
      const where = at === "top" ? "top" : "bottom";
      if ((room.dataset.captions || "bottom") === where) return;
      // A line still up fades out first, so it doesn't jump across the stage.
      const cap = document.getElementById("caption");
      if (
        !E.replaying() &&
        cap?.textContent &&
        !cap.classList.contains("out")
      ) {
        cap.classList.add("out");
        await E.sleep(600);
      }
      room.dataset.captions = where;
    },
  };

  // ── Bob → scene ──
  let busyT;
  bridge.onStatus((s) => {
    const was = E.status.mode;
    E.status = { mode: s.mode, busy: !!s.busy, visible: s.visible !== false };
    clearTimeout(busyT);
    // The typing dots show only if a model turn takes long enough to notice.
    if (s.busy && s.mode === "live")
      busyT = setTimeout(() => E.thinking(true), 450);
    else E.thinking(false);
    // A turn ended with nothing staged after a cue: the presence goes back out.
    if (!s.busy && E.state.mode === "chat") E.companion?.release();
    if (was !== "live" && s.mode === "live") {
      clearTimeout(tailT);
      const t = tail.splice(0);
      const live = playsAgain(t);
      enqueue(() => goneLive(t, live));
    }
    flush();
  });
  E.immediate = {};
  E.echoed = new Set();
  // Replayed events since the last echo, held back (see the top), until
  // the scene is live, or for TAIL_MS after the last one.
  const tail = [];
  const TAIL_MS = 250;
  let tailT;
  // How long after an event its moment may play again (s): its ops' most.
  const againFor = (p) => {
    let within = 0;
    for (const op of stageOpsOf(p)) {
      const a = op && E.replayAgain[op.op];
      const s = E.is.function(a) ? a(op) : a;
      within = Math.max(within, Number(s) || 0);
    }
    return within;
  };
  // Whether a held tail plays again, live: it began less than its ops'
  // seconds ago.
  const playsAgain = (events) => {
    const at = Date.parse(events[0]?.createdAt ?? "");
    if (!Number.isFinite(at)) return false;
    let within = 0;
    for (const e of events) within = Math.max(within, againFor(e.payload));
    return Date.now() - at < within * 1000;
  };
  const stageOpsOf = (p) =>
    p.type === "custom" && p.name === "stage" && Array.isArray(p.data?.ops)
      ? p.data.ops
      : [];
  // Handles one event, replayed or live, in the queue.
  const handled = (p, event, replay) => async () => {
    E.inReplay = replay;
    try {
      await handle(p, event, replay);
    } finally {
      E.inReplay = false;
    }
  };
  // Sends the held tail to the queue, replayed.
  const releaseTail = () => {
    clearTimeout(tailT);
    for (const e of tail.splice(0)) enqueue(handled(e.payload, e, true));
  };
  // A stage update made only of immediate ops: run now, live, or skipped.
  const immediately = (p, event, replay) => {
    if (p.type !== "custom" || p.name !== "stage" || event.commandId)
      return false;
    const ops = Array.isArray(p.data?.ops) ? p.data.ops : [];
    if (!ops.length || !ops.every((op) => op && E.immediate[op.op]))
      return false;
    if (replay || E.status.mode !== "live") return true;
    for (const op of ops)
      try {
        E.immediate[op.op](op);
      } catch (e) {
        console.error(e);
      }
    return true;
  };
  bridge.onEvent((event, replay) => {
    const p = event?.payload;
    if (!p) return;
    if (immediately(p, event, !!replay)) return;
    if (
      replay &&
      p.type !== "echoCommand" &&
      (tail.length || againFor(p) > 0)
    ) {
      tail.push(event);
      clearTimeout(tailT);
      tailT = setTimeout(releaseTail, TAIL_MS);
      return;
    }
    releaseTail();
    enqueue(handled(p, event, !!replay));
  });

  // The text of a message's content blocks.
  const textOf = (content) =>
    Array.isArray(content)
      ? content
          .map((b) => (b && b.type === "text" ? b.text : ""))
          .join("\n")
          .trim()
      : "";

  // Runs ops in order, each awaited: a stage update's, or ops the page
  // runs itself (E.run), outside the queue.
  async function runOps(ops) {
    for (const sent of ops) {
      const op =
        sent?.phone && E.layout?.phone ? { ...sent, ...sent.phone } : sent;
      if (op && E.sound?.handles(op.op)) {
        E.sound.op(op);
        continue;
      }
      const f =
        op &&
        (OPS[op.op] ||
          E.chat?.OPS?.[op.op] ||
          E.creations?.OPS?.[op.op] ||
          E.ops?.[op.op]);
      if (f) await f(op);
      else console.warn("unknown op", op);
    }
  }
  E.run = runOps;

  // Applies one event from Bob: stage ops, echoed input, messages, errors.
  async function handle(p, event, replay) {
    switch (p.type) {
      case "custom":
        if (event.commandId || p.name !== "stage") return;
        if (!p.data || !Array.isArray(p.data.ops)) return;
        await runOps(p.data.ops);
        return;
      // Everything from Agency's own chat, before the scene opened, is drawn
      // too, so the conversation carries on here as if nothing happened.
      case "echoCommand": {
        const c = p.command;
        if (c.type === "custom") E.echoed.add(c.name);
        if (c.type === "custom" && c.name === announceName()) opened = true;
        // What they typed: a page may leave it out (chat.js).
        if (c.type === "prompt" && event.sender?.kind !== "system")
          E.personSays(textOf(c.content), { typed: true });
        if (
          c.type === "custom" &&
          (c.name === "say" || c.name === "example.show")
        )
          E.personSays(c.data?.text);
        // A reply or panel the person picked that stands for words they'd say
        // (the chat component's `said`): their bubble shows it.
        else if (c.type === "custom" && E.is.string(c.data?.said))
          E.personSays(c.data.said);
        return;
      }
      case "messageEnd":
        await E.agentSays(textOf(p.content), {
          pace: !replay,
          content: p.content,
        });
        return;
      case "turnEnd":
        if (p.stopReason === "error")
          await E.agentSays("Something went wrong on my side. Try that again?");
        return;
      default:
        return;
    }
  }

  // The log has been replayed and the scene is live. A creation that was up
  // comes back; a check under way runs again; or the suggested replies that
  // were waiting on the person.
  // Whether this installation has said it's open (its echo is in the log).
  // The input's name is the body's data-announce-open, or `stage.opened`.
  let opened = false;
  function announceName() {
    return document.body.getAttribute("data-announce-open") || "stage.opened";
  }
  async function goneLive(held = [], again = false) {
    if (!opened && document.body.hasAttribute("data-announce-open")) {
      opened = true;
      E.send(announceName(), {}, { once: true });
    }
    for (const e of held) await handled(e.payload, e, !again)();
    await E.creations?.resume();
    for (const f of E.whenLive) {
      try {
        await f();
      } catch (e) {
        console.error(e);
      }
    }
    if (E.creations?.shown) return;
    if (E.state.chips) E.chips(E.state.chips.items);
  }
})();
