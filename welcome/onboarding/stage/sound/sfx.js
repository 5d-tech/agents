// The scene's sound effects: cinematic, under the picture. Made live in Web
// Audio (no files): sub-bass with its overtones (so it carries on a
// laptop's speakers, not only in headphones), grains of noise for crackle and
// debris, glassy and bell-like partials, and one large reverb generated at
// start. Its own bus, apart from the beatmaker's music, through a gentle
// compressor and a limiter, well under the music.
//
// Every cue is a function of (rig, t, opts) that schedules its layers at
// time t on any audio context, so the same code plays live and renders
// offline (for measuring, and the audition page). A layer could as well be
// a recorded file played through the same bus; none are yet.
//
//   Sfx.play(cue, opts)   now; nothing while replaying, hidden or muted
//   Sfx.at(cue, s, opts)  s seconds from now
//   Sfx.prepare(group)    render a moment's cues ahead (break, hockey, globe,
//                         finale, talk); Sfx.drop(group) lets them go
//   Sfx.muted             true | false (remembered in this browser where it
//                         can be: a host's sandboxed scene has no storage)
//   Sfx.bus()             the scene's one output: every sound, the effects
//                         and the beatmaker's music, goes through it to the
//                         speakers. The mute fades it out, so a tap silences
//                         what's already playing too; so does a hidden tab
//   Sfx.CUES              the cues, by name, for the audition page
//   Sfx.render(cue, opts, seconds)   offline: a Promise of an AudioBuffer
//
// Cues: crack.open, crack.tap {i: 1..4, x}, break {x}, dive (the break's
// timeline), finale.out, finale.back, rumble {dur, peak}, whoosh {dur, up},
// ping {i}, chime, bloom, puck {speed}, swell, dissolve {s}, gather {s},
// glow {x}, goal {won}.
// The blob's swoosh runs by itself, following how fast it moves.
(() => {
  // How loud the whole set is (before the limiter): well under the music
  // (the beatmaker's runs at about -18 dBFS, its drop at -12). Measured:
  // the break, the crack's last tap and the dives at about -18 at their
  // loudest; the chime about -26; the small ones (pings, the puck, the
  // bloom, the swell) -35 and under.
  const MASTER = 0.2;
  // Each cue's own level against the rest.
  const LEVEL = {
    break: 0.78,
    "crack.open": 4.5,
    "crack.tap": 4,
    chime: 0.3,
    ping: 2.6,
    bloom: 2,
    puck: 2.6,
    swell: 2,
    goal: 3.5,
    // the reel: signatures about -34 to -38 at their loudest (a short click
    // by its peak, about -26), beds -42 to -48, the swish -45
    "reel.sea": 0.8,
    "reel.pin": 3.5,
    "reel.heart": 1.6,
    "reel.done": 2.4,
    "reel.tile": 5,
    "reel.water": 4,
    "reel.splash": 4.3,
    "reel.pen": 2.8,
    "reel.page": 3.3,
    "reel.build": 2.1,
    "reel.tiles": 3.3,
    "reel.thunk": 2.2,
    "reel.bold": 0.8,
    "reel.fridge": 2.4,
    "reel.sizzle": 2.1,
    "reel.chalk": 2.2,
    "reel.brush": 3.2,
    "reel.piano": 2,
    "reel.murmur": 5,
    "reel.lantern": 4.8,
    "reel.swish": 3.2,
  };
  const KEY = "welcome.sfx.muted";
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ── The rig: a bus, the reverb, the noise, for one audio context ──
  function makeRig(ctx, level = 1, dest = ctx.destination) {
    const master = ctx.createGain();
    master.gain.value = MASTER * level;
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -20;
    glue.knee.value = 12;
    glue.ratio.value = 3;
    glue.attack.value = 0.008;
    glue.release.value = 0.3;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -4;
    limit.knee.value = 0;
    limit.ratio.value = 20;
    limit.attack.value = 0.002;
    limit.release.value = 0.12;
    master.connect(glue).connect(limit).connect(dest);
    // The reverb (a large, dark hall) and the noise, made the first time a
    // cue asks for them: most cues play from buffers rendered ahead. Their
    // buffers are made once per sample rate and shared by every rig (each
    // cue rendered ahead has its own): making them is most of a rig's cost.
    let verbIn = null,
      white = null,
      brown = null;
    return {
      ctx,
      out: master,
      get verb() {
        if (!verbIn) {
          const verb = ctx.createConvolver();
          verb.buffer = shared(`hall:${ctx.sampleRate}`, () => hall(ctx, 5.5));
          verbIn = ctx.createGain();
          verbIn.gain.value = 0.9;
          verbIn.connect(verb).connect(master);
        }
        return verbIn;
      },
      get white() {
        white ??= shared(`white:${ctx.sampleRate}`, () => noise(ctx, 3, false));
        return white;
      },
      get brown() {
        brown ??= shared(`brown:${ctx.sampleRate}`, () => noise(ctx, 6, true));
        return brown;
      },
    };
  }
  // An impulse response: dense noise that decays, darker as it goes.
  // Buffers that never change once made, shared across rigs (an AudioBuffer
  // isn't tied to the context that made it, only to its sample rate).
  const made = new Map();
  function shared(key, make) {
    if (!made.has(key)) made.set(key, make());
    return made.get(key);
  }
  function hall(ctx, secs) {
    const sr = ctx.sampleRate,
      n = Math.floor(sr * secs);
    const b = ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        const k = 0.5 + 0.48 * t; // the higher end fades first
        lp = lp * k + (Math.random() * 2 - 1) * (1 - k);
        // a soft onset (no slap), then a long fall
        const env = Math.min(1, i / (sr * 0.03)) * (1 - t) ** 3.2;
        d[i] = lp * env * 2.2;
      }
    }
    return b;
  }
  function noise(ctx, secs, brown) {
    const n = Math.floor(ctx.sampleRate * secs);
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1;
        if (brown) {
          last = (last + 0.02 * w) / 1.02;
          d[i] = last * 3.5;
        } else d[i] = w;
      }
    }
    return b;
  }

  // ── Building blocks ──
  // A gain with an envelope: up to `peak` in `a`, held `h`, down over `r`.
  function env(rig, t, { a = 0.005, h = 0, r = 0.5, peak = 1, curve = 3 }) {
    const g = rig.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + a + h);
    g.gain.setTargetAtTime(0, t + a + h, r / curve);
    return g;
  }
  // Where it goes: dry to the bus, and some to the reverb; panned.
  function send(rig, node, { wet = 0.3, dry = 1, pan = 0 } = {}) {
    const p = rig.ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    node.connect(p);
    if (dry > 0) {
      const d = rig.ctx.createGain();
      d.gain.value = dry;
      p.connect(d).connect(rig.out);
    }
    if (wet > 0) {
      const w = rig.ctx.createGain();
      w.gain.value = wet;
      p.connect(w).connect(rig.verb);
    }
  }
  // A deep tone with its overtones: the fundamental, then quieter ones an
  // octave and a twelfth up, which is what a small speaker (a laptop's)
  // actually plays, so the low note is heard there too. Pitch glides from
  // f0 to f1 (exp or linear) by `t1`. Returns a node to connect on, and
  // starts and stops them.
  function deep(rig, t, t1, { f0, f1, linear = false, end }) {
    const sum = rig.ctx.createGain();
    for (const [mul, amp] of [
      [1, 1],
      [2, 0.32],
      [3, 0.12],
    ]) {
      const o = rig.ctx.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(f0 * mul, t);
      if (linear) o.frequency.linearRampToValueAtTime(f1 * mul, t1);
      else o.frequency.exponentialRampToValueAtTime(f1 * mul, t1);
      const g = rig.ctx.createGain();
      g.gain.value = amp;
      o.connect(g).connect(sum);
      o.start(t);
      o.stop(end);
    }
    return sum;
  }
  // A sub-bass drop: from f0 to f1 over its length, with its overtones.
  function sub(
    rig,
    t,
    { f0 = 55, f1 = 34, dur = 1.2, peak = 0.5, wet = 0.15, pan = 0 },
  ) {
    const g = env(rig, t, { a: 0.006, r: dur, peak });
    deep(rig, t, t + dur, { f0, f1, end: t + dur * 1.6 + 0.1 }).connect(g);
    send(rig, g, { wet, pan });
  }
  // Noise through a filter, shaped.
  function hiss(
    rig,
    t,
    {
      brown = false,
      type = "bandpass",
      f = 800,
      f1,
      q = 1,
      dur = 0.5,
      a = 0.005,
      peak = 0.3,
      wet = 0.3,
      pan = 0,
      at = 0,
    },
  ) {
    const s = rig.ctx.createBufferSource();
    s.buffer = brown ? rig.brown : rig.white;
    s.loop = true;
    const bq = rig.ctx.createBiquadFilter();
    bq.type = type;
    bq.Q.value = q;
    bq.frequency.setValueAtTime(f, t);
    if (f1) bq.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = env(rig, t, { a, r: dur, peak });
    s.connect(bq).connect(g);
    send(rig, g, { wet, pan });
    s.start(t, at || Math.random() * 2);
    s.stop(t + a + dur * 1.5 + 0.1);
  }
  // Crackle: many tiny grains of noise, each its own pitch, thinning out
  // over the length. density: grains a second at the start.
  function crackle(
    rig,
    t,
    {
      dur = 0.8,
      density = 120,
      lo = 400,
      hi = 3200,
      peak = 0.35,
      wet = 0.25,
      pan = 0,
      spread = 0.3,
      seed = 1,
    },
  ) {
    const R = rand(seed);
    let at = 0;
    while (at < dur) {
      const k = 1 - at / dur;
      const len = 0.002 + R() * 0.012;
      const f = lo * (hi / lo) ** R();
      hiss(rig, t + at, {
        f,
        q: 2 + R() * 6,
        dur: len * 3,
        a: 0.0008,
        peak: peak * (0.35 + 0.65 * R()) * k ** 0.7,
        wet,
        pan: pan + (R() - 0.5) * spread,
      });
      at += (1 / (density * (0.25 + k))) * (0.4 + R() * 1.2);
    }
  }
  // A glassy ping: inharmonic partials that ring and fade.
  function glass(
    rig,
    t,
    { f = 2400, peak = 0.08, dur = 1.2, wet = 0.6, pan = 0 },
  ) {
    for (const [ratio, amp] of [
      [1, 1],
      [2.76, 0.45],
      [5.4, 0.22],
      [8.93, 0.1],
    ]) {
      // (a partial above what the context can play is only a warning)
      if (f * ratio >= rig.ctx.sampleRate / 2) continue;
      const o = rig.ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = f * ratio;
      const g = env(rig, t, {
        a: 0.002,
        r: dur / ratio ** 0.4,
        peak: peak * amp,
      });
      o.connect(g);
      send(rig, g, { wet, dry: 0.7, pan });
      o.start(t);
      o.stop(t + dur * 1.5);
    }
  }
  // A bell: a sine with a frequency-modulated shimmer, slow to fade.
  function bell(
    rig,
    t,
    { f = 523, peak = 0.08, dur = 3.5, wet = 0.55, pan = 0 },
  ) {
    const c = rig.ctx.createOscillator(),
      m = rig.ctx.createOscillator(),
      mg = rig.ctx.createGain();
    c.frequency.value = f;
    m.frequency.value = f * 3.5;
    mg.gain.setValueAtTime(f * 1.6, t);
    mg.gain.exponentialRampToValueAtTime(f * 0.05, t + dur);
    m.connect(mg).connect(c.frequency);
    const g = env(rig, t, { a: 0.004, r: dur, peak, curve: 4 });
    c.connect(g);
    send(rig, g, { wet, pan });
    c.start(t);
    m.start(t);
    c.stop(t + dur * 1.4);
    m.stop(t + dur * 1.4);
  }
  // A pad: detuned tones, slow in, slow out, mostly reverb.
  function pad(
    rig,
    t,
    {
      notes = [146.8, 220, 329.6, 349.2],
      a = 1.2,
      h = 1.5,
      r = 3.5,
      peak = 0.05,
    },
  ) {
    for (const f of notes)
      for (const d of [-7, 7]) {
        const o = rig.ctx.createOscillator();
        o.type = "triangle";
        o.frequency.value = f;
        o.detune.value = d;
        const lp = rig.ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.setValueAtTime(600, t);
        lp.frequency.linearRampToValueAtTime(2000, t + a + h);
        const g = env(rig, t, { a, h, r, peak: peak / notes.length, curve: 3 });
        o.connect(lp).connect(g);
        send(rig, g, { wet: 0.85, dry: 0.4, pan: d / 14 });
        o.start(t);
        o.stop(t + a + h + r * 1.5);
      }
  }
  // An echo off the ice: the sound coming back across open air, a few
  // times, darker each time, into the hall. Returns its input.
  function echo(
    rig,
    t,
    { delay = 0.32, feedback = 0.38, level = 0.5, end = 6 },
  ) {
    const c = rig.ctx;
    const input = c.createGain();
    const d = c.createDelay(2);
    d.delayTime.value = delay;
    const fb = c.createGain();
    fb.gain.value = feedback;
    const dark = c.createBiquadFilter();
    dark.type = "lowpass";
    dark.frequency.value = 1400;
    const out = c.createGain();
    out.gain.setValueAtTime(level, t);
    out.gain.setTargetAtTime(0, t + end, 0.3);
    input.connect(d).connect(dark).connect(fb).connect(d);
    dark.connect(out);
    out.connect(rig.verb);
    const dry = c.createGain();
    dry.gain.value = 0.45;
    out.connect(dry).connect(rig.out);
    return input;
  }
  // A fracture: a short burst of broadband noise, dark (lowpassed, no
  // resonance), into the echo and the hall.
  function fracture(
    rig,
    t,
    { cut = 3000, dur = 0.03, peak = 0.3, pan = 0, into },
  ) {
    const s = rig.ctx.createBufferSource();
    s.buffer = rig.white;
    const lp = rig.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = cut;
    lp.Q.value = 0.4;
    const g = env(rig, t, { a: 0.0008, r: dur, peak, curve: 4 });
    s.connect(lp).connect(g);
    send(rig, g, { wet: 0.5, pan });
    if (into) g.connect(into);
    s.start(t, Math.random() * 2);
    s.stop(t + dur * 3 + 0.05);
  }
  // A deep, dark crackle: short bursts of noise, each lowpassed at its own
  // depth (no resonance, no pitch), dense at first and thinning out, so the
  // low end is the ice itself breaking, broadband all the way through.
  function rubble(
    rig,
    t,
    {
      dur = 1.6,
      density = 90,
      peak = 0.22,
      lo = 180,
      hi = 2400,
      pan = 0,
      spread = 0.6,
      seed = 1,
      into,
    },
  ) {
    const R = rand(seed);
    let at = 0;
    while (at < dur) {
      const k = 1 - at / dur;
      fracture(rig, t + at, {
        cut: lo * (hi / lo) ** (R() ** 1.4),
        dur: 0.008 + R() * 0.04,
        peak: peak * (0.35 + 0.65 * R()) * k ** 0.8,
        pan: pan + (R() - 0.5) * spread,
        into: R() < 0.25 ? into : undefined,
      });
      at += (1 / (density * (0.15 + k))) * (0.3 + R() * 1.4);
    }
  }
  // The weight under it: low noise, smooth, unpitched (a tone gliding down
  // read as something else entirely).
  function weight(rig, t, { dur = 2, peak = 0.3, cut = 110, wet = 0.4 }) {
    hiss(rig, t, {
      brown: true,
      type: "lowpass",
      f: cut,
      q: 0.5,
      dur,
      a: 0.012,
      peak,
      wet,
    });
  }
  function rand(seed) {
    let a = seed >>> 0 || 1;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let x = a;
      x = Math.imul(x ^ (x >>> 15), x | 1);
      x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Where on screen something is, as a pan (-1 left .. 1 right), softened.
  const panAt = (x) =>
    Number.isFinite(x)
      ? clamp((x / (innerWidth || 1) - 0.5) * 1.2, -0.7, 0.7)
      : 0;

  // ── The cues ──
  const CUES = {
    // The glass first gives, as the bubbles fall: a deep crack far off,
    // echoing, felt more than heard.
    "crack.open"(rig, t) {
      const into = echo(rig, t, {
        delay: 0.36,
        feedback: 0.32,
        level: 0.4,
        end: 3,
      });
      fracture(rig, t, { cut: 2200, dur: 0.05, peak: 0.26, into });
      fracture(rig, t, { cut: 500, dur: 0.12, peak: 0.2, into });
      rubble(rig, t + 0.02, {
        dur: 0.9,
        density: 70,
        peak: 0.16,
        seed: 3,
        into,
      });
      weight(rig, t, { dur: 1.1, peak: 0.22 });
    },
    // Each tap: a massive iceberg cracking. A great dark crack, a deep
    // broadband crackle all through it as the ice breaks, the weight of it
    // underneath, and the crack coming back off the ice into the air.
    // Bigger, deeper and longer each tap.
    "crack.tap"(rig, t, { i = 1, x } = {}) {
      const k = clamp(i / 4, 0.25, 1),
        pan = panAt(x);
      const R = rand(40 + i);
      const into = echo(rig, t, {
        delay: 0.3 + 0.1 * k,
        feedback: 0.3 + 0.12 * k,
        level: 0.45 + 0.2 * k,
        end: 3 + 2 * k,
      });
      // the crack: broadband, dark, heavy
      fracture(rig, t, {
        cut: 3200,
        dur: 0.06 + 0.04 * k,
        peak: 0.3 + 0.12 * k,
        pan,
        into,
      });
      fracture(rig, t, {
        cut: 600,
        dur: 0.16 + 0.12 * k,
        peak: 0.26 + 0.12 * k,
        pan,
        into,
      });
      // a few heavier fractures as it runs
      const n = 1 + Math.round(3 * k);
      for (let f = 0; f < n; f++)
        fracture(rig, t + 0.1 + R() * (0.3 + 0.6 * k), {
          cut: 900 + R() * 1600,
          dur: 0.04 + R() * 0.06,
          peak: (0.12 + 0.1 * k) * (0.5 + 0.5 * R()),
          pan: pan + (R() - 0.5) * 0.8,
          into,
        });
      // the ice breaking, all through it: deep, dark, broadband
      rubble(rig, t + 0.01, {
        dur: 1.1 + 1.5 * k,
        density: 70 + 70 * k,
        peak: 0.18 + 0.12 * k,
        lo: 160,
        hi: 2600,
        pan,
        spread: 0.5 + 0.6 * k,
        seed: 10 + i,
        into,
      });
      // and the weight: in your bones, with no pitch to it
      weight(rig, t, {
        dur: 1.2 + 1.6 * k,
        peak: 0.24 + 0.16 * k,
        cut: 100 + 30 * k,
      });
    },
    // The last tap: the whole thing goes. Heavy, then ethereal.
    break(rig, t, { x } = {}) {
      const pan = panAt(x) * 0.5;
      sub(rig, t, { f0: 52, f1: 26, dur: 3.2, peak: 0.85, wet: 0.25 });
      hiss(rig, t, {
        brown: true,
        type: "lowpass",
        f: 900,
        f1: 160,
        dur: 1.4,
        a: 0.004,
        peak: 0.42,
        wet: 0.45,
        pan,
      });
      hiss(rig, t, {
        type: "highpass",
        f: 2200,
        dur: 0.08,
        a: 0.001,
        peak: 0.25,
        wet: 0.3,
        pan,
      });
      // the debris, out with the shards
      crackle(rig, t + 0.02, {
        dur: 2.2,
        density: 220,
        lo: 250,
        hi: 5000,
        peak: 0.24,
        wet: 0.45,
        pan,
        spread: 1.2,
        seed: 77,
      });
      // the shimmer: soft glassy pings, scattered
      const R = rand(91);
      for (let n = 0; n < 34; n++)
        glass(rig, t + 0.05 + R() ** 1.6 * 1.8, {
          f: 1400 * 2 ** (R() * 2.2),
          peak: 0.025 + R() * 0.03,
          dur: 1.4 + R() * 1.4,
          wet: 0.75,
          pan: (R() - 0.5) * 1.4,
        });
      // and an airy chord that hangs as the wormhole opens
      pad(rig, t + 0.4, { a: 1.6, h: 1.2, r: 4, peak: 0.12 });
    },
    // Into the wormhole: a rumble building with the push, peaking with
    // the shake, a deep whoosh through, then gone. Times from the break's
    // start, in seconds (rift.js's B).
    dive(rig, t, { inhale = 3.6, push = 4.1, pushFor = 2.6, end = 6.9 } = {}) {
      const from = t + inhale - 1.4,
        peak = t + push + pushFor * 0.55;
      CUES.rumble(rig, from, { dur: t + end - from + 0.6, peak: peak - from });
      CUES.whoosh(rig, t + push + pushFor * 0.45, {
        dur: pushFor * 0.55 + 0.3,
      });
    },
    // A deep rumble, `dur` long, loudest at `peak` seconds in.
    rumble(rig, t, { dur = 4, peak = 2.5, level = 1 } = {}) {
      const c = rig.ctx;
      const g = c.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.5 * level, t + peak);
      g.gain.setTargetAtTime(0, t + peak, Math.max(0.15, (dur - peak) / 3));
      const s = c.createBufferSource();
      s.buffer = rig.brown;
      s.loop = true;
      const lp = c.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(90, t);
      lp.frequency.linearRampToValueAtTime(240, t + peak);
      lp.frequency.setTargetAtTime(80, t + peak, 0.4);
      s.connect(lp).connect(g);
      // the sub under it, rising a little in pitch with the push
      const og = c.createGain();
      og.gain.value = 0.55;
      deep(rig, t, t + peak, {
        f0: 31,
        f1: 44,
        linear: true,
        end: t + dur + 1,
      })
        .connect(og)
        .connect(g);
      send(rig, g, { wet: 0.2 });
      s.start(t, Math.random() * 4);
      s.stop(t + dur + 1);
    },
    // A deep whoosh through: air rushing past, falling in pitch.
    whoosh(rig, t, { dur = 1.4, up = false, level = 1 } = {}) {
      const [f, f1] = up ? [180, 900] : [1100, 140];
      hiss(rig, t, {
        f,
        f1,
        q: 0.8,
        dur,
        a: dur * 0.45,
        peak: 0.26 * level,
        wet: 0.4,
      });
      hiss(rig, t, {
        brown: true,
        type: "lowpass",
        f: f * 0.5,
        f1: f1 * 0.5,
        dur,
        a: dur * 0.4,
        peak: 0.2 * level,
        wet: 0.3,
      });
    },
    // The finale's way out of the wormhole (from 4.2 s before its mouth): a
    // rumble that builds and peaks with the shake, and a whoosh out through
    // the mouth (finale.js: exitAt, EXIT 2.6). Nothing sounds while the
    // subjects flash: the rumble starts 1.1 s before the mouth (OUT), as the
    // last of them goes.
    "finale.out"(rig, t) {
      CUES.rumble(rig, t + 3.1, { dur: 4.5, peak: 2.1, level: 0.9 });
      CUES.whoosh(rig, t + 4.3, { dur: 1.8, up: true, level: 0.9 });
    },
    // And back in (BACK 2.8): the dive again, shorter.
    "finale.back"(rig, t) {
      CUES.rumble(rig, t, { dur: 3.6, peak: 1.7, level: 0.85 });
      CUES.whoosh(rig, t + 1.2, { dur: 1.5, level: 0.9 });
    },
    // A letter of the logo traced: a small glass ping, higher each letter.
    ping(rig, t, { i = 0 } = {}) {
      const SCALE = [0, 2, 4, 7, 9, 12, 14];
      const f = 1174.7 * 2 ** (SCALE[i % SCALE.length] / 12);
      glass(rig, t, {
        f,
        peak: 0.04,
        dur: 1.6,
        wet: 0.7,
        pan: (i / 5 - 0.5) * 0.8,
      });
    },
    // The logo complete: no bells. It swells in (about 0.9 s) to the
    // flare: an open fifth of soft glass tones, high, a deep bloom under
    // it, and a few glints, sparse; then a long, dark tail.
    chime(rig, t) {
      const swell = 0.9;
      // the breath in: air rising to the flare
      hiss(rig, t, {
        f: 900,
        f1: 4200,
        q: 0.5,
        dur: swell + 0.3,
        a: swell,
        peak: 0.05,
        wet: 0.7,
      });
      // the deep bloom under it
      const g = env(rig, t + swell * 0.5, {
        a: swell * 0.5,
        h: 0.4,
        r: 4,
        peak: 0.16,
      });
      deep(rig, t + swell * 0.5, t + swell * 0.5 + 5, {
        f0: 73.4,
        f1: 73.4,
        end: t + 7,
      }).connect(g);
      send(rig, g, { wet: 0.55 });
      // the fifth: soft glass tones swelling in, D and A, two octaves
      for (const [f, n] of [
        [1174.7, 0],
        [1760, 1],
        [2349.3, 2],
      ]) {
        const o = rig.ctx.createOscillator();
        o.type = "sine";
        o.frequency.value = f;
        const tg = env(rig, t + 0.15 * n, {
          a: swell - 0.15 * n,
          h: 0.3,
          r: 3.5,
          peak: 0.05 / (1 + n * 0.6),
        });
        o.connect(tg);
        send(rig, tg, { wet: 0.85, dry: 0.5, pan: (n - 1) * 0.35 });
        o.start(t);
        o.stop(t + 7);
      }
      // a few glints, sparse, after the flare
      const R = rand(5);
      for (let n = 0; n < 4; n++)
        glass(rig, t + swell + 0.1 + n * 0.32 + R() * 0.15, {
          f: 2349.3 * [1, 1.5, 2, 1.5][n],
          peak: 0.012,
          dur: 2.2,
          wet: 0.85,
          pan: (R() - 0.5) * 1.1,
        });
    },
    // The globe's "Here is what I found!": a soft bloom of light.
    bloom(rig, t) {
      hiss(rig, t, {
        f: 600,
        f1: 2600,
        q: 0.7,
        dur: 0.9,
        a: 0.35,
        peak: 0.08,
        wet: 0.6,
      });
      bell(rig, t + 0.25, { f: 659.3, peak: 0.03, dur: 2.5 });
      bell(rig, t + 0.29, { f: 987.8, peak: 0.022, dur: 2.5 });
    },
    // The blob coming apart into the globe (`s` long): fine glassy grains
    // streaming in, thicker and higher as it goes, air rising with them,
    // and a soft deep bloom as the globe takes form.
    dissolve(rig, t, { s = 2.8 } = {}) {
      const R = rand(21);
      for (let n = 0; n < 46; n++) {
        const at = s * 0.85 * R() ** 0.7;
        glass(rig, t + at, {
          f: 900 * 2 ** ((at / s) * 1.6 + R() * 0.8),
          peak: 0.008 + 0.012 * (at / s),
          dur: 0.6 + R() * 0.8,
          wet: 0.8,
          pan: (R() - 0.5) * 1.2,
        });
      }
      hiss(rig, t, {
        f: 500,
        f1: 3600,
        q: 0.6,
        dur: s,
        a: s * 0.75,
        peak: 0.07,
        wet: 0.7,
      });
      const g = env(rig, t + s * 0.7, {
        a: s * 0.3,
        h: 0.2,
        r: 2.4,
        peak: 0.12,
      });
      deep(rig, t + s * 0.7, t + s + 3, {
        f0: 82.4,
        f1: 82.4,
        end: t + s + 3.5,
      }).connect(g);
      send(rig, g, { wet: 0.7 });
    },
    // The blob gathering back out of it: the same, the other way: grains
    // falling together, the air settling, a soft landing as it forms.
    gather(rig, t, { s = 2.2 } = {}) {
      const R = rand(23);
      for (let n = 0; n < 36; n++) {
        const at = s * 0.8 * R() ** 1.3;
        glass(rig, t + at, {
          f: 3200 * 2 ** (-(at / s) * 1.4 - R() * 0.6),
          peak: 0.018 - 0.01 * (at / s),
          dur: 0.6 + R() * 0.6,
          wet: 0.8,
          pan: (R() - 0.5) * 1.2,
        });
      }
      hiss(rig, t, {
        f: 3000,
        f1: 420,
        q: 0.6,
        dur: s,
        a: s * 0.4,
        peak: 0.06,
        wet: 0.7,
      });
      const g = env(rig, t + s * 0.62, { a: 0.08, h: 0.05, r: 1.2, peak: 0.1 });
      deep(rig, t + s * 0.62, t + s + 1.5, {
        f0: 110,
        f1: 92,
        end: t + s + 2,
      }).connect(g);
      send(rig, g, { wet: 0.5 });
    },
    // The globe's glow wave, where they press to drag: a soft swell of
    // light spreading out, the air opening and closing round it, a low warm
    // note under it, carried off in the hall.
    glow(rig, t, { x } = {}) {
      const pan = panAt(x) * 0.8;
      hiss(rig, t, {
        f: 420,
        f1: 2400,
        q: 0.5,
        dur: 0.9,
        a: 0.12,
        peak: 0.07,
        wet: 0.75,
        pan,
      });
      const g = env(rig, t, { a: 0.05, h: 0.05, r: 1.4, peak: 0.07 });
      deep(rig, t, t + 1.5, { f0: 146.8, f1: 146.8, end: t + 2 }).connect(g);
      send(rig, g, { wet: 0.7, pan });
      glass(rig, t + 0.04, { f: 1760, peak: 0.01, dur: 1.4, wet: 0.9, pan });
    },
    // In a goal. Theirs (won): a deep hit, the table's weight, and light
    // rising off it. The far mallet's (lost): a duller thud, falling away.
    goal(rig, t, { won = true } = {}) {
      fracture(rig, t, { cut: 2400, dur: 0.05, peak: 0.22 });
      weight(rig, t, { dur: 0.9, peak: 0.22, cut: 120 });
      if (won) {
        hiss(rig, t + 0.04, {
          f: 700,
          f1: 3400,
          q: 0.6,
          dur: 0.8,
          a: 0.25,
          peak: 0.06,
          wet: 0.7,
        });
        for (const [n, f] of [880, 1318.5, 1760].entries())
          glass(rig, t + 0.12 + n * 0.07, {
            f,
            peak: 0.014,
            dur: 1.6,
            wet: 0.8,
            pan: (n - 1) * 0.4,
          });
      } else {
        const g = env(rig, t + 0.05, { a: 0.03, r: 0.9, peak: 0.035 });
        deep(rig, t + 0.05, t + 0.9, {
          f0: 196,
          f1: 130.8,
          end: t + 1.4,
        }).connect(g);
        send(rig, g, { wet: 0.4 });
      }
    },
    // ── The reel (reel/scenes/*: each scene's `sounds`): one signature
    // sound a scene, tied to what it shows, quiet; a faint bed under a
    // few. ──
    // The coast: a far sea, slow surf, the wind over the water (a bed).
    "reel.sea"(rig, t) {
      hiss(rig, t, {
        brown: true,
        type: "lowpass",
        f: 380,
        dur: 4.4,
        a: 1.2,
        peak: 0.1,
        wet: 0.5,
      });
      hiss(rig, t + 0.6, {
        f: 900,
        f1: 600,
        q: 0.4,
        dur: 3.6,
        a: 1.4,
        peak: 0.025,
        wet: 0.6,
      });
    },
    // A pin lighting at a stop: a soft tock with a glass tone.
    "reel.pin"(rig, t, { i = 0 } = {}) {
      const f = [784, 987.8, 1174.7][i % 3];
      glass(rig, t, { f, peak: 0.05, dur: 0.9, wet: 0.5 });
      hiss(rig, t, {
        f: 1800,
        q: 1.2,
        dur: 0.02,
        a: 0.0006,
        peak: 0.08,
        wet: 0.2,
      });
    },
    // A heartbeat: lub-dub, muffled, felt more than heard.
    "reel.heart"(rig, t) {
      for (const [dt, p] of [
        [0, 1],
        [0.13, 0.7],
      ]) {
        const g = env(rig, t + dt, { a: 0.005, r: 0.16, peak: 0.22 * p });
        deep(rig, t + dt, t + dt + 0.2, {
          f0: 70,
          f1: 48,
          end: t + dt + 0.4,
        }).connect(g);
        send(rig, g, { wet: 0.15 });
      }
    },
    // "20 min, done": one soft tone.
    "reel.done"(rig, t) {
      glass(rig, t, { f: 1318.5, peak: 0.05, dur: 1.6, wet: 0.6 });
    },
    // A tile stamped: a small wooden clack, a touch higher each letter.
    "reel.tile"(rig, t, { i = 0 } = {}) {
      hiss(rig, t, {
        f: 1300 + i * 90,
        q: 2.2,
        dur: 0.035,
        a: 0.0006,
        peak: 0.16,
        wet: 0.2,
      });
      const o = rig.ctx.createOscillator();
      o.frequency.value = 520 + i * 45;
      const g = env(rig, t, { a: 0.001, r: 0.07, peak: 0.08 });
      o.connect(g);
      send(rig, g, { wet: 0.2 });
      o.start(t);
      o.stop(t + 0.2);
    },
    // Still water lapping (a bed): the crossword's night sea, the lanterns.
    "reel.water"(rig, t, { dur = 3.6 } = {}) {
      const R = rand(7);
      for (let at = 0; at < dur; at += 0.5 + R() * 0.6)
        hiss(rig, t + at, {
          brown: true,
          f: 420 + R() * 260,
          q: 0.9,
          dur: 0.5,
          a: 0.18,
          peak: 0.05,
          wet: 0.5,
          pan: (R() - 0.5) * 0.8,
        });
    },
    // The ink drop landing: a small plip.
    "reel.splash"(rig, t) {
      const o = rig.ctx.createOscillator();
      o.frequency.setValueAtTime(1300, t);
      o.frequency.exponentialRampToValueAtTime(420, t + 0.06);
      const g = env(rig, t, { a: 0.001, r: 0.09, peak: 0.07 });
      o.connect(g);
      send(rig, g, { wet: 0.35 });
      o.start(t);
      o.stop(t + 0.3);
      hiss(rig, t, {
        f: 2600,
        q: 0.8,
        dur: 0.05,
        a: 0.001,
        peak: 0.04,
        wet: 0.3,
      });
    },
    // A pen scratching as the words ink in (a bed).
    "reel.pen"(rig, t, { dur = 2 } = {}) {
      const R = rand(9);
      for (let at = 0; at < dur; at += 0.07 + R() * 0.12)
        hiss(rig, t + at, {
          type: "highpass",
          f: 3200 + R() * 1800,
          q: 0.6,
          dur: 0.03 + R() * 0.05,
          a: 0.004,
          peak: 0.018,
          wet: 0.1,
        });
    },
    // The page turning over: paper curling, a soft rush.
    "reel.page"(rig, t) {
      hiss(rig, t, {
        f: 2400,
        f1: 700,
        q: 0.7,
        dur: 0.55,
        a: 0.2,
        peak: 0.06,
        wet: 0.3,
      });
      const R = rand(4);
      for (let n = 0; n < 6; n++)
        hiss(rig, t + 0.05 + n * 0.06 + R() * 0.03, {
          type: "highpass",
          f: 2500,
          dur: 0.02,
          a: 0.001,
          peak: 0.02,
          wet: 0.2,
        });
    },
    // The house going up: a low rumble of building as the walls rise, and
    // a few soft knocks of work in it.
    "reel.build"(rig, t) {
      hiss(rig, t, {
        brown: true,
        type: "lowpass",
        f: 260,
        dur: 1.2,
        a: 0.5,
        peak: 0.12,
        wet: 0.35,
      });
      const R = rand(13);
      for (let n = 0; n < 5; n++) {
        const at = t + 0.15 + n * 0.21 + R() * 0.05;
        hiss(rig, at, {
          f: 700 + R() * 300,
          q: 1.6,
          dur: 0.04,
          a: 0.001,
          peak: 0.07,
          wet: 0.3,
          pan: (R() - 0.5) * 0.8,
        });
      }
    },
    // The tiles landing on the roof, row by row: light clay ticks.
    "reel.tiles"(rig, t) {
      const R = rand(17);
      for (let row = 0; row < 14; row++)
        for (let n = 0; n < 3; n++)
          hiss(rig, t + row * 0.05 + R() * 0.04, {
            f: 2200 + R() * 1400,
            q: 3,
            dur: 0.012,
            a: 0.0005,
            peak: 0.03 + 0.02 * R(),
            wet: 0.25,
            pan: (R() - 0.5) * 1.1,
          });
    },
    // A letter landing on the poster: a soft, heavy thunk, a print block on
    // paper.
    "reel.thunk"(rig, t) {
      const g = env(rig, t, { a: 0.002, r: 0.16, peak: 0.16 });
      deep(rig, t, t + 0.15, { f0: 110, f1: 70, end: t + 0.4 }).connect(g);
      send(rig, g, { wet: 0.15 });
      hiss(rig, t, {
        type: "lowpass",
        f: 900,
        dur: 0.06,
        a: 0.001,
        peak: 0.1,
        wet: 0.15,
      });
    },
    // "Bolder": the word swelling on the beat.
    "reel.bold"(rig, t) {
      hiss(rig, t, {
        f: 300,
        f1: 1200,
        q: 0.6,
        dur: 0.5,
        a: 0.3,
        peak: 0.05,
        wet: 0.4,
      });
      CUES["reel.thunk"](rig, t + 0.3);
    },
    // cooks.: the fridge's seal giving and its hum, then a gentle sizzle.
    "reel.fridge"(rig, t) {
      hiss(rig, t, {
        type: "lowpass",
        f: 500,
        dur: 0.12,
        a: 0.002,
        peak: 0.12,
        wet: 0.2,
      });
      hiss(rig, t + 0.02, {
        f: 1800,
        f1: 900,
        q: 0.8,
        dur: 0.25,
        a: 0.03,
        peak: 0.03,
        wet: 0.2,
      });
      const g = env(rig, t + 0.1, { a: 0.2, h: 0.6, r: 0.4, peak: 0.025 });
      deep(rig, t + 0.1, t + 1.4, { f0: 120, f1: 120, end: t + 1.6 }).connect(
        g,
      );
      send(rig, g, { wet: 0.2 });
    },
    "reel.sizzle"(rig, t) {
      hiss(rig, t, {
        type: "highpass",
        f: 4500,
        dur: 1.2,
        a: 0.15,
        peak: 0.03,
        wet: 0.2,
      });
      crackle(rig, t, {
        dur: 1.2,
        density: 90,
        lo: 3000,
        hi: 8000,
        peak: 0.04,
        wet: 0.15,
        spread: 0.6,
        seed: 31,
      });
    },
    // teaches.: chalk on the board, a few strokes and taps.
    "reel.chalk"(rig, t) {
      const R = rand(29);
      let at = 0;
      for (let n = 0; n < 7; n++) {
        const len = 0.05 + R() * 0.16;
        hiss(rig, t + at, {
          f: 2600 + R() * 1400,
          q: 1.4,
          dur: len,
          a: 0.008,
          peak: 0.05,
          wet: 0.15,
        });
        crackle(rig, t + at, {
          dur: len,
          density: 220,
          lo: 2000,
          hi: 5000,
          peak: 0.03,
          wet: 0.1,
          spread: 0.1,
          seed: 50 + n,
        });
        at += len + 0.06 + R() * 0.12;
      }
    },
    // paints.: one long, soft brush stroke across the canvas.
    "reel.brush"(rig, t) {
      hiss(rig, t, {
        f: 900,
        f1: 1900,
        q: 0.7,
        dur: 1.1,
        a: 0.35,
        peak: 0.05,
        wet: 0.3,
        pan: -0.4,
      });
      hiss(rig, t + 0.3, {
        type: "highpass",
        f: 3500,
        dur: 0.7,
        a: 0.2,
        peak: 0.012,
        wet: 0.2,
        pan: 0.3,
      });
    },
    // composes.: the tune, very softly, on a felt piano as it's set.
    "reel.piano"(rig, t) {
      const notes = [311.1, 392, 466.2, 523.3, 466.2, 392];
      for (const [n, f] of notes.entries()) {
        const at = t + n * 0.2;
        for (const [mul, amp] of [
          [1, 1],
          [2, 0.25],
          [3, 0.08],
        ]) {
          const o = rig.ctx.createOscillator();
          o.type = "sine";
          o.frequency.value = f * mul;
          const g = env(rig, at, { a: 0.008, r: 0.9 / mul, peak: 0.03 * amp });
          const lp = rig.ctx.createBiquadFilter();
          lp.type = "lowpass";
          lp.frequency.value = 1800;
          o.connect(lp).connect(g);
          send(rig, g, { wet: 0.45 });
          o.start(at);
          o.stop(at + 1.4);
        }
      }
    },
    // argues.: the chamber murmuring, rising with each objection and
    // settling as they sit. Voices without words: noise through a
    // speaker's two formants, in syllables, a dozen of them across the
    // benches.
    "reel.murmur"(rig, t, { dur = 2.4, swells = [0.15, 0.85, 1.55] } = {}) {
      const R = rand(37);
      const c = rig.ctx;
      const bus = c.createGain();
      bus.gain.setValueAtTime(0.0001, t);
      for (const s of swells) {
        bus.gain.setTargetAtTime(1, t + s, 0.08);
        bus.gain.setTargetAtTime(0.35, t + s + 0.35, 0.18);
      }
      bus.gain.setTargetAtTime(0, t + dur, 0.25);
      send(rig, bus, { wet: 0.45, dry: 0.8 });
      for (let v = 0; v < 12; v++) {
        const pan = (R() - 0.5) * 1.6;
        const pitch = 0.8 + R() * 0.5;
        let at = R() * 0.2;
        while (at < dur) {
          const len = 0.1 + R() * 0.16;
          const s = c.createBufferSource();
          s.buffer = rig.white;
          const f1 = c.createBiquadFilter();
          f1.type = "bandpass";
          f1.frequency.value = (380 + R() * 420) * pitch;
          f1.Q.value = 6;
          const f2 = c.createBiquadFilter();
          f2.type = "bandpass";
          f2.frequency.value = (1000 + R() * 1100) * pitch;
          f2.Q.value = 8;
          const g = env(rig, t + at, {
            a: len * 0.3,
            h: len * 0.3,
            r: len * 0.5,
            peak: 0.05,
          });
          const p = c.createStereoPanner();
          p.pan.value = clamp(pan, -1, 1);
          s.connect(f1).connect(g);
          s.connect(f2).connect(g);
          g.connect(p).connect(bus);
          s.start(t + at, R() * 2);
          s.stop(t + at + len * 1.6);
          at += len + (R() < 0.2 ? 0.2 + R() * 0.3 : 0.02 + R() * 0.06);
        }
      }
    },
    // dreams.: a lantern: a paper fold, a small flame catching.
    "reel.lantern"(rig, t) {
      crackle(rig, t, {
        dur: 0.18,
        density: 160,
        lo: 1500,
        hi: 5000,
        peak: 0.03,
        wet: 0.2,
        spread: 0.3,
        seed: 61,
      });
      hiss(rig, t + 0.2, {
        type: "lowpass",
        f: 700,
        dur: 0.35,
        a: 0.08,
        peak: 0.06,
        wet: 0.35,
      });
      glass(rig, t + 0.24, { f: 659.3, peak: 0.012, dur: 1.4, wet: 0.7 });
    },
    // A whip pan between flashes: one soft swish of air.
    "reel.swish"(rig, t) {
      hiss(rig, t, {
        f: 2200,
        f1: 600,
        q: 0.7,
        dur: 0.3,
        a: 0.09,
        peak: 0.05,
        wet: 0.15,
      });
    },
    // The puck off a mallet or a wall: a soft knock, a touch brighter as
    // the rally speeds up.
    puck(rig, t, { speed = 0 } = {}) {
      const k = clamp(speed / 12, 0, 1);
      const o = rig.ctx.createOscillator();
      o.frequency.setValueAtTime(240 + 80 * k, t);
      o.frequency.exponentialRampToValueAtTime(120, t + 0.12);
      const g = env(rig, t, { a: 0.001, r: 0.16, peak: 0.12 + 0.06 * k });
      o.connect(g);
      send(rig, g, { wet: 0.12 });
      o.start(t);
      o.stop(t + 0.3);
      hiss(rig, t, {
        f: 2600,
        q: 1.5,
        dur: 0.02,
        a: 0.0006,
        peak: 0.07,
        wet: 0.1,
      });
    },
    // The panel rising out of the waves: a low water swell.
    swell(rig, t) {
      hiss(rig, t, {
        brown: true,
        f: 160,
        f1: 520,
        q: 1.2,
        dur: 1.8,
        a: 0.9,
        peak: 0.14,
        wet: 0.45,
      });
      hiss(rig, t + 0.5, {
        f: 900,
        f1: 2200,
        q: 2,
        dur: 1.2,
        a: 0.5,
        peak: 0.03,
        wet: 0.6,
      });
    },
  };

  // ── Ready ahead: each cue rendered once, offline, into a buffer, in a
  // calm moment before it's needed, so playing it costs nothing at the
  // moment it plays (the break is the heaviest frame of all). Played
  // through a pan only: the buffer has the bus, the reverb and the limiter
  // in it. A cue not ready yet plays live. ──
  const SECS = {
    "crack.open": 3,
    "crack.tap": 5.5,
    break: 10,
    dive: 10,
    "finale.out": 10,
    "finale.back": 6,
    ping: 3,
    chime: 8,
    bloom: 4,
    puck: 0.8,
    swell: 4.5,
    dissolve: 7,
    "reel.sea": 6,
    "reel.pin": 2,
    "reel.heart": 1.2,
    "reel.done": 2.5,
    "reel.tile": 1,
    "reel.water": 5,
    "reel.splash": 1,
    "reel.pen": 3,
    "reel.page": 1.5,
    "reel.build": 2.5,
    "reel.tiles": 2,
    "reel.thunk": 1,
    "reel.bold": 1.5,
    "reel.fridge": 2,
    "reel.sizzle": 2,
    "reel.chalk": 2.5,
    "reel.brush": 2,
    "reel.piano": 2.8,
    "reel.murmur": 3.5,
    "reel.lantern": 2,
    "reel.swish": 0.8,
    gather: 6,
    glow: 3.5,
    goal: 4,
  };
  const GROUPS = {
    break: [
      ["crack.open"],
      ...[1, 2, 3, 4].map((i) => ["crack.tap", { i }]),
      ["break"],
      ["dive"],
    ],
    hockey: [
      ...[0, 6, 12].map((speed) => ["puck", { speed }]),
      ["goal", { won: true }],
      ["goal", { won: false }],
    ],
    globe: [["dissolve"], ["gather"], ["glow"], ["bloom"]],
    finale: [
      ["finale.out"],
      ...[0, 1, 2, 3, 4, 5].map((i) => ["ping", { i }]),
      ["chime"],
      ["finale.back"],
    ],
    talk: [["swell"]],
    reel: [
      ["reel.sea"],
      ...[0, 1, 2].map((i) => ["reel.pin", { i }]),
      ["reel.heart"],
      ["reel.done"],
      ...[0, 1, 2, 3, 4].map((i) => ["reel.tile", { i }]),
      ["reel.water"],
      ["reel.splash"],
      ["reel.pen"],
      ["reel.page"],
      ["reel.build"],
      ["reel.tiles"],
      ["reel.thunk"],
      ["reel.bold"],
      ["reel.fridge"],
      ["reel.sizzle"],
      ["reel.chalk"],
      ["reel.brush"],
      ["reel.piano"],
      ["reel.murmur"],
      ["reel.lantern"],
      ["reel.swish"],
    ],
  };
  // One buffer per cue and its variant (which tap, which letter, how fast).
  const keyOf = (cue, o = {}) =>
    cue === "crack.tap" ||
    cue === "ping" ||
    cue === "reel.pin" ||
    cue === "reel.tile"
      ? `${cue}:${o.i ?? 0}`
      : cue === "puck"
        ? `${cue}:${clamp(Math.round((o.speed ?? 0) / 6) * 6, 0, 12)}`
        : cue === "goal"
          ? `${cue}:${o.won === false ? "lost" : "won"}`
          : cue;
  const ready = new Map();
  let rendering = Promise.resolve();
  function render(cue, opts = {}, seconds = SECS[cue] ?? 6, rate = 48000) {
    const ctx = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
    CUES[cue](makeRig(ctx, LEVEL[cue] ?? 1), 0.02, opts);
    return ctx.startRendering();
  }
  // Each cue waits for a moment the page is idle (building its nodes is
  // main-thread work), so preparing never costs a frame.
  const idleTurn = () =>
    new Promise((r) =>
      window.requestIdleCallback
        ? requestIdleCallback(() => r(), { timeout: 1500 })
        : setTimeout(r, 30),
    );
  /** Renders a group's cues ahead, one after another, in idle time. */
  function prepare(group) {
    for (const [cue, opts] of GROUPS[group] ?? []) {
      const key = keyOf(cue, opts);
      if (ready.has(key)) continue;
      ready.set(key, null);
      rendering = rendering
        .then(idleTurn)
        .then(() => render(cue, opts, SECS[cue], rig?.ctx.sampleRate || 48000))
        .then((b) => ready.set(key, b))
        .catch(() => ready.delete(key));
    }
    return rendering;
  }
  /** Lets a group's buffers go, once its moment has passed. */
  function drop(group) {
    for (const [cue, opts] of GROUPS[group] ?? [])
      ready.delete(keyOf(cue, opts));
  }

  // ── Live ──
  let rig = null;
  // The scene's one output, at the end of everything it plays.
  let bus = null;
  let muted = false;
  try {
    muted = localStorage.getItem(KEY) === "1";
  } catch {}
  // Silent while muted or while the tab is hidden.
  const silent = () => muted || document.hidden;
  function live() {
    if (rig) return rig;
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    const ctx = new C({ latencyHint: "interactive" });
    bus = ctx.createGain();
    bus.gain.value = silent() ? 0 : 1;
    bus.connect(ctx.destination);
    rig = makeRig(ctx, 1, bus);
    return rig;
  }
  /** Fades the output to where it should be: out in about 80 ms (no click
   * at the cut), or back. */
  function level() {
    if (!bus) return;
    const t = bus.context.currentTime;
    bus.gain.cancelScheduledValues(t);
    bus.gain.setTargetAtTime(silent() ? 0 : 1, t, 0.025);
  }
  addEventListener("visibilitychange", level);
  // Sound starts with their first tap (browsers allow it only then). The
  // context itself is made before, in idle time while the scene is still
  // hidden: making one takes a few hundred ms, which on the first tap (the
  // one that drops the chat's bubbles) was a frame of 300 ms.
  // (on a touch too: some phones only unlock sound on the touch's end or
  // its click)
  for (const type of ["pointerdown", "touchend", "click"])
    addEventListener(
      type,
      () => {
        live()?.ctx.resume?.();
      },
      { capture: true },
    );
  // And the break's and the reel's sounds are rendered then too, in idle
  // time behind the opening chat, long before they're heard (rendered at
  // their moment, they cost the break frames). The rest wait until just
  // before they're needed (`after`), clear of the dive's frames and the
  // reel's. (Rendering needs no tap.)
  (window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(
    () => {
      live();
      // (whatever the log holds: until the host says it's live, a scene
      // counts as replaying, and it loads long before that)
      prepare("break");
      prepare("reel");
    },
    { timeout: 4000 },
  );
  /** What each moment is followed by. */
  const NEXT = { arrive: ["hockey", "globe"], reel: ["finale", "talk"] };
  /** A moment's over: what's needed next is rendered now. */
  function after(moment) {
    for (const g of NEXT[moment] ?? []) prepare(g);
  }
  const quiet = () =>
    muted ||
    window.E?.replaying?.() ||
    window.E?.status?.visible === false ||
    document.hidden;
  function at(cue, s, opts = {}) {
    if (quiet()) return;
    const r = live();
    const f = CUES[cue];
    if (!r || !f || r.ctx.state !== "running") return;
    const t = r.ctx.currentTime + 0.01 + Math.max(0, s);
    const buf = ready.get(keyOf(cue, opts));
    try {
      if (buf) {
        const src = r.ctx.createBufferSource();
        src.buffer = buf;
        const p = r.ctx.createStereoPanner();
        p.pan.value = panAt(opts.x) * 0.6;
        src.connect(p).connect(bus ?? r.ctx.destination);
        src.start(t);
      } else f(r, t, opts);
    } catch (e) {
      console.warn("sfx", cue, e);
    }
  }

  // ── The blob's swoosh: air that follows how fast it moves ──
  let sw = null,
    lastX = null,
    lastY = null,
    lastT = 0,
    speed = 0;
  function swooshFrame(ms) {
    requestAnimationFrame(swooshFrame);
    const r = rig;
    if (!r || r.ctx.state !== "running") return;
    if (!sw) {
      const s = r.ctx.createBufferSource();
      s.buffer = r.white;
      s.loop = true;
      const bq = r.ctx.createBiquadFilter();
      bq.type = "bandpass";
      bq.Q.value = 0.9;
      const g = r.ctx.createGain();
      g.gain.value = 0;
      const p = r.ctx.createStereoPanner();
      s.connect(bq).connect(g).connect(p);
      p.connect(r.out);
      const wet = r.ctx.createGain();
      wet.gain.value = 0.25;
      p.connect(wet).connect(r.verb);
      s.start();
      sw = { bq, g, p };
    }
    const P = window.Pr;
    const dt = Math.max(0.001, (ms - lastT) / 1000);
    lastT = ms;
    let v = 0;
    if (P?.shown && Number.isFinite(P.sx)) {
      if (lastX != null) v = Math.hypot(P.sx - lastX, P.sy - lastY) / dt;
      lastX = P.sx;
      lastY = P.sy;
    } else lastX = lastY = null;
    speed += (Math.min(v, 4000) - speed) * Math.min(1, dt * 10);
    // Silent at rest; a breath of air on a dart; a ceiling for the fastest.
    const k = clamp((speed - 160) / 1400, 0, 1);
    const level = quiet() ? 0 : 0.055 * k ** 1.3;
    const t = r.ctx.currentTime;
    sw.g.gain.setTargetAtTime(level, t, 0.06);
    sw.bq.frequency.setTargetAtTime(450 + 1600 * k, t, 0.08);
    if (lastX != null) sw.p.pan.setTargetAtTime(panAt(P.sx), t, 0.1);
  }
  requestAnimationFrame(swooshFrame);

  // ── The mute: a small speaker in the corner ──
  function muteButton() {
    const b = document.createElement("button");
    b.className = "sfx-mute";
    b.type = "button";
    const draw = () => {
      b.setAttribute(
        "aria-label",
        muted ? "Sound off: turn it on" : "Sound on: turn it off",
      );
      b.classList.toggle("off", muted);
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/>${
        muted
          ? '<path class="x" d="M16 9l5 6M21 9l-5 6"/>'
          : '<path class="w" d="M16 9.5a3.5 3.5 0 0 1 0 5"/><path class="w" d="M18.5 7a7 7 0 0 1 0 10"/>'
      }</svg>`;
    };
    draw();
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      muted = !muted;
      try {
        localStorage.setItem(KEY, muted ? "1" : "0");
      } catch {}
      level();
      draw();
    });
    return b;
  }
  // On the page itself, above the scene's own chat (whose first sounds play
  // while it's up), so it can be pressed from the first moment.
  const mount = () => {
    if (!document.querySelector(".sfx-mute"))
      document.body.append(muteButton());
  };
  if (document.readyState === "loading")
    addEventListener("DOMContentLoaded", mount, { once: true });
  else mount();

  window.Sfx = {
    /** The scene's one audio context (the beatmaker plays through it too). */
    context: () => live()?.ctx ?? null,
    bus: () => (live() ? bus : null),
    CUES,
    GROUPS,
    play: (cue, opts) => at(cue, 0, opts),
    at,
    prepare,
    drop,
    after,
    render,
    get muted() {
      return muted;
    },
    get ready() {
      return [...ready].filter(([, b]) => b).map(([k]) => k);
    },
  };
})();
