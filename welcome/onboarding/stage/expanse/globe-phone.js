// Where everything goes round the globe on a phone, in px of the room: the
// one place that works it out, for the globe (globe.js), its card (panel.js)
// and the styles (globe.css and panel.css, by the custom properties it sets
// on the room). In the wide layout none of it is used.
//
//   GlobePhone.lay()   {
//     w, h
//     globe: {d, cy}   whole, while it talks and while they pick: how wide
//                      with its glow, and its middle's height
//     words            the top of the words under it
//     chips, confirm   the tops of "Or try" and Confirm: their room is kept
//                      from the start, so nothing moves when they appear
//     card: {top, bottom}   a place's card, under the mute
//     go               the top of Continue, under the card
//     small: {d, cy}   the globe under that
//   }
(() => {
  const room = () => document.getElementById("room");
  const SIDE = 0.92; // the globe, of the width
  const CARD = 0.62; // the card's foot, of the height
  const UNDER_MUTE = 52;
  const BUTTON = 48;
  const WORDS = 100; // three rows and the label
  // The least it's drawn at: on a very short screen the words lie over it.
  const LEAST = 120,
    LEAST_SMALL = 56;
  let made = null;
  let at = 0;

  function lay() {
    const t = performance.now();
    const w = room().clientWidth || innerWidth,
      h = room().clientHeight || innerHeight;
    if (made && made.w === w && made.h === h && t - at < 300) return made;
    at = t;
    // The host's message box reaches over the scene's foot.
    const box =
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          "--scene-safe-area-inset-bottom",
        ),
      ) || 0;
    const foot = h - box - 12;
    const confirm = foot - BUTTON;
    const list = room().querySelector(".globe-pick .chips");
    const chips = confirm - 14 - (list?.offsetHeight || 104);
    const words = chips - 8 - WORDS;
    // (played again after the welcome, "Back to chat" is up there too)
    const back = document.querySelector(".play-back");
    const pill = back ? back.offsetTop + back.offsetHeight + 6 : 0;
    const top = Math.max(16, pill);
    const cardTop = Math.max(UNDER_MUTE, pill);
    const free = words - 10 - top;
    const d = Math.min(SIDE * w, Math.max(LEAST, free));
    const bottom = Math.round(CARD * h);
    const go = bottom + 12;
    const from = go + BUTTON + 12;
    const small = Math.max(LEAST_SMALL, h - box - 8 - from);
    made = {
      w,
      h,
      globe: { d, cy: top + Math.max(free, d) / 2 },
      words,
      chips,
      confirm,
      card: { top: cardTop, bottom },
      go,
      small: { d: small, cy: h - box - 8 - small / 2 },
    };
    const s = room().style;
    for (const [name, v] of Object.entries({ words, chips, confirm, go }))
      s.setProperty(`--globe-${name}`, `${Math.round(v)}px`);
    s.setProperty("--card-top", `${cardTop}px`);
    s.setProperty("--card-height", `${bottom - cardTop}px`);
    return made;
  }
  window.GlobePhone = { lay };
})();
