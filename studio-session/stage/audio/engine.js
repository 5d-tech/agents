// The studio's audio engine: a look-ahead scheduler over the beat document, a
// sample player, twelve synth presets, and one effect chain per track.
// Plain browser script, built-in Web Audio nodes only (no worklets). Exposes
// window.Engine.
(() => {
  const STEPS_PER_BAR = 16;
  const LOOKAHEAD = 0.18; // seconds scheduled ahead of the audio clock
  const TICK_MS = 25;
  /** Web Audio's factory for a curve node, called by name. */
  const CREATE_CURVE_NODE = "createWaveShaper";

  let ctx = null;
  let master, reverbIn, delayIn, auditionBus, noiseBuf;
  let beat = null;
  let curTempo = 90;
  let playing = false;
  let timer = null;
  let step = 0;
  let nextTime = 0;
  let range = null; // { from, to }: loop just these steps
  let once = null; // { trackId, endStep } while previewing
  let stepFn = null;
  let epoch = 0; // bumps on stop so pending step callbacks are dropped
  let previewTimer = null;
  let offline = false; // true while an export's graph is being scheduled
  let tracks = new Map(); // id -> chain
  const samples = new Map(); // path -> AudioBuffer | "loading" | "failed"
  const pending = new Set(); // load promises
  let voices = new Set(); // sounding voices, so stop() can release them

  // ---------- helpers ----------
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  const stepDur = () => 60 / curTempo / 4;
  const defaults = {
    volume: 0.8,
    pan: 0.5,
    eqLow: 0.5,
    eqMid: 0.5,
    eqHigh: 0.5,
    filter: 1,
  };
  const leverVal = (t, kind) => {
    const l = t.levers?.find((x) => x.kind === kind);
    return l ? l.value : (defaults[kind] ?? 0.25);
  };
  /** Sets an AudioParam smoothly (no zipper noise, no clicks). */
  const glide = (param, v, tc = 0.02) =>
    param.setTargetAtTime(v, ctx.currentTime, tc);

  // ---------- context and shared effects ----------
  function ensureCtx() {
    if (ctx) return ctx;
    // On an iPhone, Web Audio is muted by the ring/silent switch unless the
    // page says it plays media (Audio Session API, Safari 16.4+). Elsewhere
    // the property is missing and this does nothing.
    try {
      if (navigator.audioSession) navigator.audioSession.type = "playback";
    } catch {
      // A host that blocks it keeps the default; transport.js shows a note.
    }
    ctx = new (window.AudioContext || window.webkitAudioContext)({
      latencyHint: "interactive",
    });
    buildBus();
    return ctx;
  }

  /** The master bus and shared effects, on the current `ctx`. */
  function buildBus() {
    // Master: gentle glue compression and a soft clipper as a safety net.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -9;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.006;
    comp.release.value = 0.18;
    const clip = ctx[CREATE_CURVE_NODE]();
    const n = 2048;
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      const a = Math.abs(x);
      c[i] =
        Math.sign(x) * (a < 0.8 ? a : 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2));
    }
    clip.curve = c;
    // the compressor adds its own makeup gain, so the level trim comes after it
    master = ctx.createGain();
    const trim = ctx.createGain();
    trim.gain.value = 0.62;
    master.connect(comp);
    comp.connect(trim);
    trim.connect(clip);
    clip.connect(ctx.destination);

    // Shared reverb: highpassed send into a convolver with a generated IR.
    reverbIn = ctx.createGain();
    const rhp = ctx.createBiquadFilter();
    rhp.type = "highpass";
    rhp.frequency.value = 220;
    const conv = ctx.createConvolver();
    conv.buffer = makeImpulse(2.5);
    const rOut = ctx.createGain();
    rOut.gain.value = 0.9;
    reverbIn.connect(rhp);
    rhp.connect(conv);
    conv.connect(rOut);
    rOut.connect(master);

    // Shared delay: tempo-synced dotted 8th, ping-pong, darkening feedback.
    delayIn = ctx.createGain();
    const dL = ctx.createDelay(2);
    const dR = ctx.createDelay(2);
    const fbL = ctx.createGain();
    const fbR = ctx.createGain();
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 3200;
    fbL.gain.value = fbR.gain.value = 0.35;
    const pL = ctx.createStereoPanner();
    const pR = ctx.createStereoPanner();
    pL.pan.value = -0.65;
    pR.pan.value = 0.65;
    delayIn.connect(tone);
    tone.connect(dL);
    dL.connect(pL);
    pL.connect(master);
    dL.connect(fbL);
    fbL.connect(dR);
    dR.connect(pR);
    pR.connect(master);
    dR.connect(fbR);
    fbR.connect(dL);
    ctx.__delays = [dL, dR];
    setDelayTime(true);

    auditionBus = ctx.createGain();
    auditionBus.connect(master);

    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  }

  function setDelayTime(now) {
    if (!ctx?.__delays) return;
    const t = (60 / curTempo / 4) * 3;
    for (const d of ctx.__delays) {
      if (now) d.delayTime.value = t;
      else glide(d.delayTime, t, 0.05);
    }
  }

  /** A stereo room impulse response made of decaying, darkening noise. */
  function makeImpulse(seconds) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(2, len, sr);
    const pre = Math.floor(sr * 0.014);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let y = 0;
      for (let i = pre; i < len; i++) {
        const t = (i - pre) / sr;
        const amp = Math.exp((-6.9 * t) / seconds) * Math.min(1, t / 0.006);
        // the tail loses highs as it ages
        const fc = 9000 * Math.exp(-t * 1.6) + 900;
        const a = 1 - Math.exp((-2 * Math.PI * fc) / sr);
        y += a * (Math.random() * 2 - 1 - y);
        d[i] = y * amp * 2.2;
      }
      // a few early reflections
      for (const [ms, g] of [
        [19, 0.5],
        [31, 0.4],
        [47, 0.3],
        [63, 0.22],
      ]) {
        const j = Math.floor((ms + ch * 3) * 0.001 * sr);
        if (j < len) d[j] += (ch ? -1 : 1) * g;
      }
    }
    return buf;
  }

  // ---------- track chains ----------
  // in -> eqLow -> eqMid -> eqHigh -> filter -> drive -> comp -> volume ->
  //   mute -> pan -> master, with reverb and delay sends after the mute gain.
  function makeChain(id) {
    const c = { id, last: {}, mono: null, choke: null };
    c.in = ctx.createGain();
    c.eqLow = ctx.createBiquadFilter();
    c.eqLow.type = "lowshelf";
    c.eqLow.frequency.value = 180;
    c.eqMid = ctx.createBiquadFilter();
    c.eqMid.type = "peaking";
    c.eqMid.frequency.value = 1100;
    c.eqMid.Q.value = 0.8;
    c.eqHigh = ctx.createBiquadFilter();
    c.eqHigh.type = "highshelf";
    c.eqHigh.frequency.value = 5000;
    c.filter = ctx.createBiquadFilter();
    c.filter.type = "lowpass";
    c.filter.frequency.value = 20000;
    c.drivePre = ctx.createGain();
    c.driveCurveNode = ctx[CREATE_CURVE_NODE]();
    c.driveCurveNode.curve = driveCurve();
    c.driveCurveNode.oversample = "2x";
    c.driveWet = ctx.createGain();
    c.driveDry = ctx.createGain();
    c.driveSum = ctx.createGain();
    c.comp = ctx.createDynamicsCompressor();
    c.comp.knee.value = 8;
    c.comp.attack.value = 0.006;
    c.comp.release.value = 0.14;
    c.makeup = ctx.createGain();
    c.vol = ctx.createGain();
    c.mute = ctx.createGain();
    c.pan = ctx.createStereoPanner();
    c.revSend = ctx.createGain();
    c.dlySend = ctx.createGain();
    c.in.connect(c.eqLow);
    c.eqLow.connect(c.eqMid);
    c.eqMid.connect(c.eqHigh);
    c.eqHigh.connect(c.filter);
    c.filter.connect(c.drivePre);
    c.drivePre.connect(c.driveCurveNode);
    c.driveCurveNode.connect(c.driveWet);
    c.driveWet.connect(c.driveSum);
    c.filter.connect(c.driveDry);
    c.driveDry.connect(c.driveSum);
    c.driveSum.connect(c.comp);
    c.comp.connect(c.makeup);
    c.makeup.connect(c.vol);
    c.vol.connect(c.mute);
    c.mute.connect(c.pan);
    c.pan.connect(master);
    c.mute.connect(c.revSend);
    c.mute.connect(c.dlySend);
    c.revSend.connect(reverbIn);
    c.dlySend.connect(delayIn);
    // start silent-safe: parameters get their real values in applyLevers(snap)
    return c;
  }

  function driveCurve() {
    const n = 2048;
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(x * 1.6) / Math.tanh(1.6);
    }
    return c;
  }

  /** Lever values (0..1) to real units, set smoothly. `snap` skips the glide. */
  function applyLevers(c, t, snap) {
    const set = (key, v, fn) => {
      if (c.last[key] === v) return;
      c.last[key] = v;
      fn(snap ? 0.001 : 0.02);
    };
    const v = {};
    for (const k of [
      "volume",
      "pan",
      "reverb",
      "delay",
      "eqLow",
      "eqMid",
      "eqHigh",
      "filter",
      "drive",
      "comp",
    ])
      v[k] = clamp(leverVal(t, k), 0, 1);

    set("volume", v.volume, (tc) => {
      const x = v.volume;
      const db =
        x <= 0
          ? -Infinity
          : x <= 0.8
            ? -60 * (1 - x / 0.8) ** 1.6
            : ((x - 0.8) / 0.2) * 6;
      const g = x <= 0.001 ? 0 : 10 ** (db / 20);
      c.vol.gain.setTargetAtTime(g, ctx.currentTime, tc);
    });
    set("pan", v.pan, (tc) =>
      c.pan.pan.setTargetAtTime(v.pan * 2 - 1, ctx.currentTime, tc),
    );
    set("reverb", v.reverb, (tc) =>
      c.revSend.gain.setTargetAtTime(v.reverb * 0.75, ctx.currentTime, tc),
    );
    set("delay", v.delay, (tc) =>
      c.dlySend.gain.setTargetAtTime(v.delay * 0.6, ctx.currentTime, tc),
    );
    set("eqLow", v.eqLow, (tc) =>
      c.eqLow.gain.setTargetAtTime((v.eqLow - 0.5) * 24, ctx.currentTime, tc),
    );
    set("eqMid", v.eqMid, (tc) =>
      c.eqMid.gain.setTargetAtTime((v.eqMid - 0.5) * 24, ctx.currentTime, tc),
    );
    set("eqHigh", v.eqHigh, (tc) =>
      c.eqHigh.gain.setTargetAtTime((v.eqHigh - 0.5) * 24, ctx.currentTime, tc),
    );
    set("filter", v.filter, (tc) => {
      c.filter.frequency.setTargetAtTime(
        200 * 100 ** v.filter,
        ctx.currentTime,
        tc,
      );
      c.filter.Q.setTargetAtTime(
        0.7 + (1 - v.filter) * 2.2,
        ctx.currentTime,
        tc,
      );
    });
    set("drive", v.drive, (tc) => {
      const d = v.drive;
      c.drivePre.gain.setTargetAtTime(1 + d * 9, ctx.currentTime, tc);
      c.driveWet.gain.setTargetAtTime(
        d === 0 ? 0 : (0.5 + d * 0.5) / (1 + d * 3),
        ctx.currentTime,
        tc,
      );
      c.driveDry.gain.setTargetAtTime(1 - d * 0.85, ctx.currentTime, tc);
    });
    set("comp", v.comp, (tc) => {
      const a = v.comp;
      c.comp.threshold.setTargetAtTime(-3 - a * 27, ctx.currentTime, tc);
      c.comp.ratio.setTargetAtTime(1 + a * 8, ctx.currentTime, tc);
    });
  }

  // ---------- samples ----------
  // The kit is a few packed audio parts plus an index (scripts/pack-kit.ts).
  // Each part is fetched and decoded once, only when a sound in it is first
  // needed (drums never wait on the piano's parts), then sliced into one
  // AudioBuffer per sample, or per recording of an instrument.
  // The lookup key stays the sound's own path (samples/kick/x.wav).
  let indexPromise = null;
  const partPromises = new Map(); // part number -> Promise<AudioBuffer>

  /** How long a fetch waits for a file's arrival notice before checking. */
  const NOTICE_FALLBACK_MS = 15000;
  /** fetch that keeps retrying (404 while a file is still landing) for
   * `patience` ms. */
  async function fetchRetry(url, as, patience = 30000) {
    const t0 = Date.now();
    // A session file (files/<path>) is fetched once the host says it has
    // arrived (S.files, scene.js), with a check every NOTICE_FALLBACK_MS in
    // case a notice never comes; other URLs (and hosts without notices)
    // keep the plain backoff.
    const path = url.startsWith("files/") ? url.slice("files/".length) : null;
    const files = window.S?.files;
    const notices = !!(path && files?.supported);
    if (notices) watchNotices(files);
    if (notices && unserved.has(path))
      throw new Error(`announced but not served: ${path}`);
    let deadline = t0 + patience;
    let announced = false;
    for (let wait = 250; ; wait = Math.min(wait * 1.5, 3000)) {
      if (notices && !files.has(path)) {
        const left = deadline - Date.now();
        if (left <= 0) throw new Error(`not arrived: ${path}`);
        await Promise.race([
          files.wait(path),
          new Promise((r) => setTimeout(r, Math.min(NOTICE_FALLBACK_MS, left))),
        ]);
      }
      // Once announced, a file is served within moments; one that isn't
      // (a local run's web copy can fail and is not retried) stops being
      // asked for until it is announced again. A probe saw 110 pairs of
      // 404s for two announced orchestra parts, 2026-11-15.
      if (notices && files.has(path) && !announced) {
        announced = true;
        deadline = Math.min(deadline, Date.now() + AFTER_NOTICE_MS);
      }
      try {
        const res = await fetch(url);
        if (res.ok) return await res[as]();
      } catch {
        // Retried below until the deadline.
      }
      if (Date.now() > deadline) {
        if (announced) unserved.add(path);
        throw new Error(`could not fetch ${url}`);
      }
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  /** How long an announced file may 404 before it counts as unserved. */
  const AFTER_NOTICE_MS = 30000;
  /** Announced files the host never served; a new notice clears one. */
  const unserved = new Set();
  let watching = false;
  function watchNotices(files) {
    if (watching) return;
    watching = true;
    files.listeners.push((f) => unserved.delete(f.path));
  }

  function loadIndex() {
    if (!indexPromise)
      // A session file under the scene's `samples/` fileAccess folder: the
      // agent sends the kit after the studio opens, so it may still be
      // landing.
      indexPromise = fetchRetry(
        "files/samples/index.json",
        "json",
        180000,
      ).catch((e) => {
        indexPromise = null;
        throw e;
      });
    return indexPromise;
  }

  /** Parts the browser could not decode (loadPart). */
  const undecodable = new Set();
  function loadPart(index, n) {
    if (!partPromises.has(n)) {
      const urls = Array.isArray(index.audio) ? index.audio : [index.audio];
      // Every part (files/samples/kit-..., files/samples/orch-...) is uploaded
      // before the studio opens, but a local run may still be copying it.
      const p = fetchRetry(
        urls[n],
        "arrayBuffer",
        urls[n].startsWith("files/") ? 180000 : 30000,
      )
        .then((bytes) =>
          ensureCtx()
            .decodeAudioData(bytes)
            .catch((e) => {
              // The parts are FLAC; a browser that cannot decode them plays
              // nothing, so say so, once (iPhone Safari was untested,
              // 2026-11-18). The failed part stays failed: fetching its
              // megabytes again would fail the same way.
              console.warn("[Engine] could not decode", urls[n], e);
              if (!undecodable.size)
                window.S?.notice?.(
                  "This browser couldn't play the studio's sounds.",
                );
              undecodable.add(n);
              throw e;
            }),
        )
        .catch((e) => {
          // A fetch that failed may work later; a decode never will.
          if (!undecodable.has(n)) partPromises.delete(n);
          throw e;
        });
      partPromises.set(n, p);
    }
    return partPromises.get(n);
  }

  /** One sample or recording, cut out of its part. */
  async function slice(index, e) {
    const kit = await loadPart(index, e.part || 0);
    const from = Math.round(e.start * kit.sampleRate);
    const len = Math.max(1, Math.round(e.dur * kit.sampleRate));
    const b = ctx.createBuffer(kit.numberOfChannels, len, kit.sampleRate);
    for (let ch = 0; ch < kit.numberOfChannels; ch++)
      b.copyToChannel(kit.getChannelData(ch).subarray(from, from + len), ch);
    return b;
  }

  /** A sample's AudioBuffer, or a multi-sampled instrument: one recording
   * every few notes; a note plays its nearest recording, retuned
   * (instrumentNote). Null when the kit has no such sound. */
  async function loadSound(path) {
    // A sound downloaded in this chat (sounds/<id>.<ext>, the agent's
    // save_sound): one whole recording, a one-shot, read under the scene's
    // `sounds/` fileAccess folder.
    if (/^sounds\/[0-9a-z]+\.(mp3|wav|flac|m4a)$/.test(path))
      return fetchRetry(`files/${path}`, "arrayBuffer", 60000).then((bytes) =>
        ensureCtx().decodeAudioData(bytes),
      );
    const index = await loadIndex();
    const file = index.files[path];
    if (file) return slice(index, file);
    const inst = index.instruments?.[path];
    if (!inst) return null;
    const zones = await Promise.all(
      inst.zones.map(async (z) => ({
        root: z.root,
        tune: z.tune || 0,
        loop: z.loop,
        buf: await slice(index, z),
      })),
    );
    return {
      zones: zones.sort((a, b) => a.root - b.root),
      release: inst.release || 0.12,
    };
  }

  function loadSample(path) {
    if (samples.has(path)) return;
    samples.set(path, "loading");
    const p = loadSound(path).then(
      (b) => {
        if (!b) console.warn("[Engine] no such sample in the kit:", path);
        samples.set(path, b || "failed");
      },
      (e) => {
        // let the next setBeat try again
        samples.delete(path);
        console.warn("[Engine] the sample kit failed to load:", e?.message);
      },
    );
    pending.add(p);
    p.finally(() => pending.delete(p));
  }
  const isSample = (sound) =>
    sound != null && !String(sound).startsWith("synth:");
  const usable = (b) => b && b !== "loading" && b !== "failed";
  /** The buffer and playback rate for `midi`: a one-shot is tuned from C4,
   * an instrument plays its nearest recording (and its sustain loop, if any:
   * [start, end] seconds). */
  function tuned(b, midi) {
    if (!b.zones) return { buf: b, rate: 2 ** ((midi - 60) / 12) };
    let z = b.zones[0];
    for (const x of b.zones)
      if (Math.abs(x.root - midi) < Math.abs(z.root - midi)) z = x;
    return {
      buf: z.buf,
      rate: 2 ** ((midi - z.root + z.tune / 100) / 12),
      loop: z.loop,
    };
  }

  // ---------- voices ----------
  /** A voice: an envelope gain into `out`, plus the sources to stop with it. */
  function makeVoice(out) {
    const e = ctx.createGain();
    e.gain.value = 0;
    e.connect(out);
    const v = { e, srcs: [], end: 0, done: false };
    v.osc = (type, f, detune = 0, dest = e) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.detune.value = detune;
      o.connect(dest);
      v.srcs.push(o);
      return o;
    };
    v.wave = (real, imag, f, detune = 0, dest = e) => {
      const o = ctx.createOscillator();
      o.setPeriodicWave(ctx.createPeriodicWave(real, imag));
      o.frequency.value = f;
      o.detune.value = detune;
      o.connect(dest);
      v.srcs.push(o);
      return o;
    };
    v.noise = (dest = e) => {
      const s = ctx.createBufferSource();
      s.buffer = noiseBuf;
      s.loop = true;
      s.connect(dest);
      v.srcs.push(s);
      return s;
    };
    /** Starts everything at `t`, stops it at `end`, and registers the voice. */
    v.run = (t, end) => {
      v.end = end;
      for (const s of v.srcs) {
        s.start(t);
        s.stop(end);
      }
      const last = v.srcs[0];
      if (last)
        last.onended = () => {
          v.done = true;
          voices.delete(v);
          try {
            e.disconnect();
          } catch (_) {}
        };
      voices.add(v);
    };
    /** A quick fade for choke and stop. */
    v.kill = (at, tc = 0.012) => {
      e.gain.cancelScheduledValues(at);
      e.gain.setTargetAtTime(0, at, tc);
      for (const s of v.srcs) {
        try {
          s.stop(at + tc * 8);
        } catch (_) {}
      }
      v.end = at + tc * 8;
    };
    return v;
  }

  const adsr = (g, t, peak, a, dtc, sus, tEnd, rtc) => {
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(peak, t + a);
    g.setTargetAtTime(peak * sus, t + a, dtc);
    g.setTargetAtTime(0, Math.max(tEnd, t + a + 0.01), rtc);
  };

  /** Additive wave from harmonic amplitudes. */
  const harmonics = (amps) => {
    const real = new Float32Array(amps.length + 1);
    const imag = new Float32Array(amps.length + 1);
    amps.forEach((a, i) => {
      imag[i + 1] = a;
    });
    return [real, imag];
  };
  const PIANO_WAVE = harmonics([1, 0.55, 0.3, 0.2, 0.1, 0.07, 0.04, 0.025]);
  const ORGAN_WAVE = harmonics([
    1, 0.85, 0.6, 0.5, 0.0, 0.35, 0, 0.25, 0, 0.12,
  ]);

  /** Vibrato: an LFO into the detune of oscillators, fading in after a delay. */
  function vibrato(v, oscs, t, rate, cents, delay) {
    const lfo = v.osc("sine", rate);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.setValueAtTime(0, t + delay);
    g.gain.linearRampToValueAtTime(cents, t + delay + 0.25);
    lfo.disconnect();
    lfo.connect(g);
    for (const o of oscs) g.connect(o.detune);
  }

  // Synth presets: (out, t, tEnd, f, vel, chain) -> void. t/tEnd in audio time.
  const PRESETS = {
    808(out, t, tEnd, f, vel, chain) {
      const peak = 0.5 * vel ** 0.9;
      const st = chain?.mono;
      // overlapping or touching notes glide on the same voice
      if (st && !st.v.done && st.end > t && st.t < t) {
        for (const o of st.oscs) {
          o.frequency.setValueAtTime(st.f, t);
          o.frequency.exponentialRampToValueAtTime(f, t + 0.06);
        }
        const g = st.v.e.gain;
        g.cancelScheduledValues(t);
        g.setTargetAtTime(peak, t, 0.008);
        g.setTargetAtTime(peak * 0.55, t + 0.03, 0.9);
        g.setTargetAtTime(0, tEnd, 0.07);
        for (const o of st.oscs) o.stop(tEnd + 0.6);
        st.v.end = tEnd + 0.6;
        st.end = tEnd;
        st.f = f;
        st.t = t;
        return;
      }
      const v = makeVoice(out);
      const oscs = [];
      const main = v.osc("sine", f * 1.3);
      oscs.push(main);
      // a saturated copy adds harmonics so the 808 reads on small speakers
      const sat = ctx[CREATE_CURVE_NODE]();
      const c = new Float32Array(1024);
      for (let i = 0; i < 1024; i++) c[i] = Math.tanh(((i / 1023) * 2 - 1) * 3);
      sat.curve = c;
      const satLp = ctx.createBiquadFilter();
      satLp.type = "lowpass";
      satLp.frequency.value = 650;
      const satG = ctx.createGain();
      satG.gain.value = 0.3;
      const pre = ctx.createGain();
      pre.gain.value = 1.6;
      const h = v.osc("sine", f * 1.3, 0, pre);
      pre.connect(sat);
      sat.connect(satLp);
      satLp.connect(satG);
      satG.connect(v.e);
      oscs.push(h);
      for (const o of oscs) {
        o.frequency.setValueAtTime(f * 1.3, t);
        o.frequency.exponentialRampToValueAtTime(f, t + 0.05);
      }
      // a short pitched click for the attack
      const ck = v.osc("triangle", f * 4, 0);
      const ckg = ctx.createGain();
      ck.disconnect();
      ck.connect(ckg);
      ckg.connect(v.e);
      ckg.gain.setValueAtTime(0.25, t);
      ckg.gain.setTargetAtTime(0, t, 0.006);
      const g = v.e.gain;
      g.setValueAtTime(0, t);
      g.linearRampToValueAtTime(peak, t + 0.004);
      g.setTargetAtTime(peak * 0.55, t + 0.03, 0.9);
      g.setTargetAtTime(0, tEnd, 0.07);
      v.run(t, tEnd + 0.6);
      if (chain) chain.mono = { v, oscs, end: tEnd, f, t };
    },

    sub(out, t, tEnd, f, vel) {
      const v = makeVoice(out);
      v.osc("sine", f);
      const h = v.osc("sine", f * 2);
      const hg = ctx.createGain();
      hg.gain.value = 0.12;
      h.disconnect();
      h.connect(hg);
      hg.connect(v.e);
      adsr(v.e.gain, t, 0.55 * vel, 0.008, 0.3, 0.85, tEnd, 0.04);
      v.run(t, tEnd + 0.4);
    },

    bass(out, t, tEnd, f, vel) {
      const v = makeVoice(out);
      const flt = ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.Q.value = 5;
      flt.connect(v.e);
      v.osc("sawtooth", f, -5, flt);
      v.osc("sawtooth", f, 5, flt);
      v.osc("square", f / 2, 0, flt);
      const sub = v.osc("sine", f / 2);
      void sub;
      const top = 700 + vel * 2600;
      flt.frequency.setValueAtTime(top, t);
      flt.frequency.setTargetAtTime(220 + f * 0.8, t, 0.07);
      adsr(v.e.gain, t, 0.3 * vel, 0.003, 0.25, 0.7, tEnd, 0.06);
      v.run(t, tEnd + 0.5);
    },

    keys(out, t, tEnd, f, vel) {
      const v = makeVoice(out);
      const tines = [
        [1, 1],
        [4, 0.12],
      ];
      for (const [ratio, amt] of tines) {
        const car = v.osc("sine", f * ratio);
        const mod = v.osc("sine", f * ratio);
        const mg = ctx.createGain();
        mod.disconnect();
        mod.connect(mg);
        mg.connect(car.frequency);
        const idx = (0.6 + vel * 2.6) * f * ratio * 0.5 * amt;
        mg.gain.setValueAtTime(idx, t);
        mg.gain.setTargetAtTime(idx * 0.18, t, 0.22);
        if (amt < 1) {
          const cg = ctx.createGain();
          cg.gain.value = amt;
          car.disconnect();
          car.connect(cg);
          cg.connect(v.e);
        }
      }
      adsr(v.e.gain, t, 0.5 * vel, 0.003, 0.7, 0.3, tEnd, 0.18);
      v.run(t, tEnd + 1.2);
    },

    piano(out, t, tEnd, f, vel) {
      const v = makeVoice(out);
      const flt = ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.Q.value = 0.5;
      flt.connect(v.e);
      v.wave(PIANO_WAVE[0], PIANO_WAVE[1], f, -2.5, flt);
      v.wave(PIANO_WAVE[0], PIANO_WAVE[1], f, 2.5, flt);
      const top = clamp(f * 4 + vel * 5000, 1200, 12000);
      flt.frequency.setValueAtTime(top, t);
      flt.frequency.setTargetAtTime(Math.max(900, f * 2), t, 0.35);
      const g = v.e.gain;
      g.setValueAtTime(0, t);
      g.linearRampToValueAtTime(0.45 * vel, t + 0.002);
      g.setTargetAtTime(0.45 * vel * 0.35, t + 0.002, 0.18);
      g.setTargetAtTime(0.0, t + 0.3, 1.4 - clamp((f - 100) / 1500, 0, 0.9));
      g.cancelScheduledValues(tEnd);
      g.setTargetAtTime(0, tEnd, 0.22);
      // the scheduled release replaces the long decay once the key is up
      v.run(t, tEnd + 1.4);
    },

    pad(out, t, tEnd, f, vel) {
      const v = makeVoice(out);
      const flt = ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.Q.value = 0.9;
      flt.frequency.value = 1100 + f;
      flt.connect(v.e);
      const oscs = [
        v.osc("sawtooth", f, -11, flt),
        v.osc("sawtooth", f, 0, flt),
        v.osc("sawtooth", f, 11, flt),
        v.osc("triangle", f / 2, 4, flt),
      ];
      void oscs;
      const lfo = v.osc("sine", 0.13 + Math.random() * 0.1);
      const lg = ctx.createGain();
      lg.gain.value = 500;
      lfo.disconnect();
      lfo.connect(lg);
      lg.connect(flt.frequency);
      adsr(v.e.gain, t, 0.2 * vel, 0.55, 0.6, 1, tEnd, 0.5);
      v.run(t, tEnd + 3);
    },

    strings(out, t, tEnd, f, vel) {
      const v = makeVoice(out);
      const flt = ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.frequency.value = 3200;
      flt.Q.value = 0.6;
      const hs = ctx.createBiquadFilter();
      hs.type = "highshelf";
      hs.frequency.value = 3500;
      hs.gain.value = -4;
      flt.connect(hs);
      hs.connect(v.e);
      const oscs = [-9, -3, 3, 9].map((d) => v.osc("sawtooth", f, d, flt));
      vibrato(v, oscs, t, 5.4, 7, 0.2);
      adsr(v.e.gain, t, 0.2 * vel, 0.28, 0.5, 1, tEnd, 0.35);
      v.run(t, tEnd + 2.5);
    },

    pluck(out, t, tEnd, f, vel) {
      const v = makeVoice(out);
      const flt = ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.Q.value = 2.5;
      flt.connect(v.e);
      v.osc("sawtooth", f, -6, flt);
      v.osc("square", f, 6, flt);
      v.osc("triangle", f * 2, 0, flt);
      flt.frequency.setValueAtTime(clamp(f * 3 + vel * 4500, 800, 9000), t);
      flt.frequency.setTargetAtTime(Math.max(350, f * 0.9), t, 0.09);
      const g = v.e.gain;
      g.setValueAtTime(0, t);
      g.linearRampToValueAtTime(0.4 * vel, t + 0.002);
      g.setTargetAtTime(0, t + 0.002, 0.16);
      v.run(t, t + 1.2);
      void tEnd;
    },

    lead(out, t, tEnd, f, vel) {
      const v = makeVoice(out);
      const flt = ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.Q.value = 2.2;
      flt.frequency.setValueAtTime(clamp(f * 8, 2500, 9000), t);
      flt.frequency.setTargetAtTime(clamp(f * 4, 1800, 5000), t, 0.15);
      flt.connect(v.e);
      const oscs = [
        v.osc("sawtooth", f, -8, flt),
        v.osc("sawtooth", f, 8, flt),
        v.osc("square", f, 0, flt),
      ];
      vibrato(v, oscs, t, 5.6, 9, 0.18);
      adsr(v.e.gain, t, 0.2 * vel, 0.008, 0.2, 0.8, tEnd, 0.09);
      v.run(t, tEnd + 0.7);
    },

    bell(out, t, tEnd, f, vel) {
      const v = makeVoice(out);
      // inharmonic FM bell plus a few ringing partials
      const car = v.osc("sine", f);
      const mod = v.osc("sine", f * 3.5);
      const mg = ctx.createGain();
      mod.disconnect();
      mod.connect(mg);
      mg.connect(car.frequency);
      mg.gain.setValueAtTime(f * (1 + vel * 3.2), t);
      mg.gain.setTargetAtTime(f * 0.15, t, 0.5);
      for (const [r, a, d] of [
        [2.76, 0.22, 0.6],
        [5.4, 0.1, 0.3],
      ]) {
        const o = v.osc("sine", f * r, 0, ctx.createGain());
        const g = ctx.createGain();
        o.disconnect();
        o.connect(g);
        g.connect(v.e);
        g.gain.setValueAtTime(a * vel, t);
        g.gain.setTargetAtTime(0, t, d);
      }
      const g = v.e.gain;
      g.setValueAtTime(0, t);
      g.linearRampToValueAtTime(0.4 * vel, t + 0.001);
      g.setTargetAtTime(0, t + 0.001, 1.1);
      v.run(t, t + 5);
      void tEnd;
    },

    organ(out, t, tEnd, f, vel) {
      const v = makeVoice(out);
      const oscs = [
        v.wave(ORGAN_WAVE[0], ORGAN_WAVE[1], f, 0),
        v.wave(ORGAN_WAVE[0], ORGAN_WAVE[1], f, 3),
        v.osc("sine", f / 2, 0),
      ];
      vibrato(v, oscs, t, 6.2, 5, 0);
      // key click
      const ck = ctx.createGain();
      ck.gain.setValueAtTime(0.1 * vel, t);
      ck.gain.setTargetAtTime(0, t, 0.004);
      const hpf = ctx.createBiquadFilter();
      hpf.type = "highpass";
      hpf.frequency.value = 2500;
      v.noise(hpf);
      hpf.connect(ck);
      ck.connect(v.e);
      adsr(v.e.gain, t, 0.3 * vel, 0.006, 0.05, 1, tEnd, 0.04);
      v.run(t, tEnd + 0.3);
    },

    brass(out, t, tEnd, f, vel) {
      const v = makeVoice(out);
      const flt = ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.Q.value = 1.6;
      const top = clamp(f * 6 + vel * 1800, 1500, 6000);
      flt.frequency.setValueAtTime(350, t);
      flt.frequency.linearRampToValueAtTime(top, t + 0.09);
      flt.frequency.setTargetAtTime(top * 0.6, t + 0.09, 0.25);
      flt.connect(v.e);
      const oscs = [
        v.osc("sawtooth", f, -5, flt),
        v.osc("sawtooth", f, 5, flt),
      ];
      vibrato(v, oscs, t, 5.2, 6, 0.35);
      adsr(v.e.gain, t, 0.32 * vel, 0.05, 0.2, 0.85, tEnd, 0.08);
      v.run(t, tEnd + 0.6);
    },
  };

  // ---------- playing one event ----------
  /** One sample from `t`. With `loop` ([start, end] seconds, a held
   * instrument's) and a `dur`, the loop repeats until the note ends. */
  function playSampleHit(
    chain,
    buf,
    t,
    vel,
    rate = 1,
    dur = 0,
    release = 0.03,
    loop,
  ) {
    const v = makeVoice(chain.in);
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = rate;
    if (loop && dur > 0) {
      s.loop = true;
      s.loopStart = loop[0];
      s.loopEnd = loop[1];
    }
    s.connect(v.e);
    v.srcs.push(s);
    const g = v.e.gain;
    const peak = clamp(vel, 0.02, 1) ** 1.35;
    g.setValueAtTime(peak, t);
    const len = s.loop ? Infinity : buf.duration / rate;
    if (dur > 0 && dur < len) g.setTargetAtTime(0, t + dur, release);
    v.run(t, t + Math.min(len, dur > 0 ? dur + release * 6 : len) + 0.05);
    return v;
  }

  /** One note of a multi-sampled instrument. A softer note is also darker,
   * the way a piano hammer hits: one recorded layer covers every velocity. */
  function instrumentNote(chain, inst, t, midi, vel, dur) {
    const { buf, rate, loop } = tuned(inst, midi);
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.Q.value = 0.5;
    tone.frequency.value = 1800 + 16000 * clamp(vel, 0, 1) ** 2;
    tone.connect(chain.in);
    const v = playSampleHit(
      { in: tone },
      buf,
      t,
      vel,
      rate,
      dur,
      inst.release,
      loop,
    );
    v.srcs[0].addEventListener("ended", () => tone.disconnect());
    return v;
  }

  function drumHit(chain, trk, t, vel) {
    // one voice at a time per drum track: a new hit chokes the old tail
    if (chain.choke && !chain.choke.done) chain.choke.kill(t, 0.006);
    chain.choke = null;
    if (isSample(trk.sound)) {
      const b = samples.get(trk.sound);
      if (usable(b))
        chain.choke = b.zones
          ? instrumentNote(chain, b, t, 60, vel, stepDur() * 2)
          : playSampleHit(chain, b, t, vel);
    } else {
      playSynth(chain, trk.sound, t, t + stepDur() * 2, 36, vel);
    }
  }

  function playSynth(chain, sound, t, tEnd, midi, vel, outNode) {
    const name = sound.slice(6);
    const fn = PRESETS[name] || PRESETS.keys;
    if (!offline && voices.size > 120) return;
    fn(outNode || chain.in, t, tEnd, hz(midi), clamp(vel, 0.05, 1), chain);
  }

  function noteOn(chain, trk, n, t) {
    const dur = n.len * stepDur();
    if (isSample(trk.sound)) {
      const b = samples.get(trk.sound);
      if (!usable(b)) return;
      if (b.zones) instrumentNote(chain, b, t, n.p, n.vel, dur);
      else playSampleHit(chain, b, t, n.vel, tuned(b, n.p).rate, dur);
    } else playSynth(chain, trk.sound, t, t + dur, n.p, n.vel);
  }

  function click(t, accent) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = accent ? 1900 : 1250;
    g.gain.setValueAtTime(accent ? 0.5 : 0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
    o.connect(g);
    g.connect(master);
    o.start(t);
    o.stop(t + 0.05);
  }

  // ---------- the beat ----------
  const sig = (a) => {
    let s = "";
    for (const x of a) s += `${x.p ?? ""},${x.at},${x.len ?? ""},${x.vel};`;
    return s;
  };

  function setBeat(b) {
    if (!b || !Array.isArray(b.tracks)) return;
    ensureCtx();
    const tempoChanged = !beat || b.tempo !== beat.tempo;
    beat = b;
    if (range) clampRange(b.bars * STEPS_PER_BAR);
    if (!playing) curTempo = b.tempo;
    if (tempoChanged) setDelayTime(false);
    const ids = new Set();
    const anySolo = b.tracks.some((t) => t.solo);
    for (const trk of b.tracks) {
      ids.add(trk.id);
      let c = tracks.get(trk.id);
      const fresh = !c;
      if (fresh) {
        c = makeChain(trk.id);
        tracks.set(trk.id, c);
      }
      c.trk = trk;
      applyLevers(c, trk, fresh);
      const audible = !trk.mute && (!anySolo || trk.solo);
      if (fresh) c.mute.gain.value = audible ? 1 : 0;
      else glide(c.mute.gain, audible ? 1 : 0, 0.015);
      c.audible = audible;
      // index events by step, only when they changed
      const s =
        trk.kind === "drums" ? sig(trk.hits || []) : sig(trk.notes || []);
      if (c.sig !== s) {
        c.sig = s;
        c.byStep = new Map();
        for (const e of trk.kind === "drums"
          ? trk.hits || []
          : trk.notes || []) {
          const l = c.byStep.get(e.at);
          if (l) l.push(e);
          else c.byStep.set(e.at, [e]);
        }
      }
      if (isSample(trk.sound)) loadSample(trk.sound);
    }
    for (const [id, c] of tracks)
      if (!ids.has(id)) {
        tracks.delete(id);
        glide(c.mute.gain, 0, 0.01);
        setTimeout(() => {
          try {
            c.pan.disconnect();
            c.revSend.disconnect();
            c.dlySend.disconnect();
            c.in.disconnect();
          } catch (_) {}
        }, 4000);
      }
  }

  // ---------- the scheduler ----------
  function scheduleStep(s, t) {
    const sd = stepDur();
    const swung = s % 2 === 1 ? t + (beat.swing || 0) * (sd / 3) : t;
    if (!once && beat.metronome && s % 4 === 0)
      click(t, s % STEPS_PER_BAR === 0);
    for (const c of tracks.values()) {
      if (!c.audible || !c.byStep) continue;
      if (once && c.id !== once.trackId) continue;
      const ev = c.byStep.get(s);
      if (!ev) continue;
      if (c.trk.kind === "drums")
        for (const h of ev) {
          // roll: N evenly spaced repeats inside the one step, falling in velocity
          const r = h.roll >= 2 && h.roll <= 4 ? h.roll : 1;
          for (let k = 0; k < r; k++)
            drumHit(c, c.trk, swung + (k * sd) / r, h.vel * 0.85 ** k);
        }
      else for (const n of ev) noteOn(c, c.trk, n, swung);
    }
    if (!once && stepFn) {
      const my = epoch;
      const delay = Math.max(0, (swung - ctx.currentTime) * 1000);
      setTimeout(() => {
        if (my === epoch && playing) stepFn(s);
      }, delay);
    }
  }

  function tick() {
    if (!playing || !beat) return;
    const now = ctx.currentTime;
    if (nextTime < now - 0.15) nextTime = now + 0.03; // throttled tab: don't burst
    while (nextTime < now + LOOKAHEAD) {
      const total = beat.bars * STEPS_PER_BAR;
      if (range) clampRange(total);
      const lo = range ? range.from : 0;
      const hi = range ? range.to : total;
      if (!once && step >= hi) step = lo;
      if (once && step >= once.endStep) {
        // preview is over: let the tail ring, then stop
        previewTimer = setTimeout(
          () => {
            if (once) stop();
          },
          Math.max(0, (nextTime - now) * 1000) + 1800,
        );
        clearInterval(timer);
        timer = null;
        return;
      }
      scheduleStep(step, nextTime);
      step++;
      if (!once && step >= hi) step = lo;
      // a tempo change takes effect on the next beat
      if (step % 4 === 0 && curTempo !== beat.tempo) {
        curTempo = beat.tempo;
        setDelayTime(false);
      }
      nextTime += stepDur();
    }
  }

  /** Keeps the loop range inside the song (bars can shrink under it). */
  function clampRange(total) {
    if (range.to > total) range.to = total;
    if (range.from >= range.to)
      range = range.to > 1 ? { from: 0, to: range.to } : null;
  }

  function begin(fromStep) {
    ensureCtx();
    ctx.resume();
    killVoices();
    clearInterval(timer);
    clearTimeout(previewTimer);
    epoch++;
    curTempo = beat ? beat.tempo : curTempo;
    setDelayTime(false);
    step = clamp(
      Math.floor(fromStep) || 0,
      0,
      beat ? beat.bars * STEPS_PER_BAR - 1 : 0,
    );
    nextTime = ctx.currentTime + 0.06;
    playing = true;
    timer = setInterval(tick, TICK_MS);
    tick();
  }

  function killVoices() {
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const v of voices) v.kill(now, 0.012);
    for (const c of tracks.values()) {
      c.mono = null;
      c.choke = null;
    }
  }

  function stop() {
    clearInterval(timer);
    clearTimeout(previewTimer);
    timer = null;
    epoch++;
    playing = false;
    once = null;
    killVoices();
    range = null;
  }

  // ---------- export ----------
  /** The whole song played once, without the metronome, rendered offline,
   * plus `tail` seconds for reverb and releases to ring out. Live playback
   * carries on: its state is set aside only while the render is scheduled,
   * which runs in one go, so no live tick can see the render's graph. */
  async function render(b, tail = 2.5) {
    for (const t of b.tracks) if (isSample(t.sound)) loadSample(t.sound);
    await ready();
    const total = b.bars * STEPS_PER_BAR;
    const sd = 60 / b.tempo / 4;
    const out = new OfflineAudioContext(
      2,
      Math.ceil((0.05 + total * sd + tail) * 44100),
      44100,
    );
    const live = {
      ctx,
      master,
      reverbIn,
      delayIn,
      auditionBus,
      noiseBuf,
      tracks,
      voices,
      beat,
      curTempo,
      once,
      range,
      stepFn,
    };
    try {
      ctx = out;
      tracks = new Map();
      voices = new Set();
      beat = null;
      once = range = stepFn = null;
      offline = true;
      buildBus();
      setBeat({ ...b, metronome: false });
      curTempo = b.tempo;
      setDelayTime(true);
      for (let s = 0; s < total; s++) scheduleStep(s, 0.05 + s * sd);
    } finally {
      ({
        ctx,
        master,
        reverbIn,
        delayIn,
        auditionBus,
        noiseBuf,
        tracks,
        voices,
        beat,
        curTempo,
        once,
        range,
        stepFn,
      } = live);
      offline = false;
    }
    return out.startRendering();
  }

  // ---------- public API ----------
  function start() {
    const c = ensureCtx();
    return c.resume();
  }

  function play(fromStep = 0, toStep) {
    if (!beat) return;
    once = null;
    range = null;
    if (toStep != null && toStep > fromStep) {
      const total = beat.bars * STEPS_PER_BAR;
      const to = Math.min(Math.round(toStep), total);
      const from = clamp(Math.floor(fromStep), 0, to - 1);
      range = { from, to };
      fromStep = from;
    }
    begin(fromStep);
  }

  function preview(trackId) {
    if (!beat) return;
    const trk = beat.tracks.find((t) => t.id === trackId);
    if (!trk) return;
    let last = 0;
    for (const e of trk.kind === "drums" ? trk.hits : trk.notes)
      last = Math.max(last, e.at + (e.len || 1));
    once = {
      trackId,
      endStep: Math.min(
        beat.bars * STEPS_PER_BAR,
        Math.max(
          STEPS_PER_BAR,
          Math.ceil(last / STEPS_PER_BAR) * STEPS_PER_BAR,
        ),
      ),
    };
    range = null;
    begin(0);
  }

  function audition(sound, midi = 60) {
    ensureCtx();
    ctx.resume();
    if (sound == null) return;
    const mine = beat?.tracks.find((t) => t.sound === sound);
    const chain = (mine && tracks.get(mine.id)) || {
      in: auditionBus,
      mono: null,
      choke: null,
    };
    const t = ctx.currentTime + 0.01;
    if (isSample(sound)) {
      loadSample(sound);
      const go = () => {
        const b = samples.get(sound);
        if (!usable(b)) return;
        if (b.zones)
          instrumentNote(chain, b, ctx.currentTime + 0.005, midi, 0.8, 1);
        else if (mine && mine.kind === "melodic")
          playSampleHit(
            chain,
            b,
            ctx.currentTime + 0.005,
            0.8,
            tuned(b, midi).rate,
            1,
          );
        else playSampleHit(chain, b, ctx.currentTime + 0.005, 0.85);
      };
      if (samples.get(sound) === "loading") Promise.all([...pending]).then(go);
      else go();
    } else {
      const len = 0.6;
      chain.mono = null; // an audition never glides into a playing note
      playSynth(chain, sound, t, t + len, midi, 0.85, chain.in);
    }
  }

  function ready() {
    return Promise.all([...pending]).then(() =>
      pending.size ? ready() : undefined,
    );
  }

  window.Engine = {
    start,
    setBeat,
    play,
    stop,
    isPlaying: () => playing,
    isLooping: () =>
      playing && range ? { from: range.from, to: range.to } : null,
    onStep: (fn) => {
      stepFn = fn instanceof Function ? fn : null;
    },
    preview,
    audition,
    ready,
    render,
  };
})();
