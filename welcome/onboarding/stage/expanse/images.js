// Images the agent sends through ops, in pieces (onboarding/place/send-images.ts):
//
//   image.part {key, i, n, type, b64}   one piece; with all n, the image is
//                                       ready at a blob: URL
//   E.imageSrc(src)    a promise of a usable URL: `image:<key>` waits for
//                      that image; any other src is returned as it is
(() => {
  const parts = new Map(); // key → { n, type, got: [] }
  const ready = new Map(); // key → blob: URL
  const waiting = new Map(); // key → [resolve]
  E.ops["image.part"] = ({ key, i, n, type, b64 }) => {
    if (!E.is.string(key) || ready.has(key)) return;
    const p = parts.get(key) ?? {
      n: Number(n) || 1,
      type: String(type || "image/jpeg"),
      got: [],
    };
    parts.set(key, p);
    p.got[Number(i) || 0] = String(b64 || "");
    if (p.got.filter((x) => x !== undefined).length < p.n) return;
    const bytes = p.got.map((s) =>
      Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
    );
    const url = URL.createObjectURL(new Blob(bytes, { type: p.type }));
    parts.delete(key);
    ready.set(key, url);
    for (const done of waiting.get(key) ?? []) done(url);
    waiting.delete(key);
  };
  E.imageSrc = (src) => {
    const s = String(src || "");
    if (!s.startsWith("image:")) return Promise.resolve(s);
    const key = s.slice(6);
    if (ready.has(key)) return Promise.resolve(ready.get(key));
    return new Promise((done) =>
      waiting.set(key, [...(waiting.get(key) ?? []), done]),
    );
  };
})();
