// The beatmaker's arranger: what Amplify does to their beat.
//
// One file for both sides, a plain script that sets `globalThis.BeatArrange`:
// the agent (onboarding/beat/part.ts) imports it, picks the moves for each
// press (a recipe) and keeps the result; the scene (onboarding/stage/beat/)
// loads it too, so a tap after Amplify re-arranges at once with the same
// recipe, without a turn. The same beat and recipe always give the same
// arrangement.
//
// Amplify is what this agent demonstrates: that an agent can turn what
// someone made into something spectacular. So it arranges their beat as a
// producer would, each press a clear step up, and their beat stays
// recognisably theirs:
//   - judged first: a messy beat is cleaned up keeping their best hits; a
//     good one is kept whole;
//   - their rhythm becomes the hook: the bass plays their kick, the lead's
//     rhythm comes from their kick and snare;
//   - four bars, arranged: the harmony moves (Am F C G, sevenths, voices
//     led smoothly, an E7 turnaround), bar 4 builds (a snare roll, a filter
//     sweep, a reverse swell) and drops out for a beat before the downbeat;
//   - groove: swing per level, hats accented, the snare laid back, ghost
//     notes against their pattern, played like a person (seeded);
//   - mix moves: more space, width, drive and pump with each level.
//
// The moves (`MOVES`) are the menu the agent picks from; for now it takes
// `movesFor(level)`, and later the model can choose among them.
//
//   BeatArrange.INSTR            the instruments: { name, group, role, color }
//   BeatArrange.judge(rows)      { score, good, why }
//   BeatArrange.movesFor(level)  the moves for a press (1..5)
//   BeatArrange.build(rows, recipe)   the arrangement (below)
//   BeatArrange.key(rows)        a key for their beat
// rows: [{ id, steps: bool[16] }]. recipe: { level, moves }.
// The arrangement: { level, good, moves, swing, rows: [{ id, added }],
//   bars: [[{ id, cells: (cell | null)[16] }] x4], harmony: [[seg]] x4,
//   fx: [{ bar, step, kind }], mix: { width, space, drive, pump, laid } }
// cell: { vel, src: "you" | "agent", roll?, note?, nudge? (of a step) }
// seg: { from (step), name, root (MIDI), notes (MIDI[]) }
(() => {
  const STEPS = 16;
  const LEVELS = 5;
  // Amplify is pressed twice, each a big step up: to level 3 (their beat
  // with a full band round it), then 5 (the max-out: the hook, the build and
  // the drop, all held back till then).
  const PRESSES = [3, 5];
  /** The level the next press goes to, after `level`. */
  const nextLevel = (level) => PRESSES.find((l) => l > level) ?? LEVELS;
  const AMP_ROWS = 13;
  const MAX_ROWS = 10;

  const INSTR = {
    kick: { name: "Kick", group: "Drums", role: "kick", color: "#ff5c8a" },
    snare: { name: "Snare", group: "Drums", role: "snare", color: "#ff8a5c" },
    clap: { name: "Clap", group: "Drums", role: "snare", color: "#ffb057" },
    hat: { name: "Hi-hat", group: "Drums", role: "hat", color: "#ffd65c" },
    openhat: {
      name: "Open hat",
      group: "Drums",
      role: "open",
      color: "#e3e46a",
    },
    shaker: {
      name: "Shaker",
      group: "Percussion",
      role: "shaker",
      color: "#b6ec6a",
    },
    rim: {
      name: "Rimshot",
      group: "Percussion",
      role: "perc",
      color: "#7fe08a",
    },
    conga: {
      name: "Conga",
      group: "Percussion",
      role: "perc",
      color: "#5fdcb0",
    },
    tom: { name: "Tom", group: "Percussion", role: "tom", color: "#52d6d6" },
    cowbell: {
      name: "Cowbell",
      group: "Percussion",
      role: "perc",
      color: "#6cc6ff",
    },
    bass: { name: "Bass", group: "Bass", role: "bass", color: "#5c8dff" },
    sub: { name: "808", group: "Bass", role: "bass", color: "#7b6cff" },
    keys: { name: "Keys", group: "Melody", role: "chords", color: "#a46cff" },
    pad: { name: "Pad", group: "Melody", role: "pad", color: "#d06cff" },
    pluck: { name: "Pluck", group: "Melody", role: "lead", color: "#ff6ce0" },
  };
  const MELODIC = new Set(["bass", "chords", "pad", "lead"]);
  const role = (id) => INSTR[id]?.role;

  // ── Harmony ──
  // A minor. Their beat alone sits on Am; Amplify moves it through the
  // progression, richer with each level.
  const CHORDS = {
    Am: [57, 60, 64],
    Am7: [55, 57, 60, 64],
    Am9: [55, 59, 60, 64],
    F: [53, 57, 60],
    Fmaj7: [53, 57, 60, 64],
    Fmaj9: [55, 57, 60, 64],
    C: [52, 55, 60],
    Cadd9: [52, 55, 60, 62],
    G: [55, 59, 62],
    G6: [55, 59, 62, 64],
    Gsus: [55, 60, 62],
    E7: [52, 56, 59, 62],
    Dm7: [53, 57, 60, 62],
  };
  const ROOTS = { A: 45, F: 41, C: 48, G: 43, E: 40, D: 50 };
  const rootOf = (name) => ROOTS[name[0]] - (name[0] === "D" ? 12 : 0);
  const PENTA = [57, 60, 62, 64, 67, 69, 72, 74, 76];
  const SCALE = [0, 2, 3, 5, 7, 8, 10]; // A natural minor, from A

  // The bars' chords, by level: [bar][segment] names.
  function progression(m) {
    if (m.has("turnaround"))
      return [["Am9"], ["Fmaj7"], ["Cadd9"], ["G6", "E7"]];
    if (m.has("sevenths")) return [["Am7"], ["Fmaj7"], ["C"], ["G"]];
    return [["Am"], ["F"], ["C"], ["G"]];
  }
  // Each chord voiced near the one before (smooth voice leading), kept
  // between G3 and C5.
  function voice(names, lead) {
    let prev = null;
    return names.map((bar) =>
      bar.map((name, k) => {
        let notes = CHORDS[name].slice();
        if (lead && prev) {
          let best = notes,
            cost = Infinity;
          for (let i = 0; i < notes.length; i++) {
            const up = notes
              .map((n, j) => n + (j < i ? 12 : 0))
              .sort((a, b) => a - b);
            for (const v of [up, up.map((n) => n - 12)]) {
              if (v[0] < 52 || v[v.length - 1] > 74) continue;
              const c = v.reduce(
                (sum, n) => sum + Math.min(...prev.map((p) => Math.abs(p - n))),
                0,
              );
              if (c < cost) (cost = c), (best = v);
            }
          }
          notes = best;
        }
        prev = notes;
        return { from: k === 0 ? 0 : 8, name, root: rootOf(name), notes };
      }),
    );
  }
  const AM = [[{ from: 0, name: "Am", root: 45, notes: CHORDS.Am }]];
  /** The chord at a step of a bar. */
  function chordAt(harmony, bar, s) {
    const segs = (harmony || AM)[bar % (harmony || AM).length];
    let c = segs[0];
    for (const g of segs) if (s >= g.from) c = g;
    return c;
  }
  /** A degree of the pentatonic, pulled onto the chord on the beat. */
  function leadNote(deg, chord, s) {
    const n = PENTA[Math.max(0, Math.min(PENTA.length - 1, deg))];
    if (s % 4 === 0 && chord) {
      const pcs = chord.notes.map((c) => c % 12);
      for (let k = 0; k < 6; k++) {
        if (pcs.includes((n - k + 120) % 12)) return n - k;
        if (pcs.includes((n + k) % 12)) return n + k;
      }
    }
    return n;
  }
  /** The note a melodic row plays on a step, if the cell doesn't say. */
  function noteFor(id, cell, harmony, bar, s) {
    if (cell?.note) return cell.note;
    const c = chordAt(harmony, bar, s);
    const r = role(id);
    if (r === "bass") return id === "sub" ? c.root - 12 : c.root;
    if (r === "lead") return leadNote(cell?.deg ?? (s * 3) % 7, c, s);
    return 0;
  }

  // ── Helpers ──
  function seeded(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const count = (steps) => steps.reduce((n, on) => n + (on ? 1 : 0), 0);
  const idx = (steps) => steps.flatMap((on, i) => (on ? [i] : []));
  const hashRows = (rows) =>
    rows.reduce(
      (h, r) =>
        r.steps.reduce(
          (x, on, i) => (x * 31 + (on ? i + 7 : 3) + r.id.length) >>> 0,
          h,
        ),
      17,
    );
  /** Their beat as a short key: "kick:y...y...|snare:....y..." */
  const key = (rows) =>
    rows
      .map((r) => `${r.id}:${r.steps.map((on) => (on ? "y" : ".")).join("")}`)
      .join("|");

  // ── Judging ──
  function judge(rows) {
    let s = 78;
    const why = [];
    const filled = rows.filter((r) => count(r.steps) > 0);
    if (filled.length < 2) (s -= 15), why.push("only one row");
    for (const r of filled) {
      const n = count(r.steps),
        ro = role(r.id),
        name = INSTR[r.id].name;
      if (n >= 13) (s -= 10), why.push(`${name} on almost every step`);
      if (ro === "kick") {
        if (!r.steps[0]) (s -= 8), why.push("no kick on the 1");
        if (n > 7) (s -= 8), why.push("busy kick");
      }
      if (ro === "snare") {
        if (!(r.steps[4] || r.steps[12]))
          (s -= 10), why.push(`${name} off the backbeat`);
        if (n > 6) (s -= 8), why.push(`busy ${name.toLowerCase()}`);
      }
      if (ro === "bass" && n > 10) (s -= 6), why.push("busy bass");
      if (ro === "chords" && n > 8) (s -= 6), why.push("busy keys");
      if (ro === "open" && n > 4) (s -= 5), why.push("too many open hats");
      if ((ro === "perc" || ro === "tom") && n > 6)
        (s -= 5), why.push(`busy ${name.toLowerCase()}`);
    }
    const k = rows.find((r) => role(r.id) === "kick"),
      sn = rows.find((r) => role(r.id) === "snare");
    if (k && sn && k.steps.filter((on, i) => on && sn.steps[i]).length >= 2)
      (s -= 6), why.push("kick and snare on top of each other");
    let same = 0;
    for (let i = 0; i < filled.length; i++)
      for (let j = i + 1; j < filled.length; j++)
        if (
          count(filled[i].steps) >= 4 &&
          filled[i].steps.every((on, x) => on === filled[j].steps[x])
        )
          same++;
    if (same)
      (s -= Math.min(12, same * 6)), why.push("rows copying each other");
    const avg =
      filled.reduce((n, r) => n + count(r.steps), 0) /
      Math.max(1, filled.length);
    if (avg > 9) (s -= 10), why.push("everything at once");
    return { score: s, good: s >= 70, why };
  }

  // Their hits, best first by `pref`, at most `max`.
  function pickKeep(hits, pref, max) {
    const rank = (s) => {
      const i = pref.indexOf(s);
      return i < 0 ? 50 + s : i;
    };
    return [...hits]
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, max)
      .sort((a, b) => a - b);
  }
  const DEFAULTS = {
    kick: [0, 8, 10],
    snare: [4, 12],
    hat: [0, 2, 4, 6, 8, 10, 12, 14],
    open: [14],
    shaker: [1, 3, 5, 7, 9, 11, 13, 15],
    perc: [3, 11, 14],
    tom: [7, 15],
    bass: [0, 3, 8, 11],
    chords: [0, 6, 10],
    pad: [0],
    lead: [0, 3, 6, 10, 12],
  };

  // A messy row, cleaned up for its role, keeping their best hits.
  function fixRow(r) {
    const ro = role(r.id);
    const hits = idx(r.steps);
    const cells = new Array(STEPS).fill(null);
    const you = (s, vel) => (cells[s] = { vel, src: "you" });
    const agent = (s, vel) => {
      if (!cells[s]) cells[s] = { vel, src: "agent" };
    };
    if (!hits.length) {
      for (const s of DEFAULTS[ro])
        agent(s, ro === "hat" || ro === "shaker" ? 0.45 : 0.8);
      return cells;
    }
    if (ro === "kick") {
      const keep =
        hits.length > 5 ? pickKeep(hits, [0, 8, 10, 6, 3, 11, 14, 7], 4) : hits;
      keep.forEach((s) => {
        you(s, s % 4 === 0 ? 0.95 : 0.8);
      });
      agent(0, 0.95);
    } else if (ro === "snare") {
      for (const s of [4, 12]) r.steps[s] ? you(s, 0.9) : agent(s, 0.9);
      const others = hits.filter((s) => s !== 4 && s !== 12);
      (others.length <= 2
        ? others
        : pickKeep(others, [14, 7, 9, 15, 2], 1)
      ).forEach((s) => {
        you(s, 0.3);
      });
    } else if (ro === "hat") {
      hits.forEach((s) => {
        you(s, s % 4 === 0 ? 0.8 : 0.6);
      });
      if (hits.length < 12) for (let s = 0; s < STEPS; s += 2) agent(s, 0.45);
    } else if (ro === "open") {
      const keep = hits.filter((s) => s % 4 === 2).slice(-2);
      keep.forEach((s) => {
        you(s, 0.7);
      });
      if (!keep.length) agent(14, 0.7);
    } else if (ro === "shaker") {
      hits.forEach((s) => {
        you(s, 0.65);
      });
      if (hits.length < 6) for (let s = 1; s < STEPS; s += 2) agent(s, 0.25);
    } else if (ro === "perc" || ro === "tom") {
      const keep =
        hits.length > 4
          ? pickKeep(hits, [3, 14, 11, 6, 7, 10, 15, 2], 3)
          : hits;
      hits.forEach((s) => {
        you(s, keep.includes(s) ? 0.65 : 0.25);
      });
    } else if (ro === "bass") {
      const keep =
        hits.length > 8
          ? pickKeep(hits, [0, 3, 8, 11, 6, 10, 14, 7, 2, 12], 7)
          : hits;
      keep.forEach((s) => {
        you(s, 0.85);
      });
      agent(0, 0.85);
    } else if (ro === "chords") {
      const keep =
        hits.length > 6 ? pickKeep(hits, [0, 6, 10, 3, 8, 14], 4) : hits;
      hits.forEach((s) => {
        you(s, keep.includes(s) ? 0.8 : 0.3);
      });
    } else if (ro === "pad") {
      r.steps[0] ? you(0, 0.8) : agent(0, 0.8);
    } else if (ro === "lead") {
      const keep =
        hits.length > 9
          ? pickKeep(hits, [0, 3, 6, 10, 12, 8, 14, 2, 4], 7)
          : hits;
      hits.forEach((s) => {
        you(s, keep.includes(s) ? 0.75 : 0.3);
      });
    }
    return cells;
  }

  // ── The moves ──
  // Each press adds to the last. The agent picks a recipe from these.
  const MOVES = {
    1: ["clean", "basics", "harmony", "groove"],
    2: [
      "bass",
      "pad",
      "sevenths",
      "ghosts",
      "rolls",
      "walk",
      "laid",
      "riser",
      "space",
    ],
    3: ["keys", "openhat", "clap", "voicelead", "crash"],
    4: [
      "lead",
      "build",
      "gap",
      "sweep",
      "reverse",
      "sub",
      "conga",
      "shaker",
      "sixteenths",
      "doublekick",
      "octaves",
      "turnaround",
      "wide",
      "riser2",
    ],
    // the max-out: everything, and the drop
    5: ["toms", "eighths", "offbeats", "impact", "answer", "drop"],
  };
  function movesFor(level) {
    const out = [];
    for (let l = 1; l <= Math.max(1, Math.min(LEVELS, level)); l++)
      out.push(...MOVES[l]);
    return out;
  }

  // The lead's rhythm from theirs: their kicks, and their snares answered
  // an eighth later, so the hook grooves with what they made.
  function hookRhythm(rows) {
    const k = rows.find((r) => role(r.id) === "kick"),
      sn = rows.find((r) => role(r.id) === "snare");
    const set = new Set([0]);
    if (k)
      idx(k.steps).forEach((s) => {
        set.add(s);
      });
    if (sn)
      idx(sn.steps).forEach((s) => {
        set.add((s + 2) % STEPS);
      });
    let out = [...set].sort((a, b) => a - b);
    if (out.length > 7) out = pickKeep(out, [0, 3, 6, 10, 12, 8, 14, 2], 6);
    if (out.length < 4)
      out = [...new Set([...out, ...DEFAULTS.lead])]
        .sort((a, b) => a - b)
        .slice(0, 6);
    return out;
  }
  // A motif: degrees that move by small steps, with one leap, seeded.
  function motif(n, rnd) {
    let deg = 3 + Math.floor(rnd() * 3);
    const out = [];
    const leap = 1 + Math.floor(rnd() * Math.max(1, n - 2));
    for (let i = 0; i < n; i++) {
      out.push(deg);
      const step =
        i === leap
          ? rnd() < 0.5
            ? 3
            : -3
          : [-1, 1, 1, -1, 2, -2][Math.floor(rnd() * 6)];
      deg = Math.max(0, Math.min(8, deg + step));
    }
    return out;
  }

  function build(rows, recipe) {
    const level = Math.max(1, Math.min(LEVELS, recipe?.level ?? 1));
    const m = new Set(recipe?.moves ?? movesFor(level));
    const rnd = seeded(hashRows(rows) + level * 7919);
    const verdict = judge(rows);
    const keepAll = verdict.good || !m.has("clean");

    // The core bar: theirs as it is (a good beat), or cleaned up (a messy one).
    const core = rows.map((r) => ({
      id: r.id,
      added: false,
      cells: keepAll
        ? r.steps.map((on, s) =>
            on
              ? {
                  vel: role(r.id) === "pad" ? 0.8 : s % 4 === 0 ? 0.9 : 0.75,
                  src: "you",
                }
              : null,
          )
        : fixRow(r),
    }));
    // Empty rows still get a part.
    core.forEach((row) => {
      if (row.cells.some(Boolean)) return;
      for (const s of DEFAULTS[role(row.id)])
        row.cells[s] = { vel: 0.6, src: "agent" };
    });
    const has = (r) => core.some((row) => role(row.id) === r);
    const rowOf = (pred) => core.find((row) => pred(role(row.id), row.id));
    const add = (id, steps, vel) => {
      if (core.length >= AMP_ROWS || core.some((row) => row.id === id))
        return null;
      const cells = new Array(STEPS).fill(null);
      steps.forEach((s) => {
        cells[s] = { vel, src: "agent" };
      });
      const row = { id, added: true, cells };
      core.push(row);
      return row;
    };
    const fillIn = (row, steps, vel) =>
      row &&
      steps.forEach((s) => {
        if (!row.cells[s]) row.cells[s] = { vel, src: "agent" };
      });
    const kickHits = () => {
      const k = rowOf((r) => r === "kick");
      return k ? idx(k.cells.map(Boolean)) : [0, 8, 10];
    };

    // The basics around a thin beat: a backbeat, hats.
    if (m.has("basics") && core.length < 3) {
      if (!has("snare")) add("clap", [4, 12], 0.85);
      if (!has("hat") && !has("shaker")) add("hat", DEFAULTS.hat, 0.45);
    }
    // A bass on their kick, a pad under it all.
    if (m.has("bass") || rows.length < 3) {
      if (!has("bass")) add("bass", kickHits().slice(0, 6), 0.8);
      if (!has("hat") && !has("shaker")) add("hat", DEFAULTS.hat, 0.45);
    }
    if (m.has("pad") && !has("pad") && !has("chords")) add("pad", [0], 0.75);
    // A hook on top, in their rhythm; keys; open hats; a clap on their snare.
    if (m.has("lead") && !has("lead")) add("pluck", hookRhythm(rows), 0.7);
    if (m.has("keys") && !has("chords")) add("keys", [0, 6, 10], 0.62);
    if (m.has("openhat") && !has("open")) add("openhat", [6, 14], 0.5);
    if (m.has("clap") && !core.some((row) => row.id === "clap"))
      add("clap", [4, 12], has("snare") ? 0.5 : 0.85);
    // An 808 under the kick, congas, a shaker, hats in sixteenths.
    if (m.has("sub")) add("sub", kickHits().slice(0, 4), 0.8);
    if (m.has("conga") && !has("perc")) add("conga", [3, 7, 10, 14], 0.5);
    if (m.has("shaker") && !has("shaker"))
      add("shaker", [1, 3, 5, 7, 9, 11, 13, 15], 0.28);
    if (m.has("sixteenths"))
      fillIn(
        rowOf((r) => r === "hat"),
        [...Array(STEPS).keys()],
        0.22,
      );
    // Everything: toms for the fills, the lead in eighths, chords on the offbeats.
    if (m.has("toms")) add("tom", [], 0.6);
    if (m.has("eighths"))
      fillIn(
        rowOf((r) => r === "lead"),
        [0, 2, 4, 6, 8, 10, 12, 14],
        0.42,
      );
    if (m.has("offbeats"))
      fillIn(
        rowOf((r) => r === "chords"),
        [2, 14],
        0.45,
      );
    if (m.has("offbeats"))
      fillIn(
        rowOf((r) => r === "pad"),
        [0, 8],
        0.7,
      );

    // The drop (the max-out): their beat stays on top, and under and round it
    // everything goes: four on the floor under their kick, the 808 on every
    // beat, the lead running in sixteenths, chord stabs on the offbeats,
    // claps on two and four, open hats between.
    if (m.has("drop")) {
      fillIn(
        rowOf((r) => r === "kick"),
        [0, 4, 8, 12],
        0.95,
      );
      if (!has("bass")) add("sub", [0, 4, 8, 12], 0.85);
      else
        fillIn(
          rowOf((r) => r === "bass"),
          [0, 4, 8, 12],
          0.8,
        );
      fillIn(
        rowOf((r) => r === "lead"),
        [...Array(STEPS).keys()],
        0.4,
      );
      fillIn(
        rowOf((r) => r === "chords"),
        [2, 6, 10, 14],
        0.55,
      );
      if (!core.some((row) => row.id === "clap")) add("clap", [4, 12], 0.7);
      if (!has("open")) add("openhat", [2, 6, 10, 14], 0.42);
    }

    // Groove: hats accented on the beat and the eighths, the rest soft.
    if (m.has("groove"))
      core.forEach((row) => {
        if (role(row.id) !== "hat" && role(row.id) !== "shaker") return;
        row.cells.forEach((c, s) => {
          if (c && c.src === "agent")
            c.vel *= s % 4 === 0 ? 1.15 : s % 2 === 0 ? 0.95 : 0.7;
        });
      });
    // Played like a person: velocities a little uneven, the same each time.
    for (const row of core)
      row.cells.forEach((c) => {
        if (c) c.vel = Math.min(1, c.vel * (0.9 + rnd() * 0.16));
      });

    // ── Four bars ──
    const names = m.has("harmony")
      ? progression(m)
      : [["Am"], ["Am"], ["Am"], ["Am"]];
    const harmony = voice(names, m.has("voicelead"));
    const bars = [0, 1, 2, 3].map(() =>
      core.map((row) => ({
        id: row.id,
        cells: row.cells.map((c) => (c ? { ...c } : null)),
      })),
    );
    const find = (b, pred) => bars[b].find((row) => pred(role(row.id), row.id));
    const put = (b, row, s, vel, extra = {}) => {
      if (row && !row.cells[s]) row.cells[s] = { vel, src: "agent", ...extra };
    };
    const snareRow = (b) =>
      find(b, (r, id) => id === "snare") || find(b, (r) => r === "snare");
    const fx = [];

    // The hook: one motif, played as a call (bars 1 and 3) and an answer
    // (bar 2 moved up, bar 4 ending on the root).
    const motifs = [];
    for (let b = 0; b < 4; b++) {
      const lead = find(b, (r) => r === "lead");
      if (!lead) continue;
      const hits = idx(lead.cells.map(Boolean));
      if (!motifs.length) motifs.push(motif(hits.length, rnd));
      const base = motifs[0];
      hits.forEach((s, i) => {
        let deg = base[i % base.length];
        if (b === 1) deg = Math.min(8, deg + 1);
        if (b === 3 && i >= hits.length - 2)
          deg = i === hits.length - 1 ? 1 : 2;
        if (m.has("answer") && b === 3 && i < hits.length - 2)
          deg = Math.max(0, deg - 1);
        lead.cells[s].note = leadNote(deg, chordAt(harmony, b, s), s);
        if (m.has("octaves") && s % 4 === 0) lead.cells[s].oct = 1;
        // in the drop, the run leaps an octave on every other note
        if (m.has("drop") && s % 2 === 1) lead.cells[s].oct = 1;
      });
    }
    // The bass: their kick's rhythm on each chord's root; an octave up on
    // the offbeats; a walk into the next chord at the end of each bar.
    for (let b = 0; b < 4; b++) {
      for (const row of bars[b]) {
        const r = role(row.id);
        if (r !== "bass") continue;
        const hits = idx(row.cells.map(Boolean));
        hits.forEach((s) => {
          const c = chordAt(harmony, b, s);
          let n = row.id === "sub" ? c.root - 12 : c.root;
          if (m.has("octaves") && row.id !== "sub" && s % 4 === 3) n += 12;
          row.cells[s].note = n;
        });
        if (m.has("walk") && row.id !== "sub") {
          const next = chordAt(harmony, (b + 1) % 4, 0).root;
          // Before the gap, in a bar that has one.
          const lim = m.has("gap") && b === 3 ? 13 : 15;
          const last = hits.filter((s) => s >= 12 && s <= lim).pop();
          const at = last != null ? last : lim === 13 ? 13 : 14;
          if (!row.cells[at]) row.cells[at] = { vel: 0.7, src: "agent" };
          // The scale tone just below the next root, or a semitone under it.
          const below =
            [1, 2]
              .map((d) => next - d)
              .find((n) => SCALE.includes((((n - 45) % 12) + 12) % 12)) ??
            next - 1;
          row.cells[at].note = rnd() < 0.5 ? below : next - 1;
        }
      }
    }

    // Bar 4: a fill.
    const fr =
      find(3, (r) => r === "tom") ||
      snareRow(3) ||
      find(3, (r) => r === "perc");
    if (fr)
      [...(level >= 2 ? [12, 13] : []), 14, 15].forEach((s, i, a) => {
        fr.cells[s] = {
          vel: 0.45 + (i / a.length) * 0.45,
          src: fr.cells[s]?.src === "you" ? "you" : "agent",
        };
      });
    // The build: a snare roll climbing through bar 4.
    if (m.has("build")) {
      const sr = snareRow(3);
      if (sr)
        for (let s = 8; s < 14; s++)
          sr.cells[s] = {
            vel: 0.3 + (s - 8) * 0.1,
            src: sr.cells[s]?.src ?? "agent",
            roll: s >= 12 ? 1 : 0,
          };
    }
    // A tom run down the second half of bar 4.
    const tomRow = find(3, (r) => r === "tom");
    if (m.has("toms") && tomRow)
      [8, 9, 10, 11, 12, 13].forEach((s, i) => {
        tomRow.cells[s] = {
          vel: 0.4 + i * 0.09,
          src: "agent",
          note: 50 - i * 2,
        };
      });
    // Ghost notes against their snare, rolls on the hats, a kick that pushes.
    if (m.has("ghosts")) {
      for (const b of [1, 3])
        put(b, snareRow(b), [7, 9, 15][Math.floor(rnd() * 3)], 0.22);
      put(
        1,
        find(1, (r) => r === "kick"),
        14,
        0.7,
      );
    }
    if (m.has("rolls")) {
      for (const b of [1, 3]) {
        const h = find(b, (r) => r === "hat");
        if (h)
          h.cells[15] = {
            ...(h.cells[15] || { src: "agent" }),
            vel: 0.5,
            roll: 1,
          };
      }
      const h3 = find(2, (r) => r === "hat");
      if (h3)
        h3.cells[7] = {
          ...(h3.cells[7] || { src: "agent" }),
          vel: 0.45,
          roll: 1,
        };
      put(
        3,
        find(3, (r) => r === "open"),
        14,
        0.7,
      );
    }
    if (m.has("doublekick")) {
      for (const b of [0, 1, 2, 3]) {
        const h = find(b, (r) => r === "hat");
        if (h)
          h.cells[7] = {
            ...(h.cells[7] || { src: "agent" }),
            vel: 0.5,
            roll: 1,
          };
      }
      put(
        3,
        find(3, (r) => r === "kick"),
        13,
        0.75,
      );
    }
    // The gap: everything but the build drops out for the last eighth, so the
    // downbeat lands hard.
    if (m.has("gap"))
      for (const row of bars[3]) {
        const r = role(row.id);
        if (r === "snare" || r === "tom" || r === "pad") continue;
        row.cells[14] = null;
        row.cells[15] = null;
      }
    // The snare laid back a touch, the hats pushed a little.
    if (m.has("laid"))
      for (const b of bars)
        for (const row of b)
          row.cells.forEach((c) => {
            if (!c) return;
            const r = role(row.id);
            if (r === "snare") c.nudge = 0.08;
            if (r === "hat") c.nudge = -0.03;
          });
    // Choke: no closed hat where an open one rings.
    bars.forEach((b) => {
      const o = b.find((row) => role(row.id) === "open"),
        h = b.find((row) => role(row.id) === "hat");
      if (o && h)
        o.cells.forEach((c, s) => {
          if (c && h.cells[s]?.src === "agent") h.cells[s] = null;
        });
    });

    // The moments: risers into the phrase, a crash on the one, a reverse
    // swell into it, a filter sweep through bar 4, the impact.
    if (m.has("riser")) fx.push({ bar: 3, step: 0, kind: "riser" });
    if (m.has("riser2")) fx.push({ bar: 1, step: 0, kind: "riser" });
    if (m.has("crash")) fx.push({ bar: 0, step: 0, kind: "crash" });
    if (m.has("reverse")) fx.push({ bar: 3, step: 12, kind: "reverse" });
    if (m.has("sweep")) fx.push({ bar: 3, step: 0, kind: "sweep" });
    if (m.has("impact")) fx.push({ bar: 0, step: 0, kind: "impact" });
    // the drop: a crash on every bar, a snare roll into bars 3 and 1, a
    // riser into the turn
    if (m.has("drop")) {
      for (const b of [1, 2, 3]) fx.push({ bar: b, step: 0, kind: "crash" });
      for (const b of [1, 3]) {
        const sr = snareRow(b);
        if (sr)
          for (let s = 12; s < 16; s++)
            sr.cells[s] = {
              vel: 0.5 + (s - 12) * 0.12,
              src: sr.cells[s]?.src ?? "agent",
              roll: 1,
            };
      }
      fx.push({ bar: 1, step: 0, kind: "riser" });
    }

    return {
      level,
      good: verdict.good,
      score: verdict.score,
      moves: [...m],
      swing: [0.1, 0.14, 0.17, 0.19, 0.2][level - 1],
      rows: core.map((row) => ({ id: row.id, added: row.added })),
      bars,
      harmony,
      fx,
      mix: m.has("drop")
        ? // the drop: wide and driven, with a pump you feel but that never
          // pulls the music under (with a kick on every beat, a deep pump
          // left it ducked most of the time)
          { space: 1.1, width: 1, drive: 0.55, pump: 0.62 }
        : {
            space: 0.6 + 0.1 * level,
            width: m.has("wide") ? 1 : 0.3 + 0.15 * level,
            drive: 0.14 + 0.06 * level,
            pump: m.has("bass") ? (level >= 4 ? 0.35 : 0.55) : 1,
          },
    };
  }

  globalThis.BeatArrange = {
    STEPS,
    LEVELS,
    PRESSES,
    nextLevel,
    AMP_ROWS,
    MAX_ROWS,
    INSTR,
    MELODIC,
    MOVES,
    CHORDS,
    role,
    judge,
    movesFor,
    build,
    key,
    chordAt,
    leadNote,
    noteFor,
    seeded,
  };
})();
