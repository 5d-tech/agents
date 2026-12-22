// Where to answer, while the agent waits for an answer (reply.css): Agency's
// own message box glows, and the suggested answers sit on the right just
// over it, to pick instead of typing. A pick goes to the agent as a scene
// input; it shows as their bubble once the log has it (`said`, scene.js), as
// what they type does, and then both go.
//
// The message box is Agency's, outside the scene, and the scene can't reach
// it. What it knows is how far the box comes up over the scene: the
// safe-area inset (Portal.md, "Safe area"), kept up to date as a long draft
// grows. Its width isn't given: in Agency's layout it's centred, 800px at
// most, and 16px from each side on a phone (reply.css). The glow is drawn
// under where it is, so what shows is the light round its upper half. On a
// host that draws nothing over the scene, it rises from the bottom edge.
//
// Ops:
//   reply.ask {input, choices: [{id, label}]}   the glow and the
//          suggestions show; a pick sends `input` with {choice, said}, once.
//          Replayed, they're there until an answer follows in the log, so a
//          reload brings an unanswered question back
//   reply.close            they go
//
// window.Reply: { close(), open } (open: whether they show, for tests)
(() => {
  const { chat, toBottom } = window.Chat;
  const glow = E.el(`<div class="reply-glow" aria-hidden="true"><i></i></div>`);
  chat.append(glow);
  let row = null;

  function close() {
    glow.classList.remove("on");
    row?.remove();
    row = null;
  }

  // Sends a pick, once. The row stays, quiet, until the answer shows.
  function answer(input, data) {
    if (!row || row.classList.contains("sent")) return;
    row.classList.add("sent");
    for (const b of row.querySelectorAll("button")) b.disabled = true;
    E.send(input, data);
  }

  E.ops["reply.ask"] = ({ input, choices } = {}) => {
    close();
    if (!E.is.string(input)) return;
    row = E.el(
      `<div class="reply" role="group" aria-label="Suggested replies"></div>`,
    );
    for (const c of Array.isArray(choices) ? choices : []) {
      if (!E.is.string(c?.id) || !E.is.string(c?.label)) continue;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "reply-choice";
      b.textContent = c.label;
      b.addEventListener("click", () =>
        answer(input, { choice: c.id, said: c.label }),
      );
      row.append(b);
    }
    chat.append(row);
    glow.classList.add("on");
    toBottom();
  };
  E.ops["reply.close"] = close;

  window.Reply = {
    close,
    get open() {
      return !!row;
    },
  };
})();
