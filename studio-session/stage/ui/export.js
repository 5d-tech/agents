// Export MP3: the whole song, once, rendered offline by the engine, encoded
// to a 192 kbps stereo MP3 (window.lamejs), and offered to the person through
// the host's saveFile. The host asks them before anything is written; the
// result shows as a note in the chat.
(() => {
  const S = window.S;
  const button = document.querySelector("#export");
  const label = button.querySelector("span");
  const BLOCK = 1152; // samples per MP3 frame
  const KBPS = 192;

  /** Float samples to 16-bit. */
  function pcm(f) {
    const out = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) {
      const x = Math.max(-1, Math.min(1, f[i]));
      out[i] = x < 0 ? x * 0x8000 : x * 0x7fff;
    }
    return out;
  }

  /** An AudioBuffer as MP3 bytes, yielding now and then so the page stays live. */
  async function encode(buf) {
    const left = pcm(buf.getChannelData(0));
    const right = pcm(buf.getChannelData(1));
    const enc = new window.lamejs.Mp3Encoder(2, buf.sampleRate, KBPS);
    const parts = [];
    for (let i = 0; i < left.length; i += BLOCK) {
      const out = enc.encodeBuffer(
        left.subarray(i, i + BLOCK),
        right.subarray(i, i + BLOCK),
      );
      if (out.length) parts.push(out);
      if (i % (BLOCK * 200) === 0) await new Promise((r) => setTimeout(r));
    }
    parts.push(enc.flush());
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      bytes.set(p, at);
      at += p.length;
    }
    return bytes;
  }

  /** "J Dilla beat": the host keeps only the text before a dot, so none. */
  const fileName = () =>
    `${(S.beat.persona?.name || "Studio Session").replaceAll(".", "")} beat`;

  button.addEventListener("click", async () => {
    if (!window.Engine?.render || !window.lamejs)
      return S.notice("This studio can't export audio.");
    if (!S.beat.tracks.length)
      return S.notice("Add a track first, then export.");
    button.disabled = true;
    label.textContent = "Exporting…";
    try {
      const bytes = await encode(await window.Engine.render(S.beat));
      const { name } = await S.saveFile(fileName(), bytes.buffer);
      S.notice(`Saved as ${name}.`);
    } catch (error) {
      const code = String(error?.message || error);
      S.notice(
        code === "declined" ? "Not saved." : `Couldn't save the MP3 (${code}).`,
      );
    } finally {
      button.disabled = false;
      label.textContent = "Export MP3";
    }
  });
})();
