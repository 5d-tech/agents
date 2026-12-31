// Counts the memory the scene holds in the browser, for memory.test.ts: what
// it asks WebGL for (textures, render targets, buffers, a canvas's own
// screens), its 2D canvases and its rendered sounds. What it asks for, by
// size, not what a browser really uses, which is more. In MB.

// Runs in the page before its own scripts: window.__held() is what's held now.
(() => {
  const MB = 1024 * 1024;
  // bytes a pixel, for the formats that aren't 4
  const BYTES = {
    34842: 8, // RGBA16F
    34836: 16, // RGBA32F
    33321: 1, // R8
    6403: 1, // RED
    33323: 2, // RG8
    33325: 2, // R16F
    33327: 8, // RG32F
    33189: 2, // DEPTH_COMPONENT16
  };
  const size = (w, h, format, layers = 1) =>
    w * h * layers * (BYTES[format] ?? 4);
  const kept = new Map();
  const of = (gl) => {
    let k = kept.get(gl);
    if (!k) {
      k = {
        textures: new Map(),
        targets: new Map(),
        buffers: new Map(),
        texture: null,
        target: null,
        bound: new Map(),
        lost: false,
      };
      kept.set(gl, k);
    }
    return k;
  };
  const texture = (gl, key, bytes) => {
    const k = of(gl);
    if (!k.texture) return;
    const levels = k.textures.get(k.texture) ?? new Map();
    levels.set(key, bytes);
    k.textures.set(k.texture, levels);
  };
  const P = WebGL2RenderingContext.prototype;
  /** After a call to one of its methods, `see` gets the context and what it
   * was called with. */
  const after = (name, see) => {
    const real = P[name];
    P[name] = function (...args) {
      const got = real.apply(this, args);
      see(this, args);
      return got;
    };
  };
  const n = (v) => Number(v) || 0;
  after("bindTexture", (gl, [, t]) => {
    of(gl).texture = t instanceof WebGLTexture ? t : null;
  });
  after("texImage2D", (gl, a) => {
    const from = a[5];
    const [w, h] =
      a.length >= 9
        ? [n(a[3]), n(a[4])]
        : from instanceof HTMLCanvasElement ||
            from instanceof HTMLImageElement ||
            from instanceof ImageBitmap ||
            from instanceof ImageData
          ? [from.width, from.height]
          : [0, 0];
    texture(gl, `${a[0]}:${a[1]}`, size(w, h, n(a[2])));
  });
  after("texImage3D", (gl, a) =>
    texture(gl, `${a[0]}:${a[1]}`, size(n(a[3]), n(a[4]), n(a[2]), n(a[5]))),
  );
  after("texStorage2D", (gl, [target, levels, format, w, h]) => {
    for (let i = 0; i < n(levels); i++)
      texture(
        gl,
        `s:${i}`,
        size(
          Math.max(1, n(w) >> i),
          Math.max(1, n(h) >> i),
          n(format),
          target === 34067 ? 6 : 1,
        ),
      );
  });
  after("texStorage3D", (gl, [, levels, format, w, h, d]) => {
    for (let i = 0; i < n(levels); i++)
      texture(
        gl,
        `s:${i}`,
        size(Math.max(1, n(w) >> i), Math.max(1, n(h) >> i), n(format), n(d)),
      );
  });
  after("deleteTexture", (gl, [t]) => {
    if (t instanceof WebGLTexture) of(gl).textures.delete(t);
  });
  after("bindRenderbuffer", (gl, [, r]) => {
    of(gl).target = r instanceof WebGLRenderbuffer ? r : null;
  });
  after("renderbufferStorage", (gl, [, format, w, h]) => {
    const { target, targets } = of(gl);
    if (target) targets.set(target, size(n(w), n(h), n(format)));
  });
  after("renderbufferStorageMultisample", (gl, [, samples, format, w, h]) => {
    const { target, targets } = of(gl);
    if (target)
      targets.set(target, size(n(w), n(h), n(format), Math.max(1, n(samples))));
  });
  after("deleteRenderbuffer", (gl, [r]) => {
    if (r instanceof WebGLRenderbuffer) of(gl).targets.delete(r);
  });
  after("bindBuffer", (gl, [target, b]) => {
    of(gl).bound.set(n(target), b instanceof WebGLBuffer ? b : null);
  });
  after("bufferData", (gl, [target, data]) => {
    const { bound, buffers } = of(gl);
    const b = bound.get(n(target));
    if (b)
      buffers.set(
        b,
        ArrayBuffer.isView(data) || data instanceof ArrayBuffer
          ? data.byteLength
          : n(data),
      );
  });
  after("deleteBuffer", (gl, [b]) => {
    if (b instanceof WebGLBuffer) of(gl).buffers.delete(b);
  });
  // canvases, held weakly, so one that's let go isn't counted
  const canvases = [];
  const seen = new WeakSet();
  const gls = new Map();
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (...args) {
    const got = get.apply(this, args);
    if (got instanceof WebGL2RenderingContext) {
      if (!gls.has(got)) {
        gls.set(got, new WeakRef(this));
        this.addEventListener("webglcontextlost", () => {
          of(got).lost = true;
          gls.delete(got);
          kept.delete(got);
        });
      }
    } else if (got && !seen.has(this)) {
      seen.add(this);
      canvases.push(new WeakRef(this));
    }
    return got;
  };
  // rendered sounds, until they're let go
  const sounds = [];
  const start = OfflineAudioContext.prototype.startRendering;
  OfflineAudioContext.prototype.startRendering = async function () {
    const made = await start.call(this);
    sounds.push(new WeakRef(made));
    return made;
  };
  const sum = (list) => {
    let all = 0;
    for (const v of list) all += v;
    return all;
  };
  window.__held = () => {
    const contexts = [...kept.values()].filter((k) => !k.lost);
    const mb = {
      textures: sum(
        contexts.flatMap((k) =>
          [...k.textures.values()].map((levels) => sum(levels.values())),
        ),
      ),
      targets: sum(contexts.flatMap((k) => [...k.targets.values()])),
      buffers: sum(contexts.flatMap((k) => [...k.buffers.values()])),
      // (drawn to, shown, and one on its way)
      screens: sum(
        [...gls.values()].map((ref) => {
          const cv = ref.deref();
          return cv ? cv.width * cv.height * 4 * 3 : 0;
        }),
      ),
      canvases: sum(
        canvases.map((ref) => {
          const cv = ref.deref();
          return cv ? cv.width * cv.height * 4 : 0;
        }),
      ),
      sound: sum(
        sounds.map((ref) => {
          const b = ref.deref();
          return b ? b.length * b.numberOfChannels * 4 : 0;
        }),
      ),
    };
    const round = (v) => Math.round(v / MB);
    return {
      textures: round(mb.textures),
      targets: round(mb.targets),
      buffers: round(mb.buffers),
      screens: round(mb.screens),
      canvases: round(mb.canvases),
      sound: round(mb.sound),
      all: round(sum(Object.values(mb))),
    };
  };
})();
