// The scene's own chat, in Agency's look (chat.css). Agency hides its
// timeline while the scene is up, so the scene draws the conversation: every
// message, including those from before the scene was installed (chat.carry),
// in Agency's plain look, so at first nothing seems to change. Then it eases
// into Welcome's own look (chat.dress). The person types in Agency's own
// message box, or picks a suggestion over it (reply.js).
//
// Once the other side is open (E.room.up), the agent's lines are the blob's
// words (words.js, through E.caption) and what the person says is a quiet
// line under them (E.youSaid).
//
//   E.agentSays(text, { pace, content, cut })   a message: paced live (typing
//                          dots, the bubble, time to read it), at once when
//                          replayed. An html block in `content` is a card.
//                          `cut`, a promise: once it settles, a line still in
//                          its dots is dropped and one on screen stops waiting
//                          to be read. Resolves true if the line was shown
//   E.personSays(text, { typed })   their bubble. What they typed (`typed`)
//                          shows only while a beat waits for it (`listen`),
//                          and after the welcome, in the talk once it's open
//                          (part.talk): never on the stage during the welcome
//   E.thinking(on)         typing dots while a model turn runs
//   E.chips(items)         (Welcome sends none; kept for the engine)
//   E.room.up() / down()   the other side open, or the chat back
//   Chat.column            the message column, for the break (crack.js)
//
// Ops:
//   chat.carry {messages: [{content}], at}   the messages said in Agency's own
//                          chat before the scene, which the scene never got:
//                          drawn at once, as they were there. `at`: when the
//                          card was sent (epoch ms), so its waves carry on
//                          from where they are. The agent's next line
//                          joins the last of them
//   chat.dress             the chat has Welcome's look: what's said next waits
//                          for the ripple, which starts by itself the moment
//                          the scene is shown with Agency's messages in it
//   listen {on}            whether a beat waits for what they type
(() => {
  const $ = (id) => document.getElementById(id);
  const chat = $("chat"),
    column = $("column"),
    scroll = $("scroll"),
    room = $("room");
  const { esc, sleep } = E;

  // Pacing, in ms.
  const PACE = {
    dots: (text) => Math.min(1100, 350 + text.length * 10),
    cardDots: 1000,
    read: (text) => 300 + text.length * 22,
    cardRead: 2200,
  };
  // The agent's icon: a small copy, embedded in the page by the build (a
  // <meta name="scene-asset">), or beside the page when it's opened as is.
  const ICON =
    document.querySelector('meta[name="scene-asset"][data-name="avatar"]')
      ?.content || "chat/avatar.png";

  const toBottom = () =>
    requestAnimationFrame(() => (scroll.scrollTop = scroll.scrollHeight));
  const el = (tag, cls, html) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  };

  // The agent's current turn: consecutive messages stack beside one avatar
  // until the person says something.
  let stack = null;
  function agentStack(wide) {
    if (stack?.isConnected) {
      if (wide) stack.closest(".turn").classList.add("wide");
      return stack;
    }
    const turn = el("div", `turn agent${wide ? " wide" : ""}`);
    const row = el("div", "row");
    const avatar = el("img", "avatar");
    avatar.src = ICON;
    avatar.alt = "";
    avatar.decoding = "sync";
    stack = el("div", "stack");
    row.append(avatar, stack);
    turn.append(row);
    column.append(turn);
    return stack;
  }

  // A line's text, with **strong** kept (the only markup the agent uses).
  const rich = (text) =>
    esc(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

  // The chat's face, loaded while the scene is still hidden: the first frame
  // anyone sees has its words.
  for (const weight of [400, 500, 700])
    document.fonts?.load(`${weight} 14px "Rubik Variable"`).catch(() => {});

  const CARD_MOST = 500;
  const cardShell = (block) => {
    const wrap = el("div", "snippet");
    const chrome = el("div", "chrome");
    chrome.append(el("span", "t", esc(block.title || "")));
    wrap.append(chrome);
    return wrap;
  };
  const cardHeight = (block) =>
    `${Math.min(CARD_MOST, Number(block.height) || 300)}px`;

  // A card from before the scene, drawn in the page (a shadow root keeps its
  // styles to itself), not in a frame: a frame paints late, and starts its
  // animations over when the scene is shown, so the card would blink. Only
  // for chat.carry, whose cards are the agent's own files. `since`: when
  // Agency showed it (performance.now()).
  function carriedCard(block, since) {
    const wrap = cardShell(block);
    // Agency's own buttons, as they look: they fade as the chat dresses.
    wrap.firstChild.append(
      el("span", "src", "Show source"),
      el(
        "span",
        "x",
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4"/></svg>',
      ),
    );
    const face = el("div", "face");
    face.style.height = cardHeight(block);
    face.attachShadow({ mode: "open" }).innerHTML = String(block.html);
    wrap.append(face);
    // (hidden, no frame runs: this one is the first once it's shown, before
    // anything is painted)
    requestAnimationFrame(() => {
      const t = performance.now() - since;
      for (const a of face.shadowRoot.getAnimations?.() ?? [])
        a.currentTime = t;
    });
    return wrap;
  }

  // An html content block as Agency's card: its chrome, then the markup in a
  // sandboxed frame with the snippet policy (Portal.md, "HTML snippets").
  const SNIPPET_CSP =
    "default-src 'none'; connect-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";
  function card(block) {
    const wrap = cardShell(block);
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "");
    frame.title = block.title || "Card";
    frame.style.height = cardHeight(block);
    frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="${SNIPPET_CSP}">${block.html || ""}`;
    wrap.append(frame);
    return wrap;
  }

  // The dots: one set, shown while the model works (thinking) or a line
  // waits its typing time (pacing), and gone only when neither does, so a
  // turn that ends mid-line never leaves a gap before the bubble.
  let dots = null;
  const want = { thinking: false, pacing: false };
  let offT = 0;
  function wantDots(why, on) {
    want[why] = on;
    clearTimeout(offT);
    if (want.thinking || want.pacing) showDots(true);
    // (a moment's grace: a line already on its way takes over the dots)
    else offT = setTimeout(() => showDots(want.thinking || want.pacing), 250);
  }
  function showDots(on) {
    if (on && !dots) {
      dots = el("span", "dots", "<i></i><i></i><i></i>");
      agentStack(false).append(dots);
      toBottom();
    } else if (!on && dots) {
      dots.remove();
      dots = null;
    }
  }

  // One queue for the agent's lines, so they come one after another.
  let saying = Promise.resolve();

  E.agentSays = (text, { pace = true, content = [], cut } = {}) => {
    const cards = (content || []).filter(
      (b) => b && b.type === "html" && b.html,
    );
    const line = String(text || "").trim();
    if (!line && !cards.length) return Promise.resolve();
    // On the other side, the agent's lines are the blob's words: said live,
    // not again when the log is replayed (a reload), which would read every
    // line the session ever said, at its pace, before catching up.
    // After the welcome, the conversation is a trail in the room (talk/).
    if (E.talk?.on)
      return line
        ? E.talk.agent(line, { live: pace && !E.replaying() })
        : Promise.resolve();
    if (E.state.mode === "stage")
      return line && pace && !E.replaying()
        ? E.caption(line)
        : Promise.resolve();
    // A pause, ended early (true) if `cut` settles first.
    const wait = (ms) =>
      cut
        ? Promise.race([sleep(ms).then(() => false), cut.then(() => true)])
        : sleep(ms).then(() => false);
    saying = saying.then(async () => {
      // (hidden, nothing is paced: no one is watching it)
      const live = pace && !E.replaying() && E.status?.visible !== false;
      if (line) {
        if (live) {
          wantDots("pacing", true);
          const dropped = await wait(PACE.dots(line));
          want.pacing = false;
          if (dropped) {
            if (!want.thinking) showDots(false);
            return false;
          }
        }
        // The bubble takes the dots' place at once.
        if (!want.thinking) showDots(false);
        const b = el("div", "bubble agent", rich(line));
        agentStack(false).append(b);
        // Still working (more to come): the dots stay, under the bubble.
        if (dots) agentStack(false).append(dots);
        toBottom();
        if (live) await wait(PACE.read(line));
      }
      for (const c of cards) {
        if (live) {
          wantDots("pacing", true);
          await sleep(PACE.cardDots);
          want.pacing = false;
        }
        if (!want.thinking) showDots(false);
        agentStack(true).append(card(c));
        toBottom();
        if (live) await sleep(PACE.cardRead);
      }
      return !!line;
    });
    return saying;
  };

  E.listening = false;
  E.ops.listen = ({ on } = {}) => {
    E.listening = on === true;
  };
  E.personSays = (text, { typed = false } = {}) => {
    const t = String(text || "").trim();
    if (!t) return;
    // Typed during the welcome, at a beat not waiting for it: not drawn.
    // The talk starts fresh: only what's typed once it's open.
    if (typed && !(E.talk?.on ? E.echoed?.has("part.talk") : E.listening))
      return;
    if (E.talk?.on) return E.talk.person(t);
    if (E.state.mode === "stage") return E.youSaid(t);
    // Said: the suggestions and the glow go.
    window.Reply?.close();
    stack = null;
    const turn = el("div", "turn user");
    const b = el("div", "bubble user");
    b.textContent = t;
    turn.append(b);
    column.append(turn);
    toBottom();
  };

  E.thinking = (on) => {
    if (E.talk?.on) return E.talk.thinking(on);
    if (E.state.mode === "stage") return;
    wantDots("thinking", !!on);
  };

  E.chips = () => {};
  E.clearChips = () => {};
  E.react = () => {};

  E.room = {
    // The other side: the chat goes, the room darkens and the waves come up.
    async up() {
      if (E.state.mode === "stage") return;
      E.state.mode = "stage";
      showDots(false);
      room.classList.add("dim");
      chat.classList.add("gone");
      if (!E.replaying()) await sleep(300);
    },
    down() {
      E.state.mode = "chat";
      room.classList.remove("dim");
      chat.classList.remove("gone");
    },
  };

  // The presence lives in the shot, and rests out of frame until it's needed.
  if (window.Pr) {
    Pr.mount($("shot"));
    Pr.dock($("home"));
    Pr.snap();
  }

  // ── The ripple: from Agency's look to Welcome's. It starts in the first
  // frame the scene is seen, with no word from the agent, so the small
  // changes as Agency swaps its chat for the scene are part of it. ──
  const RIPPLE = { s: 1.3, rings: 3, apart: 0.14 };
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let rippled = null; // the ripple, a promise: done once it's nearly over

  // Welcome's look: its colours and corners, with every message where
  // Agency had it.
  function settle() {
    chat.classList.add("scened");
  }

  // Just shown, the frame can be drawn once before it has its size.
  const sized = () => innerWidth > 0 && innerHeight > 0;

  function ripple() {
    if (rippled) return rippled;
    chat.classList.remove("at-once");
    if (still.matches) {
      settle();
      rippled = sleep(900).then(toBottom);
      return rippled;
    }
    const box = chat.getBoundingClientRect();
    const mid = (r) => [
      r.left - box.left + r.width / 2,
      r.top - box.top + r.height / 2,
    ];
    const card = column.querySelector(".snippet");
    const [x, y] = mid((card || chat).getBoundingClientRect());
    // It starts at the card's nearer edges, so it shows at once.
    const from = card ? Math.min(card.offsetWidth, card.offsetHeight) / 2 : 60;
    const far =
      Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y)) + 160;
    const { s } = RIPPLE;
    chat.style.setProperty("--rip-x", `${x}px`);
    chat.style.setProperty("--rip-y", `${y}px`);
    chat.style.setProperty("--rip-s", `${s}s`);
    chat.style.setProperty("--rip-from", `${from}px`);
    chat.style.setProperty("--rip-to", `${far}px`);

    // Each message takes its new look as the light reaches it, in place.
    const pieces = [...column.querySelectorAll(".bubble, .snippet, .avatar")];
    for (const p of pieces) {
      const [px, py] = mid(p.getBoundingClientRect());
      const d = Math.max(0, Math.hypot(px - x, py - y) - from);
      const at = (s * d) / (far - from);
      p.style.setProperty("--reached", `${at.toFixed(3)}s`);
    }
    const rings = el("div", "ripples");
    for (let i = 0; i < RIPPLE.rings; i++) {
      const ring = el("i");
      rings.append(ring);
      ring.animate(
        [
          { scale: from / 500, opacity: 1 - i * 0.28 },
          { scale: far / 500, opacity: 0 },
        ],
        {
          duration: s * 1000,
          delay: i * RIPPLE.apart * 1000,
          fill: "both",
        },
      );
    }
    chat.insertBefore(rings, scroll);
    chat.classList.add("rippling");
    settle();
    // The chat grows as it dresses: the newest stays in view.
    setTimeout(toBottom, 500);
    window.Chat.calm = new Promise((calm) =>
      setTimeout(
        () => {
          calm();
          chat.classList.remove("rippling");
          rings.remove();
          toBottom();
        },
        (s + RIPPLE.rings * RIPPLE.apart + 0.6) * 1000,
      ),
    );
    rippled = sleep(s * 850);
    return rippled;
  }

  // Seen for the first time, with Agency's messages in it and not dressed
  // yet (a reload finds it dressed): a hidden scene gets no frames, so the
  // first one is the one it's shown in.
  let carried = false,
    live = false;
  function watch() {
    if (!carried || !live) return;
    requestAnimationFrame(function seen() {
      if (rippled || chat.classList.contains("scened")) return;
      if (E.replaying() || E.status.visible === false || !sized())
        return requestAnimationFrame(seen);
      ripple();
    });
  }
  E.whenLive.push(() => {
    live = true;
    watch();
  });

  E.ops["chat.carry"] = ({ messages, at } = {}) => {
    column.innerHTML = "";
    showDots(false);
    // (the two clocks can differ: never so early that its opening shows)
    const age = Math.max(1500, Date.now() - (Number(at) || 0));
    const since = performance.now() - age;
    for (const m of Array.isArray(messages) ? messages : []) {
      // Agency gives each message a row and an avatar of its own.
      stack = null;
      for (const b of Array.isArray(m?.content) ? m.content : []) {
        if (b?.type === "text" && b.text)
          agentStack(false).append(
            el("div", "bubble agent there", rich(String(b.text))),
          );
        if (b?.type === "html" && b.html) {
          const c = carriedCard(b, since);
          c.classList.add("there");
          agentStack(true).append(c);
        }
      }
    }
    // At its end from the first frame, as Agency's is: no scrolling to it.
    requestAnimationFrame(() =>
      scroll.scrollTo({ top: scroll.scrollHeight, behavior: "instant" }),
    );
    carried = true;
    watch();
  };

  E.ops["chat.dress"] = async () => {
    if (!E.replaying()) {
      while (!sized()) await new Promise(requestAnimationFrame);
      return ripple();
    }
    // Replayed, it's simply dressed.
    chat.classList.add("at-once", "scened");
  };

  // `calm`: set while the ripple plays, done when it is (work that can wait,
  // waits: reel/kit.js `idle`).
  window.Chat = { column, chat, scroll, agentStack, toBottom, calm: null };
})();
