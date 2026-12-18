// The globe's message box: where they answer the globe, in
// its look (globe.css). A field to type in, a send arrow, and suggestions
// under it. The cursor goes to the field when it appears, so they can just
// type.
//
// Ops (E.ops):
//   ask {placeholder, chips: [label…], input}   the box rises; Enter or the
//                     arrow sends `input` with { said, chip: false }; a
//                     suggestion sends it at once with { said: label, chip: true }.
//                     Either way what they said shows under the caption, and
//                     the box sinks away
//   ask {…, continue: label, next}   a Continue button under it too, which
//                     sends `next` (default "part.continue") and takes it all away
//   ask {continue: label, field: false}   only Continue (after their
//                     extra place, moving on isn't optional)
//   ask.close         it sinks away (if it's still up)
// Replayed, it waits for the scene to be live; closed later in the log (they
// answered), it doesn't come back.
(() => {
  const E = window.E;
  const room = () => document.getElementById("room");
  let box = null;
  let waiting = null;

  const ARROW = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`;

  function open(o = {}) {
    close(true);
    const chips = Array.isArray(o.chips) ? o.chips.map(String) : [];
    const input = String(o.input || "part.ask");
    const withField = o.field !== false;
    const go = o.continue ? String(o.continue) : "";
    box =
      E.el(`<div class="globe-ask${withField ? "" : " only-continue"}" role="group" aria-label="Your answer">
      ${
        withField
          ? `<div class="field">
        <input type="text" maxlength="120" autocomplete="off" aria-label="Your answer" placeholder="${E.esc(o.placeholder || "")}">
        <button type="button" class="send" aria-label="Send">${ARROW}</button>
      </div>
      <div class="chips">${chips.map((c) => `<button type="button">${E.esc(c)}</button>`).join("")}</div>`
          : ""
      }
      ${go ? `<div class="continue"><button type="button">${E.esc(go)}</button></div>` : ""}
    </div>`);
    room().append(box);
    const me = box;
    const field = me.querySelector("input");
    me.querySelector(".continue button")?.addEventListener("click", () => {
      if (box !== me || me.classList.contains("out")) return;
      E.send(String(o.next || "part.continue"), {});
      // The globe's words go with the press, not after the agent answers,
      // so they never stay floating.
      E.clearCaption?.();
      close();
    });
    const answer = (said, chip) => {
      if (box !== me || me.classList.contains("out")) return;
      E.send(input, { said, chip });
      E.youSaid(said);
      close();
    };
    // No <form>: a scene's frame is sandboxed without forms, so a form's
    // submit is blocked before it fires. Enter and the arrow send instead.
    const submit = () => {
      const said = field.value.trim();
      if (said) answer(said, false);
    };
    field?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        submit();
      }
    });
    me.querySelector(".send")?.addEventListener("click", submit);
    field?.addEventListener("input", () =>
      me.classList.toggle("has-text", !!field.value.trim()),
    );
    me.querySelectorAll(".chips button").forEach((b) => {
      b.addEventListener("click", () => answer(b.textContent, true));
    });
    requestAnimationFrame(() => {
      me.classList.add("on");
      try {
        (field ?? me.querySelector(".continue button"))?.focus({
          preventScroll: true,
        });
      } catch {}
    });
  }

  function close(now = false) {
    if (!box) return;
    const b = box;
    box = null;
    if (now) return b.remove();
    b.classList.add("out");
    setTimeout(() => b.remove(), 700);
  }

  E.ops.ask = (o) => {
    if (E.replaying()) {
      waiting = o;
      return;
    }
    waiting = null;
    open(o);
  };
  E.ops["ask.close"] = () => {
    waiting = null;
    close(E.replaying());
  };
  E.whenLive.push(() => {
    if (!waiting) return;
    const o = waiting;
    waiting = null;
    open(o);
  });
})();
