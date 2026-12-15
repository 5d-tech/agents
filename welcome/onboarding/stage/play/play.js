// Playing again, after the welcome: air hockey, the globe or the beatmaker,
// opened from the talk when the person asks for one (the agent's `play`
// tool, onboarding/play/). While one is up, the talk steps aside, and a
// "Back to chat" button (or Esc) closes it here at once and tells the agent.
//
//   play.open {moment, back, close}   the talk steps aside and the button
//          shows. `back`: the input the button sends. `close`: the ops that
//          close the moment, run here on Back or by play.close
//   play.close   the moment's close ops, if it's still up, then the talk
//          comes back. Replayed: the same, at once
//   E.play.moment   what's up ("hockey", "globe", "beat"), or null
(() => {
  const room = document.getElementById("room");
  let open = null; // { moment, back, close }
  let button = null;

  function showButton(on) {
    if (on && !button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "play-back";
      button.innerHTML = `<span aria-hidden="true">←</span> Back to chat`;
      button.addEventListener("click", back);
      room.append(button);
      requestAnimationFrame(() => button?.classList.add("on"));
    }
    if (!on && button) {
      const b = button;
      button = null;
      b.classList.remove("on");
      setTimeout(() => b.remove(), 300);
    }
  }
  const onKey = (e) => {
    if (e.key !== "Escape" || e.target?.closest?.("input, textarea")) return;
    e.preventDefault();
    back();
  };

  /** Closes what's up: its ops, then the talk comes back. */
  async function shut() {
    if (!open) return null;
    const o = open;
    open = null;
    showButton(false);
    removeEventListener("keydown", onKey);
    E.clearCaption?.();
    await E.run(o.close);
    await E.talk?.away(false);
    return o;
  }
  // The button: closed here, now; the agent hears it after.
  async function back() {
    const o = await shut();
    if (o?.back) E.send(o.back, {});
  }

  E.ops["play.open"] = async ({ moment, back: input, close } = {}) => {
    await shut();
    open = {
      moment: E.is.string(moment) ? moment : "",
      back: E.is.string(input) ? input : "",
      close: Array.isArray(close) ? close : [],
    };
    await E.talk?.away(true);
    if (!E.replaying()) {
      showButton(true);
      addEventListener("keydown", onKey);
    }
  };
  E.ops["play.close"] = () => shut();
  // Reopened with one up: the button, once live.
  E.whenLive.push(() => {
    if (!open) return;
    showButton(true);
    addEventListener("keydown", onKey);
  });

  E.play = {
    get moment() {
      return open?.moment ?? null;
    },
  };
})();
