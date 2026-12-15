// The kit's shared core: `window.E`, which every other kit module and the
// scene engine (scene.js) hang their parts on, and the small helpers they share.
//
//   E.el(html)  E.esc(text)  E.sleep(ms)
//   E.hold(on)  pauses the stage clock (true) or lets it run (false): while
//               it's held, every E.sleep stands still, so whatever is waiting
//               on one (the queue of ops, a `wait`, paced lines) carries on
//               after with its timing intact. E.held() says whether it is.
//               Something that keeps time itself registers in E.pausers
//               ({ pause(), resume() }), called as the hold starts and ends
//   E.is.string(v), .number, .boolean, .function, .object   what kind of
//               value v is (`.object`: any object but a function, not null)
//   E.state     where the scene is: mode "chat" | "stage", and the suggested
//               replies waiting on the person (the engine and room.js keep it)
//   E.status    the host's status: mode "live" | "replay", busy, visible
//   E.replaying()  whether events are being redrawn rather than arriving live
//   E.ops       ops a page adds of its own, by name: (op) => void | Promise
//               (scene.js looks here after its own and the creations')
//   E.whenLive  functions scene.js calls each time the scene goes live, after
//               the log's replay: for what was left waiting on the person
//   E.replayAgain  { op: seconds | (op) => seconds }: a moment with that
//               op, cut short by a reload less than that long after it
//               began, plays again from its start (scene.js)
(() => {
  // One element from an HTML string.
  const el = (html) => {
    const t = document.createElement("template");
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };
  // Text made safe to put in HTML.
  const esc = (s) =>
    String(s).replace(
      /[&<>"]/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
    );
  // The stage clock: real time less the time spent held.
  let heldMs = 0,
    heldFrom = null;
  const waiting = [];
  const stageNow = () =>
    performance.now() -
    heldMs -
    (heldFrom == null ? 0 : performance.now() - heldFrom);
  const pausers = [];
  // Holds the stage clock, or lets it run; tells E.pausers either way.
  const hold = (on) => {
    if (on === (heldFrom != null)) return;
    if (on) heldFrom = performance.now();
    else {
      heldMs += performance.now() - heldFrom;
      heldFrom = null;
    }
    for (const p of pausers)
      try {
        on ? p.pause?.() : p.resume?.();
      } catch (e) {
        console.error(e);
      }
    if (!on) for (const go of waiting.splice(0)) go();
  };
  // Resolves after ms of stage time: a hold pauses it.
  const sleep = (ms) =>
    new Promise((done) => {
      const until = stageNow() + Math.max(0, Number(ms) || 0);
      const check = () => {
        if (heldFrom != null) return waiting.push(check);
        const left = until - stageNow();
        if (left <= 0) done();
        else setTimeout(check, left);
      };
      check();
    });
  // Readers for values that come from outside (ops, the host): what kind of
  // value each one is. Object(v) returns an object unchanged and wraps a
  // primitive in a fresh object of its own type, so the wrapper says which
  // primitive it was. Each answers as `typeof` would: a number may be NaN or
  // infinite, and an object may be an array but is never null.
  const isPrimitive = (v) => Object(v) !== v;
  const is = {
    string: (v) => isPrimitive(v) && Object(v) instanceof String,
    number: (v) => isPrimitive(v) && Object(v) instanceof Number,
    boolean: (v) => v === true || v === false,
    function: (v) => v instanceof Function,
    object: (v) => !isPrimitive(v) && !(v instanceof Function),
  };

  const E = {
    el,
    esc,
    sleep,
    hold,
    held: () => heldFrom != null,
    pausers,
    is,
    state: { mode: "chat", chips: null },
    status: { mode: "replay", busy: false, visible: true },
    ops: {},
    whenLive: [],
    replayAgain: {},
  };
  // A replayed event is redrawn even if the host has gone live since it was
  // queued (scene.js sets `inReplay` while it handles one).
  E.inReplay = false;
  E.replaying = () => E.inReplay || E.status.mode !== "live";
  // Inputs for Bob; scene.js replaces this with its outbox.
  E.send = (name, data) => console.log("scene.send", name, data);
  window.E = E;
})();
