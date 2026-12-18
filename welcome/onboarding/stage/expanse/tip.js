// The globe's facts while it searches: like the tips on a game's
// loading screen, a card under its words that says it's still searching and
// shows one fact at a time, from what the model knows. The agent sends each
// fact as it's due (onboarding/parts/3-expanse/facts.ts) and closes the card
// as the zoom into the place begins.
//
// Ops (E.ops):
//   globe.tip {text}   the card rises with the fact, or the fact changes
//   globe.tip {}       the card sinks away
// Replayed, nothing: it only belongs to a wait that's over.
(() => {
  const E = window.E;
  const room = () => document.getElementById("room");
  let card = null;
  let swap = 0;
  let follow = 0;

  // It sits a little under the globe's words, however many lines they take;
  // in a frame too short for that, at the top, over the sky.
  function place() {
    if (!card) return;
    const r = room().getBoundingClientRect();
    const cap = document.getElementById("caption");
    const words = cap?.textContent.trim() ? cap.getBoundingClientRect() : null;
    const under = words ? words.bottom - r.top + 18 : r.height * 0.8;
    const top = under + card.offsetHeight + 12 <= r.height ? under : 16;
    card.style.top = `${Math.round(top)}px`;
  }

  function close() {
    const c = card;
    card = null;
    clearInterval(follow);
    if (!c) return;
    c.classList.add("out");
    setTimeout(() => c.remove(), 700);
  }

  function show(text) {
    if (!card) {
      card = E.el(`<div class="globe-tip" role="status" aria-live="polite">
        <div class="head"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="searching">Still searching</span><span class="sep" aria-hidden="true">·</span><span class="dyk">Did you know?</span></div>
        <p class="fact"></p>
        <div class="bar" aria-hidden="true"></div>
      </div>`);
      card.querySelector(".fact").textContent = text;
      room().appendChild(card);
      place();
      follow = setInterval(place, 300);
      void card.offsetWidth;
      card.classList.add("on");
      return;
    }
    // The fact fades out, changes, and fades back in.
    const fact = card.querySelector(".fact");
    const me = ++swap;
    fact.classList.add("swap");
    setTimeout(() => {
      if (me !== swap || !fact.isConnected) return;
      fact.textContent = text;
      fact.classList.remove("swap");
      place();
    }, 380);
  }

  E.ops["globe.tip"] = ({ text } = {}) => {
    if (E.replaying()) return;
    const t = E.is.string(text) ? text.trim() : "";
    if (t) show(t);
    else close();
  };

  window.GlobeTip = {
    /** The fact on the card now, or null with no card (for tests). */
    get text() {
      return card ? card.querySelector(".fact").textContent : null;
    },
  };
})();
