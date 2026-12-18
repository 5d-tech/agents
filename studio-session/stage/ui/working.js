// The working strip: while the artist works on a turn, a strip at the bottom
// of the studio (where the answer bar shows) says so, so the person sees
// their message or tap was taken. It shows the step the agent is on (the
// running tool's label, "Writing the part…") and, between steps, the artist's
// own working lines (set_persona working_lines), one at a time.
// It is derived from the event stream, never from a timer that outlives it:
//  - it shows only for a model turn: the scene's own `edit`,
//    `editor.opened` and `why` inputs run in code and never show it (Why?
//    shows its own "thinking" in the caption's bubble);
//  - nothing shows while replaying or when the scene isn't live;
//  - turnEnd, or the host's `busy: false` (a turn that lost its end), hides it.
(() => {
  const S = window.S;
  const el = document.querySelector("#working");
  const text = el.querySelector(".working-line");
  /** Scene inputs whose turns run in code, not on the model. */
  const QUIET = new Set(["edit", "editor.opened", "why"]);
  /** Waits this long before showing, so a quick turn doesn't flash it. */
  const SHOW_AFTER_MS = 400;
  /** How long a step's label holds before the artist's lines resume. */
  const STEP_MS = 4000;
  /** How long each of the artist's lines holds. */
  const LINE_MS = 5000;
  /** Tool labels that say nothing worth showing. */
  const SKIP = new Set(["Asking"]);

  let quietNext = false;
  let open = false;
  let showT;
  let tickT;
  let n = 0;
  let stepUntil = 0;

  const name = () => S.beat.persona?.name || "The studio";
  const lines = () => S.beat.persona?.lines ?? [];

  /** The line to show now: a recent step, else the next artist line. */
  function next() {
    if (Date.now() < stepUntil) return;
    const l = lines();
    text.textContent = l.length ? l[n++ % l.length] : `${name()} is working…`;
  }
  function tick() {
    clearTimeout(tickT);
    tickT = setTimeout(() => {
      next();
      tick();
    }, LINE_MS);
  }
  function show() {
    if (!open) return;
    el.hidden = false;
    el.querySelector(".working-dot").style.background =
      S.beat.persona?.color || "";
    text.textContent = `${name()} is working…`;
    tick();
  }
  function step(label) {
    stepUntil = Date.now() + STEP_MS;
    text.textContent = `${label.replace(/[.…]+$/, "")}…`;
    tick();
  }
  /** Tells undo (ui/history.js) whether the artist is mid-turn. */
  function working(on) {
    if (S.artistWorking === on) return;
    S.artistWorking = on;
    S.syncTransport?.();
  }
  function stop() {
    working(false);
    open = false;
    clearTimeout(showT);
    clearTimeout(tickT);
    stepUntil = 0;
    el.hidden = true;
  }

  S.eventHooks.push((p, _event, replay) => {
    if (replay || S.status.mode !== "live") return;
    if (p.type === "echoCommand") {
      quietNext = p.command?.type === "custom" && QUIET.has(p.command.name);
    } else if (p.type === "turnStart") {
      if (quietNext) {
        quietNext = false;
        return;
      }
      open = true;
      working(true);
      clearTimeout(showT);
      showT = setTimeout(show, SHOW_AFTER_MS);
    } else if (
      p.type === "toolCall" &&
      open &&
      p.status === "inProgress" &&
      p.title &&
      !SKIP.has(p.title)
    ) {
      step(p.title);
    } else if (p.type === "turnEnd") stop();
  });
  // A turn that lost its end still ends when the host says it's idle.
  const prev = S.onStatus;
  S.onStatus = () => {
    prev?.();
    if (!S.status.busy || S.status.mode !== "live") stop();
  };
})();
