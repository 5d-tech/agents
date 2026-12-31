// After the welcome: talking with the agent in the room (talk.css).
//
// The conversation is a trail over the waves: the newest message at the
// front, full size; each older one a step further back, so it winds off
// into the haze towards the horizon. Scrolling back flies the camera along
// the trail; the newest end is where the blob waits, roaming about.
//
// The trail is real text placed in 3D with CSS (one perspective, a
// translate3d each), so it's sharp at any pixel ratio and costs the
// compositor, not the page. Bubbles far down the trail aren't drawn.
//
// A panel rises out of the waves first, with a button each for Agency's
// Agents and Random pages (a row's `url` is a path the host opens in the
// same tab, Portal.md "Host pages"); once they talk, it tucks into the
// corner, where its buttons still work. On a phone the panel is fitted over
// the first message, however short the screen, and then becomes a slim bar
// with the two buttons along the top, so it never covers a message.
//
//   talk {ask, panel: {title, body, rows: [{icon, label, hint, url}]}}
//          the mode starts: the panel rises, then the blob says `ask`.
//          Replayed, it's simply there, and the messages after it rebuild
//          the trail.
//          Once its first message is said, the scene tells the agent
//          the welcome is over (part.talk), once per installation; what they
//          typed during the welcome shows nowhere, and the talk starts fresh.
//   talk.held {input, typed}   sends `input` with `typed` (what they typed
//          during the welcome), once, so the model answers it here
//   E.talk.on                      whether it's on (chat.js sends messages here)
//   E.talk.away(on)                the talk steps aside while a moment is up
//          (play.js), and comes back. Away, a message still joins the
//          trail, and the agent's are said over the moment too
//   E.talk.agent(text, { live })   the agent's message, word by word if live.
//          A code block in it isn't shown: a placeholder stands for it
//   E.talk.person(text)            theirs
//   E.talk.thinking(on)            dots at the front while the model works
//   window.Talk                    { items, camera, target, tucked }: for tests
(() => {
  const room = document.getElementById("room");
  const { esc, sleep } = E;
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

  // The trail: how far back one message steps (px of depth), the
  // perspective, how many are drawn, and where the front ones stand.
  const STEP = 230,
    PERSPECTIVE = 900,
    DRAWN = 22,
    FRONT_Y = 0.9,
    AGENT_X = 0.4,
    PERSON_X = 0.63;
  // On a phone (px): how far things keep from the screen's edges; the panel's
  // tiles, and the least of them worth showing.
  const EDGE = 12,
    UNDER_MUTE = 48,
    TILES = 132,
    TILES_MIN = 96;
  // Where the blob roams: to the left of the newest messages, at the tip.
  const HOME = [0.19, 0.66];
  // How many messages one notch of the wheel flies (per 100 px).
  const WHEEL = 0.55;

  let host = null, // the layer: the trail, the pill, the panel
    trail = null,
    pill = null,
    panel = null;
  const items = []; // { el, who, pos } (pos: places from the front, eased)
  let cam = 0, // the camera, in places back from the front (eased)
    target = 0,
    dots = null,
    raf = 0,
    last = 0,
    away = false, // the blob left behind at the front
    tucked = false,
    on = false,
    aside = false; // stepped aside while a moment is up (away)

  function mount() {
    if (host) return;
    host = document.createElement("div");
    host.className = "talk-room";
    host.innerHTML =
      `<div class="talk-trail" aria-live="polite"></div>` +
      `<button class="talk-latest" type="button" aria-label="Back to the latest message">Latest <span aria-hidden="true">↓</span></button>`;
    room.append(host);
    trail = host.querySelector(".talk-trail");
    pill = host.querySelector(".talk-latest");
    pill.addEventListener("click", () => fly(0));
    trail.style.perspective = `${PERSPECTIVE}px`;
    // Links in a message, and the panel's buttons, open through the host
    // (it asks the person about a link to the web; a host page opens).
    host.addEventListener("click", async (e) => {
      const a = e.target.closest?.("[data-url]");
      if (!a) return;
      e.preventDefault();
      const url = a.dataset.url;
      const got = await E.openLink?.(hostPath(url));
      // Refused (Agency opens none of its own pages from a scene but a few):
      // the address, selected, to copy. Not when the person said no.
      if (got && got !== "opened" && !/declined/.test(got)) copyNote(a, url);
    });
    addEventListener("wheel", onWheel, { passive: false });
    addEventListener("keydown", onKey);
    addEventListener("pointerdown", onDown);
    addEventListener("resize", () => {
      for (const it of items) it.w = 0;
      fit();
      kick();
    });
  }

  // A link to one of Agency's own pages (its docs, the Agents page) goes to
  // the host as a path ("/docs/agency/models"), a host page, which it opens
  // if it lists it; it refuses a full URL to its own site.
  const AGENCY = /^https:\/\/app\.agency(\/[\w./@-]*)$/;
  const hostPath = (url) => url.match(AGENCY)?.[1] ?? url;
  // Under the message: the link's address, selected, for the person to copy.
  function copyNote(a, url) {
    const msg = a.closest(".talk-msg");
    if (!msg) return;
    let note = msg.querySelector(".talk-copy");
    if (!note) {
      note = document.createElement("div");
      note.className = "talk-copy";
      msg.append(note);
    }
    const shown = url.replace(/^https:\/\//, "");
    note.innerHTML = `Agency can't open this one from here. Copy it into a new tab:<span class="talk-addr">${esc(shown)}</span>`;
    const range = document.createRange();
    range.selectNodeContents(note.querySelector(".talk-addr"));
    const sel = getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }

  // ── A message's text: **strong**, [links](https://…) and bare links;
  // `code` as plain words, and a fenced block of code left out ──
  const FENCE = /```[\s\S]*?(?:```|$)/g;
  const CODE_LEFT_OUT = "(code left out)";
  const plain = (text) =>
    text.replace(FENCE, `\n${CODE_LEFT_OUT}\n`).replace(/`([^`\n]+)`/g, "$1");
  const LINK =
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g;
  function rich(raw) {
    const text = plain(raw).trim();
    let out = "",
      at = 0;
    for (const m of text.matchAll(LINK)) {
      out += words(text.slice(at, m.index));
      const url = m[2] || m[3];
      const label = m[1] || url.replace(/^https?:\/\/(www\.)?/, "");
      out += `<a class="talk-link" href="${esc(url)}" data-url="${esc(url)}">${esc(label)}<span aria-hidden="true"> ↗</span></a>`;
      at = m.index + m[0].length;
    }
    return out + words(text.slice(at));
  }
  // Plain text as words (each its own span, to come in one after another),
  // with **strong** kept.
  function words(text) {
    let strong = false;
    return text
      .split(/(\*\*)/)
      .map((part) => {
        if (part === "**") {
          strong = !strong;
          return "";
        }
        return part
          .split(/(\s+)/)
          .map((w) =>
            !w || /^\s+$/.test(w)
              ? w.replace(/\n+/g, "<br>")
              : `<span class="w${strong ? " strong" : ""}">${esc(w)}</span>`,
          )
          .join("");
      })
      .join("");
  }

  // ── Messages ──
  function add(who, html) {
    for (const it of items) it.to += 1;
    const el = document.createElement("div");
    el.className = `talk-msg ${who}`;
    el.innerHTML = html;
    trail.append(el);
    const it = { el, who, pos: -0.35, to: 0 };
    items.unshift(it);
    fit();
    fly(0);
    return it;
  }
  async function agent(text, { live = true } = {}) {
    mount();
    thinking(false);
    const it = add("agent", rich(String(text)));
    // Away: said over the moment, as the blob's words.
    if (aside && live) E.caption?.(plain(String(text)).trim());
    if (!live) {
      it.el.classList.add("said");
      it.pos = 0;
      kick();
      return;
    }
    // Word by word, at the blob's pace (words.js).
    const ws = [...it.el.querySelectorAll(".w, .talk-link")];
    ws.forEach((w, i) => {
      w.style.animationDelay = `${(i * 0.055).toFixed(3)}s`;
    });
    Pr.pulse = 1;
    await sleep(ws.length * 55 + 600);
  }
  function person(text) {
    mount();
    tuck();
    if (!aside) E.clearCaption?.();
    const it = add("person", words(String(text)));
    it.el.classList.add("said");
    // Replayed: in place at once, and the blob at the tip.
    if (E.replaying()) {
      it.pos = 0;
      Pr.at(HOME[0], HOME[1], 110, 1);
      Pr.snap();
      roam();
    }
  }
  function thinking(on) {
    if (!host) return;
    if (on && !dots) {
      dots = add("agent dots", "<i></i><i></i><i></i>");
      Pr.speed = 1.8;
    } else if (!on && dots) {
      const d = dots;
      dots = null;
      Pr.speed = 1;
      items.splice(items.indexOf(d), 1);
      for (const it of items) if (it.to > d.to) it.to -= 1;
      d.el.remove();
      kick();
    }
  }

  // ── The camera along the trail ──
  function fly(to) {
    target = clamp(to, 0, Math.max(0, items.length - 1) + 0.3);
    kick();
  }
  function onWheel(e) {
    if (!host || !items.length || aside) return;
    // A long message that can scroll scrolls first.
    const m = e.target.closest?.(".talk-msg");
    if (m && m.scrollHeight > m.clientHeight + 1) {
      const down = e.deltaY > 0;
      const can = down
        ? m.scrollTop + m.clientHeight < m.scrollHeight - 1
        : m.scrollTop > 0;
      if (can) return;
    }
    e.preventDefault();
    const px = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
    fly(target - (px / 100) * WHEEL);
  }
  function onKey(e) {
    if (!host || !items.length || aside) return;
    const k = {
      PageUp: 2,
      PageDown: -2,
      ArrowUp: 1,
      ArrowDown: -1,
      Home: 99,
      End: -99,
    }[e.key];
    if (k == null || e.target?.closest?.("input, textarea")) return;
    e.preventDefault();
    fly(target + k);
  }
  // On a phone: a drag up and down the screen.
  function onDown(e) {
    if (
      !host ||
      aside ||
      e.pointerType !== "touch" ||
      e.target.closest?.("a, button")
    )
      return;
    let y = e.clientY;
    const move = (ev) => {
      fly(target + (ev.clientY - y) / 140);
      y = ev.clientY;
    };
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
  }

  /** What the host's message box covers of the scene's foot, in px. */
  const boxOver = () =>
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--scene-safe-area-inset-bottom",
      ),
    ) || 0;
  /** Where the newest message stands: its foot. */
  const footOf = (H) => (E.layout.phone ? H - boxOver() - EDGE : FRONT_Y * H);

  // Where the trail winds: a gentle side to side, fixed in space, so the
  // camera flying along it banks with it.
  const wind = (p) => Math.sin(p * 0.85) * 0.07 * Math.min(1, p);

  function kick() {
    if (!raf && host) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  }
  function frame(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const W = room.clientWidth || innerWidth,
      H = room.clientHeight || innerHeight;
    const phone = E.layout.phone,
      foot = footOf(H);
    let moving = false;
    const ease = 1 - Math.exp(-dt * 7);
    cam += (target - cam) * ease;
    if (Math.abs(target - cam) < 0.002) cam = target;
    else moving = true;
    // The camera banks with the trail, and looks towards the horizon.
    trail.style.perspectiveOrigin = `${((0.5 + wind(cam)) * 100).toFixed(2)}% 30%`;
    for (const it of items) {
      it.pos += (it.to - it.pos) * (1 - Math.exp(-dt * 6));
      if (Math.abs(it.to - it.pos) < 0.002) it.pos = it.to;
      else moving = true;
      const s = it.pos - cam; // places in front of the camera
      if (s > DRAWN || s < -0.8) {
        it.el.style.display = "none";
        continue;
      }
      it.el.style.display = "";
      const x = (it.who === "person" ? PERSON_X : AGENT_X) + wind(it.pos);
      // (on a phone, a message is nearly as wide as the screen: kept inside)
      if (phone) it.w ||= it.el.offsetWidth;
      const half = it.w / 2 + EDGE;
      const px = phone ? clamp(x * W, half, W - half) : x * W;
      const z = -s * STEP;
      // Near: clear. Far: fading into the haze. Passing the camera: gone.
      const a = s < 0 ? 1 + s / 0.8 : Math.exp(-Math.max(0, s - 1.2) * 0.2);
      it.el.style.opacity = clamp(a).toFixed(3);
      it.el.style.transform = `translate3d(${px.toFixed(1)}px, ${foot.toFixed(1)}px, ${z.toFixed(1)}px) translate(-50%, -100%)`;
      it.el.style.zIndex = String(1000 - Math.round(s * 10));
      it.el.style.pointerEvents = s > 2.5 || s < 0 ? "none" : "";
    }
    pill.classList.toggle("on", target > 0.5);
    // Flying back leaves the blob at the front; it's there on the way back.
    if (!away && cam > 0.6) {
      away = true;
      Motion.hold();
      Pr.path([[0.5, 1.2, 1.6]], 0.7, 140);
      Pr.show(false, { s: 0.5 });
    } else if (away && cam < 0.35) {
      away = false;
      Pr.at(HOME[0], 1.1, 110, 1.4);
      Pr.snap();
      Pr.show(true, { s: 0.4 });
      Pr.path([[HOME[0], HOME[1], 1]], 0.9, 110);
      setTimeout(roam, 950);
    }
    // The room's camera leans in as it flies, so the waves move too.
    Cam.move({ zoom: 1 + 0.03 * Math.min(cam, 6), ease: 0.4 });
    if (moving) raf = requestAnimationFrame(frame);
  }

  // The blob at the front: never still, roaming casually beside the newest
  // messages (so seeing it means you're at the end of the conversation).
  function roam() {
    if (away || aside || !on) return;
    const [cx, cy] = HOME;
    Motion.roam({
      speed: 0.55,
      area: 0.32,
      cx,
      cy,
      near: 1.1,
      far: 0.8,
      moves: ["glide", "hover", "retreat", "orbit", "sail", "cruise"],
    });
  }

  // ── The panel: a button each for Agency's Agents and Random pages ──
  // Agency's sidebar glyphs for these rows, as its web app draws them:
  // MingCute (https://www.mingcute.com, Apache License 2.0), Line weight,
  // `robot` for Agents and `random` (a die) for Random.
  const ICONS = {
    agents:
      '<path stroke-width="2" d="M9 12v2m6-2v2m-3-9v2m0-2a1 1 0 1 0 0-2a1 1 0 0 0 0 2Zm-7 6h-.5a1.5 1.5 0 0 0 0 3H5zm14 0h.5a1.5 1.5 0 0 1 0 3H19zM8 19h8a3 3 0 0 0 3-3v-6a3 3 0 0 0-3-3H8a3 3 0 0 0-3 3v6a3 3 0 0 0 3 3Z"/>',
    random:
      '<path fill="currentColor" stroke="none" d="M12.5 12a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0M9 8.5a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0m0 7a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0m7-7a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0m0 7a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0"/>' +
      '<path stroke-width="2" stroke-linecap="butt" d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>' +
      '<path stroke-width="2" stroke-linecap="butt" d="M12.5 12a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0ZM9 8.5a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0Zm0 7a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0Zm7-7a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0Zm0 7a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0Z"/>',
  };

  function makePanel({ title, body = "", rows = [] }) {
    panel = document.createElement("div");
    panel.className = "talk-panel";
    // Each row is a button that opens its page.
    const row = ({ icon, label, hint, url }) =>
      `<button type="button" class="tp-row" data-url="${esc(url)}">` +
      `<svg class="tp-icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon] || ""}</svg>` +
      `<b>${esc(label)}</b><span>${esc(hint)}</span>` +
      `<i class="tp-arrow" aria-hidden="true">→</i></button>`;
    panel.innerHTML =
      `<div class="tp-strip" aria-hidden="true"><div class="tp-run"></div></div>` +
      `<div class="tp-text"><b>${esc(title)}</b><span>${esc(body)}</span></div>` +
      `<div class="tp-rows">${rows.map(row).join("")}</div>`;
    host.append(panel);
    // What's there, as placeholders: agent tiles (a cover, an icon, a name
    // and a line), drifting past. Each its own colour.
    const run = panel.querySelector(".tp-run");
    const tile = (h) =>
      `<div class="tp-tile" style="--h:${h}"><i class="tp-cover"></i><i class="tp-face"></i><i class="tp-name"></i><i class="tp-line"></i></div>`;
    const hues = [20, 205, 275, 150, 330, 45, 245, 95];
    run.innerHTML = [...hues, ...hues].map(tile).join("");
  }
  function rise(live) {
    if (!live) {
      panel.classList.add("up");
      return;
    }
    requestAnimationFrame(() => panel.classList.add("up", "rising"));
    window.Sfx?.play("swell");
    // It surfaces through the waves: ripples where it breaks through.
    const r = panel.getBoundingClientRect(),
      b = room.getBoundingClientRect();
    const x = r.left + r.width / 2 - b.left,
      y = r.bottom - b.top;
    for (const [i, ms] of [0, 380, 820].entries())
      setTimeout(() => {
        window.W?.ripple?.(x + (i - 1) * r.width * 0.3, y, r.width * 0.2);
      }, ms);
  }
  function tuck() {
    if (tucked || !panel) return;
    tucked = true;
    if (!E.layout.phone || E.replaying()) {
      panel.style.removeProperty("top");
      panel.classList.add("tucked");
      return;
    }
    // On a phone it's another look, a bar: it goes, and comes back as that.
    panel.classList.add("going");
    setTimeout(() => {
      panel.style.removeProperty("top");
      panel.classList.add("tucked");
      panel.classList.remove("rising");
      requestAnimationFrame(() => panel.classList.remove("going"));
    }, 260);
  }
  /** On a phone: the panel between the top and the first message, with as
   * much of it as there's room for: the tiles go first, then its title. */
  function fit() {
    if (!panel) return;
    const { style, classList } = panel;
    // (as a bar on a phone it needs none of this; turned wide, it's whole again)
    if (tucked && E.layout.phone) return;
    classList.remove("no-tiles", "no-title");
    style.removeProperty("top");
    style.removeProperty("--tiles");
    if (!E.layout.phone) return;
    const H = room.clientHeight || innerHeight;
    const front = items[0]?.el.offsetHeight ?? askH;
    const top = UNDER_MUTE,
      bottom = footOf(H) - front - EDGE;
    const over = () => panel.offsetHeight - (bottom - top);
    if (over() > 0) {
      const tiles = TILES - over();
      if (tiles >= TILES_MIN) style.setProperty("--tiles", `${tiles}px`);
      else classList.add("no-tiles");
    }
    if (over() > 0) classList.add("no-title");
    // in the middle of its room, but no lower than on a tall screen
    const h = panel.offsetHeight;
    const y = Math.min((top + bottom) / 2, Math.max(H * 0.44, top + h / 2));
    style.top = `${y.toFixed(1)}px`;
  }
  // How tall the invitation will be, before it's said.
  let askH = 0;
  function measure(ask) {
    const el = document.createElement("div");
    el.className = "talk-msg agent";
    el.style.visibility = "hidden";
    el.innerHTML = rich(ask);
    trail.append(el);
    askH = el.offsetHeight;
    el.remove();
  }

  E.ops.talk = async ({ ask = "", panel: p = null } = {}) => {
    const live = !E.replaying();
    mount();
    on = true;
    E.state.mode = "stage";
    if (p?.rows && !panel) {
      makePanel(p);
      measure(String(ask));
      fit();
      rise(live);
    }
    // The blob goes to the tip of the conversation, beside where its first
    // message will be, and roams there.
    if (live) {
      Motion.hold();
      if (!Pr.shown) Pr.show(true, { s: 0.6 });
      await Pr.path([[HOME[0], HOME[1], 1]], 1.3, 110);
      roam();
      await sleep(400);
    } else {
      Pr.at(HOME[0], HOME[1], 110, 1);
      Pr.snap();
      Pr.show(true, { s: 0 });
      roam();
    }
    // Its invitation is the conversation's first message.
    if (ask) await agent(ask, { live });
    if (live) opened();
  };

  // Tells the agent the welcome is over, unless the log says it was told.
  const OPENED = "part.talk";
  let told = false;
  function opened() {
    if (told || E.echoed?.has(OPENED)) return;
    told = true;
    E.send(OPENED, {}, { once: true });
  }
  // What they typed during the welcome, for the model: sent once, live.
  let held = null;
  function sendHeld() {
    const h = held;
    held = null;
    if (h && !E.echoed?.has(h.input))
      E.send(h.input, { typed: h.typed }, { once: true });
  }
  E.ops["talk.held"] = ({ input, typed } = {}) => {
    if (!E.is.string(input) || !Array.isArray(typed)) return;
    held = { input, typed: typed.filter(E.is.string) };
    if (!E.replaying()) sendHeld();
  };
  // Replayed: whatever the log didn't echo yet goes once the scene is live.
  E.whenLive.push(() => {
    if (on) opened();
    sendHeld();
  });

  /** Steps aside while a moment is up (true), or comes back (false): the
   * trail and the panel fade, the blob is the moment's; back, the blob
   * comes to the tip again and roams. */
  async function stepAside(go) {
    if (!host || aside === go) return;
    aside = go;
    host.classList.toggle("aside", go);
    if (go) {
      thinking(false);
      Motion.hold();
      return;
    }
    if (E.replaying()) {
      Pr.at(HOME[0], HOME[1], 110, 1);
      Pr.snap();
      Pr.show(true, { s: 0 });
      roam();
      return;
    }
    E.clearCaption?.();
    if (!Pr.shown) {
      Pr.at(HOME[0], 1.1, 110, 1.4);
      Pr.snap();
      Pr.show(true, { s: 0.4 });
    }
    Pr.become?.("blob");
    await Pr.path([[HOME[0], HOME[1], 1]], 1.1, 110);
    roam();
  }

  E.talk = {
    get on() {
      return on;
    },
    away: stepAside,
    agent,
    person,
    thinking,
  };
  window.Talk = {
    get items() {
      return items.map((it) => ({
        who: it.who,
        pos: it.pos,
        text: it.el.textContent,
      }));
    },
    get camera() {
      return cam;
    },
    get target() {
      return target;
    },
    get tucked() {
      return tucked;
    },
    get aside() {
      return aside;
    },
  };
})();
