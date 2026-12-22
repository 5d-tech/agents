// Scenes that only speak: the blob (the kit's Pr) in its own world, saying
// its line, with no renderer: the lead ("Imagine an agent that…") and the
// end ("anything, really."), as the last flash washes back to the waves.

/** A moment of the blob in its world: it goes to `spot` (fractions of the
 * room, and a size in px) and says its line, `sayAt` seconds in. `stay`:
 * it stays where it is instead, only easing to the spot's size, and its
 * form changes over `formS` seconds (as the lead, so the reel starts on
 * the blob as it was, with no move to a starting place). */
export function spokenScene({
  id,
  cat = "",
  hue = null,
  beats = 4,
  spot = [0.5, 0.44, 140],
  form = "blob",
  energy = 0.5,
  hold,
  flight = 0.7,
  sayAt = 0,
  carry = false,
  stay = false,
  formS = 0,
}) {
  return {
    id,
    cat,
    hue,
    beats,
    blob: "pr",
    enter(_R, seg) {
      seg.went = false;
      seg.said = false;
      seg.morph = null;
    },
    // it moves once the cut that brought it in is done (a scene closing
    // into the blob keeps it in place until then)
    update(t, _dt, R, seg) {
      if (!seg.said && t >= sayAt) {
        seg.said = true;
        R.say(seg.words, { lead: seg.lead, hold: hold ?? beats * 800 + 300 });
      }
      const P = window.Pr;
      // its form, from what it was to the new one, a little at a time
      const m = seg.morph;
      if (m) {
        const k = Math.min(1, (t - m.t0) / formS);
        const e = k * k * (3 - 2 * k);
        const w = {};
        for (let i = 2; i < 16; i++)
          w[i] = (m.from[i] || 0) + ((m.to[i] || 0) - (m.from[i] || 0)) * e;
        P.want = w;
        if (k >= 1) seg.morph = null;
      }
      if (seg.went || t < (seg.cut?.close ? (seg.cut.dur ?? 0.6) : 0)) return;
      seg.went = true;
      P.hue = null;
      const from = { ...P.want };
      P.become(form);
      if (formS > 0) seg.morph = { from, to: { ...P.want }, t0: t };
      const [x, y, size] = spot;
      // staying: where it is, growing or shrinking on its soft spring
      if (stay) P.resize(size);
      // carrying on: it keeps the way it was moving and curves round into
      // its spot on its soft spring, as anything with weight would
      else if (carry) P.at(x, y, size);
      else P.path([[x, y]], flight, size);
      window.Mood?.set(
        hue == null
          ? { energy, hue: null, tone: "calm", ease: 1 }
          : { energy, hue, ease: 0.6 },
      );
    },
  };
}

/** The lead: the blob where the world left it, "Imagine an agent that…",
 * easing into a bloom. The first scene's cut opens on it wherever it is. */
export const leadScene = () =>
  spokenScene({
    id: "lead",
    beats: 3,
    spot: [0.5, 0.42, 120],
    form: "bloom",
    energy: 0.42,
    hold: 2500,
    stay: true,
    formS: 1.8,
  });

/** The end: back to the middle of the blob's world, calm. The blob drifts
 * there while the last flash washes off, and its line lands as the waves
 * clear. */
export const endScene = () =>
  spokenScene({
    id: "end",
    beats: 4,
    spot: [0.5, 0.44, 140],
    form: "blob",
    energy: 0.3,
    hold: 2400,
    flight: 1.6,
    sayAt: 0.7,
    carry: true,
  });
