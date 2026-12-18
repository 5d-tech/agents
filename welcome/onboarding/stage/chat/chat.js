// The scene's own chat, in Agency's look (chat.css). Agency hides its
// timeline while the scene is up, so the scene draws the conversation: every
// message, including those from before the scene opened (replayed at once),
// so at first nothing seems to change. The person types in Agency's
// composer, under the scene.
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
//   chat.fresh {instant}   the scene's own chat begins: the column clears and
//                          takes Welcome's layout. The dressed ground is there
//                          from the first paint. Before it, what was replayed
//                          from before the scene isn't shown. instant: no
//                          fade (it's sent while the scene is still hidden)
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
    dots: (text) => Math.min(2200, 650 + text.length * 18),
    cardDots: 1700,
    read: (text) => 500 + text.length * 32,
    cardRead: 4500,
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
    stack = el("div", "stack");
    row.append(avatar, stack);
    turn.append(row);
    column.append(turn);
    return stack;
  }

  // A line's text, with **strong** kept (the only markup the agent uses).
  const rich = (text) =>
    esc(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

  // An html content block as Agency's card: its chrome, then the markup in a
  // sandboxed frame with the snippet policy (Portal.md, "HTML snippets").
  const SNIPPET_CSP =
    "default-src 'none'; connect-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";
  function card(block) {
    const wrap = el("div", "snippet");
    const chrome = el("div", "chrome");
    chrome.append(el("span", "t", esc(block.title || "")));
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "");
    frame.title = block.title || "Card";
    frame.style.height = `${Math.min(500, Number(block.height) || 300)}px`;
    frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="${SNIPPET_CSP}">${block.html || ""}`;
    wrap.append(chrome, frame);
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

  E.ops["chat.fresh"] = async ({ instant = false } = {}) => {
    stack = null;
    showDots(false);
    column.innerHTML = '<div class="spacer"></div>';
    column.classList.remove("inscene");
    void column.offsetWidth;
    if (!instant) column.classList.add("inscene");
    else column.classList.add("inscene", "now");
    chat.classList.add("scened");
    if (!E.replaying() && !instant) await sleep(1100);
  };

  window.Chat = { column, chat, scroll, agentStack, toBottom };
})();
