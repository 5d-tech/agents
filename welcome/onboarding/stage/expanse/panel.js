// The globe's panel: everything about their place, beside the globe.
// Opaque, very dark purple, elegant; its headings in the globe's dot face
// (Doto), its reading text in a plain sans. Its text and images come from
// Wikipedia and Wikimedia Commons, fetched by the agent; the images are
// session files under place/ (the scene's `fileAccess`).
//
// No empty boxes: an image appears only once it has loaded. The first to
// load (in the agent's order) is the large one at the top; the next three
// make a row lower down. A place with no images is a panel of text.
//
// Ops (E.ops):
//   panel {name, description, lat, lon, paragraphs, glance, images: [{src, alt, caption}], credit}
//           it slides in from the right; sent again, its contents change over.
//           For a spot they picked, also `sections: [{title, text}]`
//           (the land, its history) and `nearby: [{name, description, km, dir}]`
//           Also `finds: [{title, text, source, url}]` ("Worth
//           knowing", from the web) and `didYouKnow: [text]` (the globe's own
//           facts, when the web had nothing in time); a History is a section
//   panel.finds {items}   "Worth knowing", added when it comes after the panel
//   panel.live {events: [{title, when, source, url}], news: [...], recent: [...]}
//           "Happening now": what's on there, and good news, from the web
//           (onboarding/place/live.ts), added to the panel when it's found.
//           Each opens its page through the host, which asks the person
//   panel.close   it slides away
// On a phone it's a card that comes down from the top, over the globe, and
// goes back up.
// While it's open the room has data-panel="open", so the captions and the
// globe's message box keep to the left of it.
(() => {
  const E = window.E;
  const room = () => document.getElementById("room");
  let el = null;

  // Where it stands, for a room w px wide, with no wide gap between the
  // globe and the panel on a big screen: wider on big screens, and the globe lands just left of it (globe.js reads this),
  // never under it.
  function box(w) {
    const margin = Math.max(16, 0.025 * w);
    const width = Math.min(880, Math.max(Math.min(0.4 * w, 560), 0.34 * w));
    return {
      margin,
      width,
      left: w - margin - width,
      gap: Math.max(28, 0.018 * w),
    };
  }
  window.GlobePanel = { box };
  const fit = () => {
    if (!el) return;
    // On a phone it's a card across the top (globe-phone.js, panel.css).
    if (E.layout.phone) {
      GlobePhone.lay();
      return;
    }
    const b = box(room().clientWidth || innerWidth);
    el.style.right = `${b.margin}px`;
    el.style.width = `${b.width}px`;
  };
  addEventListener("resize", fit);
  let shown = null; // what it shows: the op
  let sizes = null; // watches the card's size and its contents'
  // Its lower edge fades while there's more to read (on a phone: panel.css).
  const more = () => {
    const s = el?.querySelector(".scroll");
    if (s)
      el.classList.toggle(
        "end",
        s.scrollHeight - s.clientHeight - s.scrollTop < 8,
      );
  };

  const fmt = (v, pos, neg) =>
    `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;
  let visits = 0;

  // The name decodes into place: each letter flickers through dot-matrix
  // glyphs and settles, left to right.
  const GLYPHS = "·•:+*#%@&$0123456789ABCDEFGHJKMNPQRSTUVWXYZ";
  function decode(node, text, ms = 900) {
    if (
      E.replaying() ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      node.textContent = text;
      return;
    }
    const t0 = performance.now();
    const step = () => {
      if (!node.isConnected) return;
      const k = (performance.now() - t0) / ms;
      let out = "";
      for (let i = 0; i < text.length; i++) {
        const settle = (i / Math.max(1, text.length)) * 0.7 + 0.3;
        out +=
          k >= settle || text[i] === " "
            ? text[i]
            : GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
      }
      node.textContent = out;
      if (k < 1) requestAnimationFrame(step);
      else node.textContent = text;
    };
    step();
  }
  // The coordinates count up to where it is.
  function countTo(node, lat, lon, ms = 1300) {
    if (E.replaying()) {
      node.textContent = `${fmt(lat, "N", "S")} · ${fmt(lon, "E", "W")}`;
      return;
    }
    const t0 = performance.now();
    const step = () => {
      if (!node.isConnected) return;
      const k = Math.min(1, (performance.now() - t0) / ms);
      const e = 1 - (1 - k) ** 3;
      node.textContent = `${fmt(lat * e, "N", "S")} · ${fmt(lon * e, "E", "W")}`;
      if (k < 1) requestAnimationFrame(step);
    };
    step();
  }

  // "Worth knowing": surprising things from the web, each a card
  // that opens its page through the host (which asks the person).
  function findsHtml(list) {
    const items = (Array.isArray(list) ? list : [])
      .filter((f) => f?.title && f.text)
      .slice(0, 4);
    if (!items.length) return "";
    return `<section class="finds"><h3 class="label">WORTH KNOWING</h3><ol>${items
      .map(
        (f, i) =>
          `<li><button type="button" class="find" data-url="${E.esc(String(f.url || ""))}"><span class="n">${String(i + 1).padStart(2, "0")}</span><span class="what"><span class="title">${E.esc(String(f.title))}</span><span class="blurb">${E.esc(String(f.text))}</span>${f.source ? `<span class="src">${E.esc(String(f.source))} ↗</span>` : ""}</span></button></li>`,
      )
      .join("")}</ol></section>`;
  }
  // A click on a link in the panel (a find, or what's on) opens its page.
  function links(node) {
    node.addEventListener("click", (e) => {
      const b = e.target.closest?.("[data-url]");
      if (b?.dataset.url) E.openLink?.(b.dataset.url);
    });
  }

  function content(o) {
    const lat = Number(o.lat),
      lon = Number(o.lon);
    const where =
      Number.isFinite(lat) && Number.isFinite(lon)
        ? `${fmt(lat, "N", "S")} · ${fmt(lon, "E", "W")}`
        : "";
    const paragraphs = (Array.isArray(o.paragraphs) ? o.paragraphs : [])
      .map(String)
      .filter(Boolean);
    const glance = (Array.isArray(o.glance) ? o.glance : [])
      .map(String)
      .filter(Boolean);
    const credit = o.credit ? String(o.credit) : "";
    const sections = (Array.isArray(o.sections) ? o.sections : []).filter(
      (x) => x?.title && x.text,
    );
    const nearby = (Array.isArray(o.nearby) ? o.nearby : [])
      .filter((x) => x?.name)
      .slice(0, 6);
    const didYouKnow = (Array.isArray(o.didYouKnow) ? o.didYouKnow : [])
      .map(String)
      .filter(Boolean)
      .slice(0, 4);
    const body = E.el(`<div class="body">
      <div class="hero"></div>
      <header>
        <p class="kicker"><i class="ping" aria-hidden="true"></i><span class="label">DESTINATION ${String(visits).padStart(2, "0")}</span></p>
        <h2 class="name" aria-label="${E.esc(o.name || "")}">${E.esc(o.name || "")}</h2>
        ${o.description ? `<p class="description">${E.esc(o.description)}</p>` : ""}
        ${where ? `<p class="where"><span class="label">COORDINATES</span><span class="coords">${E.esc(where)}</span></p>` : ""}
      </header>
      ${paragraphs.length ? `<div class="text">${paragraphs.map((p) => `<p>${E.esc(p)}</p>`).join("")}</div>` : ""}
      ${sections.map((x) => `<section class="written"><h3 class="label">${E.esc(String(x.title).toUpperCase())}</h3><p>${E.esc(String(x.text))}</p></section>`).join("")}
      ${findsHtml(o.finds)}
      ${
        didYouKnow.length
          ? `<section class="dyk"><h3 class="label">DID YOU KNOW</h3><ul>${didYouKnow.map((d) => `<li><i aria-hidden="true">✦</i><span>${E.esc(d)}</span></li>`).join("")}</ul></section>`
          : ""
      }
      ${
        nearby.length
          ? `<section class="nearby"><h3 class="label">NEARBY</h3><ol>${nearby
              .map(
                (n) =>
                  `<li><span class="nb-name">${E.esc(String(n.name))}${n.description ? `<small>${E.esc(String(n.description))}</small>` : ""}</span><span class="nb-far">${E.esc(String(Math.round(Number(n.km) || 0)))} km ${E.esc(String(n.dir || ""))}</span></li>`,
              )
              .join("")}</ol></section>`
          : ""
      }
      ${glance.length ? `<section class="glance"><h3 class="label">AT A GLANCE</h3><ol>${glance.map((g, i) => `<li><span class="n">${String(i + 1).padStart(2, "0")}</span><span>${E.esc(g)}</span></li>`).join("")}</ol></section>` : ""}
      <div class="gallery"></div>
      ${credit ? `<footer class="credit">${E.esc(credit)}</footer>` : ""}
    </div>`);
    links(body);
    // The name decodes, the coordinates count up.
    decode(body.querySelector(".name"), String(o.name || ""));
    const coords = body.querySelector(".coords");
    if (coords) countTo(coords, lat, lon);
    // The images: each only once it has loaded.
    const images = (Array.isArray(o.images) ? o.images : [])
      .filter((i) => i && E.is.string(i.src))
      .slice(0, 4);
    const loaded = new Map(); // index → img
    const place = () => {
      const order = [...loaded.keys()].sort((a, b) => a - b);
      const hero = body.querySelector(".hero"),
        gallery = body.querySelector(".gallery");
      order.forEach((i, n) => {
        const img = loaded.get(i);
        const into = n === 0 ? hero : gallery;
        if (img.parentNode?.parentNode !== into) {
          const fig = img.closest("figure") ?? E.el(`<figure></figure>`);
          fig.prepend(img);
          // where it is, when it isn't the place itself
          const says = images[i].caption;
          if (E.is.string(says) && !fig.querySelector("figcaption"))
            fig.append(E.el(`<figcaption>${E.esc(says)}</figcaption>`));
          into.append(fig);
        }
      });
      // In order, whatever loaded first.
      for (const box of [hero, gallery]) {
        const figs = [...box.children].sort(
          (a, b) =>
            Number(a.firstChild?.dataset.i) - Number(b.firstChild?.dataset.i),
        );
        for (const f of figs) box.append(f);
      }
      hero.classList.toggle("on", hero.children.length > 0);
      gallery.classList.toggle("on", gallery.children.length > 0);
    };
    images.forEach((im, i) => {
      const img = new Image();
      img.alt = String(im.alt || o.name || "");
      img.decoding = "async";
      img.dataset.i = String(i);
      img.onload = () => {
        if (!img.naturalWidth) return;
        loaded.set(i, img);
        place();
      };
      // (an image the agent sent through ops: images.js)
      E.imageSrc(im.src).then((u) => {
        img.src = u;
      });
    });
    return body;
  }

  function open(o) {
    shown = o;
    visits++;
    room().dataset.panel = "open";
    if (!el) {
      el = E.el(
        `<aside class="globe-panel" aria-label="${E.esc(o.name || "The place")}"><i class="corner tl"></i><i class="corner tr"></i><i class="corner bl"></i><i class="corner br"></i><i class="sweep"></i><div class="scroll"></div></aside>`,
      );
      room().append(el);
      fit();
      const scroll = el.querySelector(".scroll");
      const first = content(o);
      scroll.append(first);
      scroll.addEventListener("scroll", more, { passive: true });
      // (and as it, or what's in it, changes size: its photos coming in)
      sizes = new ResizeObserver(more);
      sizes.observe(scroll);
      sizes.observe(first);
      if (E.replaying()) el.classList.add("on");
      else requestAnimationFrame(() => el?.classList.add("on"));
      return;
    }
    // Sent again: the contents change over.
    el.setAttribute("aria-label", o.name || "The place");
    const scroll = el.querySelector(".scroll");
    const old = scroll.firstElementChild;
    const next = content(o);
    const change = () => {
      if (old) sizes?.unobserve(old);
      scroll.replaceChildren(next);
      sizes?.observe(next);
    };
    if (!old || E.replaying()) {
      change();
      return;
    }
    old.classList.add("leaving");
    setTimeout(() => {
      if (!el) return;
      change();
      scroll.scrollTop = 0;
    }, 320);
  }

  function close() {
    shown = null;
    delete room().dataset.panel;
    if (!el) return;
    const p = el;
    el = null;
    sizes?.disconnect();
    sizes = null;
    if (E.replaying()) return p.remove();
    p.classList.remove("on");
    p.classList.add("out");
    setTimeout(() => p.remove(), 700);
  }

  E.ops.panel = (o) => {
    // what the globe said while it looked ("Give me a sec…") has had its
    // time: it goes as the panel comes, not left showing under it
    const cap = document.querySelector("#caption");
    if (cap?.textContent) E.uncaption?.(cap.textContent);
    return open(o || {});
  };
  // A news date as how long ago it was ("3 days ago"), so it reads as fresh;
  // anything else as it is.
  function ago(when) {
    const d = Date.parse(`${when}T12:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(when) || !Number.isFinite(d)) return when;
    const days = Math.round((Date.now() - d) / 86_400_000);
    if (days < 0 || days > 60) return when;
    return days <= 0
      ? "today"
      : days === 1
        ? "yesterday"
        : days < 14
          ? `${days} days ago`
          : `${Math.round(days / 7)} weeks ago`;
  }
  E.ops["panel.live"] = (o = {}) => {
    const body = el?.querySelector(".scroll > .body");
    if (!body) return;
    body.querySelector(".live")?.remove();
    const item = (it, kind) => {
      const when = it.when ? `<span class="when">${E.esc(it.when)}</span>` : "";
      return `<li><button type="button" class="item ${kind}" data-url="${E.esc(it.url || "")}">${kind === "event" ? when : ""}<span class="what"><span class="title">${E.esc(it.title || "")}</span><span class="src">${E.esc(it.source || "")}${kind === "news" && it.when ? ` · ${E.esc(ago(it.when))}` : ""}</span></span><i class="go" aria-hidden="true">↗</i></button></li>`;
    };
    const events = (Array.isArray(o.events) ? o.events : []).slice(0, 3);
    const news = (Array.isArray(o.news) ? o.news : []).slice(0, 2);
    // Recent news fills in where there's no good news.
    const recent = (Array.isArray(o.recent) ? o.recent : []).slice(
      0,
      Math.max(0, 2 - news.length),
    );
    if (!events.length && !news.length && !recent.length) return;
    const live = E.el(`<section class="live">
      <h3 class="label"><i class="dot" aria-hidden="true"></i>HAPPENING NOW</h3>
      ${events.length ? `<p class="sub">On soon</p><ul>${events.map((e) => item(e, "event")).join("")}</ul>` : ""}
      ${news.length ? `<p class="sub">Good news</p><ul>${news.map((n) => item(n, "news")).join("")}</ul>` : ""}
      ${recent.length ? `<p class="sub">Lately</p><ul>${recent.map((n) => item(n, "news")).join("")}</ul>` : ""}
    </section>`);
    // High up, under the name: it's what makes the panel more than an
    // encyclopedia's page.
    const header = body.querySelector("header");
    header.after(live);
  };
  // Worth knowing, come after the panel opened: after the written parts,
  // before what's near and "At a glance".
  E.ops["panel.finds"] = (o = {}) => {
    const body = el?.querySelector(".scroll > .body");
    if (!body) return;
    const html = findsHtml(o.items);
    if (!html) return;
    body.querySelector(".finds")?.remove();
    const node = E.el(html);
    const before = body.querySelector(
      ".dyk, .nearby, .glance, .gallery, .credit",
    );
    if (before) body.insertBefore(node, before);
    else body.append(node);
    if (shown) shown = { ...shown, finds: o.items };
  };
  E.ops["panel.close"] = () => close();

  window.Panel = {
    get state() {
      if (!el) return null;
      return {
        name: shown?.name ?? null,
        hero: el.querySelectorAll(".hero img").length,
        gallery: el.querySelectorAll(".gallery img").length,
        emptyBoxes: el.querySelectorAll(
          "figure:empty, .hero.on:empty, .gallery.on:empty",
        ).length,
        live: el.querySelectorAll(".live li").length,
        finds: el.querySelectorAll(".finds li").length,
        didYouKnow: el.querySelectorAll(".dyk li").length,
        sections: [...el.querySelectorAll(".written h3")].map(
          (h) => h.textContent,
        ),
      };
    },
  };
})();
