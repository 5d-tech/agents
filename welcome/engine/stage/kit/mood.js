// The mood bus: one state for how the presence feels, which everything on
// screen reads every frame. Writers set where it's going and how long to
// take; it eases there and never jumps.
//
//   Mood.set({ energy, tone, making, hue, ease })   aim at a new mood; ease is in
//                                              seconds (default 1.5, 0 for at once).
//                                              Only the fields given change. `hue`
//                                              (degrees) is a colour of the scene's,
//                                              apart from the tone: it holds through
//                                              tone changes until `hue: null` gives
//                                              the colour back to the tone. The
//                                              music hears only energy and tone.
//   Mood.snap()                                land on the current aim at once
//   Mood.energy                                0..1, eased: how worked up it is
//   Mood.excite                                0..1, eased: energy above rest
//                                              (REST), which is what readers scale by,
//                                              so at rest everything looks as it did
//                                              before there was a mood
//   Mood.hue                                   the colour, eased (degrees): the
//                                              tone's, or the one set with `hue`
//   Mood.tone                                  the tone aimed at, one of TONES
//   Mood.making                                0..1, eased: something is being made
//   Mood.TONES, Mood.REST
//   Mood.listen(fn)                            fn({ energy, tone, ease }) with every aim
//                                              (energy and tone as aimed, not eased):
//                                              for what follows the mood on its own
//                                              terms, like the music (kit/sound.js)
//
// Readers: the world (world.js: waves, ripples) and the presence (presence.js:
// shape, churn, colour, rings). Writers: scene ops (`mood`, scene.js) and the
// companion while something cooks (companion.js sets `making`).
(() => {
  // Each tone is a colour and the shapes the presence churns through when
  // it's worked up. `swing` is how far its colour wanders, at full energy.
  // The colours are Agency's warm orange (its brand is about 9°).
  const TONES = {
    calm: { hue: 20, swing: 12, forms: ["orb", "blob"] },
    excited: {
      hue: 20,
      swing: 40,
      forms: ["star", "spike", "bloom", "wobble", "blob"],
    },
    playful: { hue: 26, swing: 30, forms: ["wobble", "bloom", "blob"] },
    focused: { hue: 14, swing: 10, forms: ["halo", "orb"] },
    making: { hue: 22, swing: 24, forms: ["blob", "bloom", "wobble"] },
  };
  // Where energy rests: the world's look before there was a mood.
  const REST = 0.15;

  const now = () => performance.now();
  // One eased number: from where it was to where it's going, over dur
  // seconds, on a smoothstep, so it starts and lands gently.
  const track = (v) => ({ from: v, to: v, t0: 0, dur: 0 });
  const at = (tr, t) => {
    const span = tr.dur * 1000;
    if (span <= 0 || t >= tr.t0 + span) return tr.to;
    const k = Math.max(0, (t - tr.t0) / span);
    return tr.from + (tr.to - tr.from) * k * k * (3 - 2 * k);
  };
  const aim = (tr, to, dur, t) => {
    tr.from = at(tr, t);
    tr.to = to;
    tr.t0 = t;
    tr.dur = dur;
  };

  const energy = track(REST);
  const hue = track(TONES.calm.hue);
  const making = track(0);
  let tone = "calm";
  let held = null; // a colour set apart from the tone (`hue`), or null

  const clamp = (v) => Math.max(0, Math.min(1, v));
  const listeners = new Set();

  const Mood = {
    TONES,
    REST,
    set({ energy: e, tone: tn, making: mk, hue: h, ease = 1.5 } = {}) {
      const t = now();
      const dur = Math.max(0, Number(ease) || 0);
      if (Number.isFinite(e)) aim(energy, clamp(e), dur, t);
      if (tn && TONES[tn]) tone = tn;
      if (Number.isFinite(h)) held = h;
      else if (h === null) held = null;
      if ((tn && TONES[tn]) || h !== undefined) {
        // The colour takes the short way round.
        const from = at(hue, t);
        let to = held ?? TONES[tone].hue;
        while (to - from > 180) to -= 360;
        while (from - to > 180) to += 360;
        if (to !== hue.to) aim(hue, to, dur, t);
      }
      // Making comes and goes over a second, whatever the ease.
      if (mk === true || mk === false) aim(making, mk ? 1 : 0, 1, t);
      const aimed = { energy: energy.to, tone, ease: dur };
      for (const fn of listeners) {
        try {
          fn(aimed);
        } catch (e) {
          console.warn("mood listener:", e);
        }
      }
    },
    listen(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    snap() {
      for (const tr of [energy, hue, making]) tr.dur = 0;
    },
    get energy() {
      return at(energy, now());
    },
    get excite() {
      return clamp((at(energy, now()) - REST) / (1 - REST));
    },
    get hue() {
      return at(hue, now());
    },
    get tone() {
      return tone;
    },
    get making() {
      return at(making, now());
    },
  };
  window.Mood = Mood;
})();
