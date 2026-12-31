// Words on the stage: the caption, and what the person said under it.
//
//   E.caption(text, hold)   one caption, word by word; resolves once it has been read
//   E.youSaid(text)         a quiet line under the caption, then gone: what the person said
//   E.captionVoice          who's speaking: null (the blob), or { name, label } for
//                           another voice (the `captions` op sets it). Its lines get
//                           the label above them and data-voice="<name>" on the
//                           caption, for the page's CSS to give it a look
//   E.captionSwap           words said another way here, { as sent: as shown }
//                           (the `captions` op's `swap`, sent inside `phone: {…}`:
//                           the agent doesn't know the screen it's on)
//   "caption.word" events   on document, as each word appears: { i, word, words,
//                           voice }, for anything that moves with the words
//   E.uncaption(text)       fades the caption out, if it's still `text`
//   E.clearCaption()        fades out whatever caption is up (op caption.clear)
(() => {
  const $ = (s) => document.querySelector(s);
  const { esc, sleep } = E;
  const cap = $("#caption"),
    youSaid = $("#you-said");

  /** The line as it's shown here. */
  const shown = (text) =>
    String(text)
      .split(" ")
      .map((w) =>
        Object.hasOwn(E.captionSwap ?? {}, w) ? String(E.captionSwap[w]) : w,
      )
      .join(" ");

  E.caption = async (text, hold = 0) => {
    cap.classList.add("out");
    await sleep(cap.textContent ? 450 : 0);
    cap.classList.remove("out");
    const voice = E.captionVoice;
    const words = shown(text).split(" ");
    if (voice) cap.dataset.voice = voice.name;
    else delete cap.dataset.voice;
    cap.innerHTML =
      (voice?.label ? `<span class="label">${esc(voice.label)}</span>` : "") +
      words
        .map(
          (w, i) =>
            `<span class="w" style="animation-delay:${(i * 0.07).toFixed(2)}s">${esc(w)}</span>`,
        )
        .join(" ");
    words.forEach((word, i) => {
      setTimeout(
        () =>
          document.dispatchEvent(
            new CustomEvent("caption.word", {
              detail: {
                i,
                word,
                words: words.length,
                voice: voice?.name ?? null,
              },
            }),
          ),
        i * 70,
      );
    });
    if (window.Pr && !voice) window.Pr.pulse = 0.08;
    // (and a pause after it, where the scene has asked for a slower pace)
    await sleep(1100 + String(text).length * 48 + hold + (E.captionGap || 0));
  };

  E.captionVoice = null;
  E.captionSwap = null;
  E.uncaption = async (text) => {
    if (cap.textContent !== String(text) || cap.classList.contains("out"))
      return;
    cap.classList.add("out");
    await sleep(450);
    if (cap.textContent === String(text) && cap.classList.contains("out")) {
      cap.innerHTML = "";
      cap.classList.remove("out", "big");
    }
  };

  /** Fades out whatever caption is up, now (an op too: caption.clear). */
  E.clearCaption = async () => {
    if (!cap.textContent) return;
    const was = cap.innerHTML;
    cap.classList.add("out");
    await sleep(E.replaying?.() ? 0 : 450);
    if (cap.innerHTML === was) {
      cap.innerHTML = "";
      cap.classList.remove("out", "big");
    }
  };
  E.ops ||= {};
  E.ops["caption.clear"] = () => {
    void E.clearCaption();
  };

  E.youSaid = (text) => {
    youSaid.textContent = text;
    youSaid.classList.remove("on");
    void youSaid.offsetWidth;
    youSaid.classList.add("on");
  };
})();
