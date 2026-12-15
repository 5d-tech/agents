// Paints the scene's chat into canvases, for the copy of it that breaks
// (rift.js). Not a general HTML renderer: just what the chat is made of
// (chat/chat.css): the ground's gradient, blobs and grain; boxes with a
// colour, a border, round corners and box shadows; text, placed word by word
// where the page put it; images; canvases (the crack). At the device's pixel
// ratio, so the copy is as sharp as the page. Done once, before the last
// tap, so the break has nothing to build.
//
//   Paint.el(el, scale)      a canvas of el as it is on screen (its own box)
//   Paint.loose(el, scale)   the same for an element moved by a transform
//                            (a fallen bubble): painted as if unmoved
(() => {
  const clear = (c) => !c || c === "transparent" || /rgba\(.*,\s*0\)$/.test(c);
  const px = (v, size) =>
    String(v).endsWith("%") ? (parseFloat(v) / 100) * size : parseFloat(v) || 0;
  function corners(cs, w, h) {
    const m = Math.min(w, h) / 2;
    return [
      cs.borderTopLeftRadius,
      cs.borderTopRightRadius,
      cs.borderBottomRightRadius,
      cs.borderBottomLeftRadius,
    ].map((r) => Math.min(m, px(r.split(" ")[0], w)));
  }
  function round(g, x, y, w, h, [tl, tr, br, bl]) {
    g.moveTo(x + tl, y);
    g.arcTo(x + w, y, x + w, y + h, tr);
    g.arcTo(x + w, y + h, x, y + h, br);
    g.arcTo(x, y + h, x, y, bl);
    g.arcTo(x, y, x + w, y, tl);
    g.closePath();
  }
  const firstColor = (img) =>
    img.match(/(#[0-9a-f]{3,8}|rgba?\([^)]*\)|oklch\([^)]*\))/i)?.[0];
  const probe = document.createElement("canvas").getContext("2d");
  function alpha(col, a) {
    probe.fillStyle = col;
    const v = probe.fillStyle; // normalised: #rrggbb or rgba()
    if (v.startsWith("#"))
      return `rgba(${parseInt(v.slice(1, 3), 16)}, ${parseInt(v.slice(3, 5), 16)}, ${parseInt(v.slice(5, 7), 16)}, ${a})`;
    return v.replace(
      /rgba?\(([^,]+),([^,]+),([^,)]+).*\)/,
      `rgba($1,$2,$3, ${a})`,
    );
  }

  /** A computed box-shadow as a list, outermost last:
   * { color, x, y, blur, spread, inset }. */
  function shadows(value) {
    if (!value || value === "none") return [];
    const out = [];
    for (const part of value.split(/,(?![^(]*\))/)) {
      const color =
        part.match(/(rgba?\([^)]*\)|#[0-9a-f]{3,8}|oklch\([^)]*\))/i)?.[0] ||
        "rgba(0,0,0,0.2)";
      const nums = part
        .replace(color, "")
        .trim()
        .split(/\s+/)
        .filter((s) => /^-?[\d.]+px$|^0$/.test(s))
        .map(parseFloat);
      out.push({
        color,
        x: nums[0] || 0,
        y: nums[1] || 0,
        blur: nums[2] || 0,
        spread: nums[3] || 0,
        inset: /inset/.test(part),
      });
    }
    return out;
  }

  // The ground: its gradient, its blobs (with their scale and drift, as the
  // page has them now), and the grain.
  let grainTile = null;
  function ground(g, el, r, ox, oy, scale) {
    const cs = getComputedStyle(el.closest(".chat") || el);
    const v = (n) => cs.getPropertyValue(n).trim();
    const x = r.left - ox,
      y = r.top - oy,
      w = r.width,
      h = r.height;
    const th = (165 * Math.PI) / 180,
      dx = Math.sin(th),
      dy = -Math.cos(th);
    const L = Math.abs(w * dx) + Math.abs(h * dy),
      cx = x + w / 2,
      cy = y + h / 2;
    const lg = g.createLinearGradient(
      cx - (dx * L) / 2,
      cy - (dy * L) / 2,
      cx + (dx * L) / 2,
      cy + (dy * L) / 2,
    );
    lg.addColorStop(0, v("--c-g-a"));
    lg.addColorStop(0.55, v("--c-g-b"));
    lg.addColorStop(1, v("--c-g-c"));
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.fillStyle = lg;
    g.fillRect(x, y, w, h);
    el.querySelectorAll(".g").forEach((b, i) => {
      const br = b.getBoundingClientRect(),
        col = v(`--c-blob-${i + 1}`);
      g.save();
      g.globalAlpha = +getComputedStyle(b).opacity || 0.7;
      g.translate(br.left - ox + br.width / 2, br.top - oy + br.height / 2);
      g.scale(br.width / 2, br.height / 2);
      const rg = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      rg.addColorStop(0.3, col);
      rg.addColorStop(1, alpha(col, 0));
      g.fillStyle = rg;
      g.fillRect(-1, -1, 2, 2);
      g.restore();
    });
    // The grain: a dot every 6 px.
    const grain = el.querySelector(".grain");
    if (grain) {
      const gc = getComputedStyle(grain);
      const dot = v("--c-grain") || "rgba(26, 23, 20, 0.06)";
      const n = Math.round(6 * scale);
      if (!grainTile || grainTile.width !== n || grainTile.dot !== dot) {
        grainTile = document.createElement("canvas");
        grainTile.width = grainTile.height = n;
        grainTile.dot = dot;
        const t = grainTile.getContext("2d");
        t.fillStyle = dot;
        t.beginPath();
        t.arc(n / 2, n / 2, 1.1 * scale, 0, Math.PI * 2);
        t.fill();
      }
      g.save();
      g.globalAlpha = +gc.opacity || 0.35;
      g.translate(x, y);
      g.scale(1 / scale, 1 / scale);
      g.fillStyle = g.createPattern(grainTile, "repeat");
      g.fillRect(0, 0, w * scale, h * scale);
      g.restore();
    }
    g.restore();
  }

  function box(g, cs, r, ox, oy, scale) {
    let bg = cs.backgroundColor;
    if (clear(bg) && cs.backgroundImage.includes("gradient"))
      bg = firstColor(cs.backgroundImage) || "#c93c22";
    const bw = parseFloat(cs.borderTopWidth) || 0;
    const line =
      bw > 0 && !clear(cs.borderTopColor) && cs.borderTopStyle !== "none";
    const shade = shadows(cs.boxShadow).filter((s) => !s.inset);
    if (clear(bg) && !line && !shade.length) return;
    const x = r.left - ox,
      y = r.top - oy;
    const k = corners(cs, r.width, r.height);
    // Box shadows, outside the box only (as CSS draws them): each one's shape,
    // grown by its spread, drawn far off and its shadow thrown back in place.
    if (shade.length) {
      g.save();
      g.beginPath();
      g.rect(-1e5, -1e5, 2e5, 2e5);
      round(g, x, y, r.width, r.height, k);
      g.clip("evenodd");
      const FAR = 1e4;
      for (const s of shade.reverse()) {
        const sp = s.spread;
        g.shadowColor = s.color;
        g.shadowBlur = s.blur * scale;
        g.shadowOffsetX = (s.x + FAR) * scale;
        g.shadowOffsetY = s.y * scale;
        g.fillStyle = "#000";
        g.beginPath();
        round(
          g,
          x - sp - FAR,
          y - sp,
          r.width + sp * 2,
          r.height + sp * 2,
          k.map((c) => Math.max(0, c + sp)),
        );
        g.fill();
      }
      g.restore();
    }
    g.beginPath();
    round(g, x, y, r.width, r.height, k);
    if (!clear(bg)) {
      g.fillStyle = bg;
      g.fill();
    }
    if (line) {
      // A border sits inside the box.
      g.save();
      g.clip();
      g.lineWidth = bw * 2;
      g.strokeStyle = cs.borderTopColor;
      g.stroke();
      g.restore();
    }
  }

  const range = document.createRange();
  function text(g, node, ox, oy) {
    const el = node.parentElement,
      cs = getComputedStyle(el);
    g.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    g.fillStyle = cs.color;
    g.textBaseline = "alphabetic";
    // The baseline, from the font's own metrics, in each line box.
    const m = g.measureText("Hg");
    const asc = m.fontBoundingBoxAscent ?? parseFloat(cs.fontSize) * 0.97;
    const desc = m.fontBoundingBoxDescent ?? parseFloat(cs.fontSize) * 0.24;
    for (const word of node.textContent.matchAll(/\S+/g)) {
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const rr = range.getClientRects()[0];
      if (!rr) continue;
      const base = rr.top + (rr.height - (asc + desc)) / 2 + asc;
      g.fillText(word[0], rr.left - ox, base - oy);
    }
  }

  function walk(g, el, ox, oy, scale) {
    if (el.matches(".falls, .dots, svg, script, style")) return;
    const cs = getComputedStyle(el);
    if (
      cs.display === "none" ||
      cs.visibility === "hidden" ||
      +cs.opacity === 0
    )
      return;
    const r = el.getBoundingClientRect();
    g.save();
    g.globalAlpha *= +cs.opacity;
    if (el.classList.contains("ground")) {
      ground(g, el, r, ox, oy, scale);
      g.restore();
      return;
    }
    box(g, cs, r, ox, oy, scale);
    const k = corners(cs, r.width, r.height);
    if (
      cs.overflow !== "visible" &&
      !el.classList.contains("scroll") &&
      !el.classList.contains("chat")
    ) {
      g.beginPath();
      round(g, r.left - ox, r.top - oy, r.width, r.height, k);
      g.clip();
    }
    if (el.tagName === "IMG" && el.complete && el.naturalWidth) {
      g.save();
      g.beginPath();
      round(g, r.left - ox, r.top - oy, r.width, r.height, k);
      g.clip();
      g.drawImage(el, r.left - ox, r.top - oy, r.width, r.height);
      g.restore();
    }
    if (el.tagName === "CANVAS" && el.width)
      g.drawImage(el, r.left - ox, r.top - oy, r.width, r.height);
    for (const c of el.childNodes) {
      if (c.nodeType === 3 && c.textContent.trim()) text(g, c, ox, oy);
      else if (c.nodeType === 1) walk(g, c, ox, oy, scale);
    }
    g.restore();
  }

  function canvasFor(r, scale) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(r.width * scale));
    c.height = Math.max(1, Math.round(r.height * scale));
    const g = c.getContext("2d");
    g.scale(scale, scale);
    return { c, g };
  }
  const Paint = {
    el(el, scale = devicePixelRatio || 1) {
      const r = el.getBoundingClientRect();
      const { c, g } = canvasFor(r, scale);
      walk(g, el, r.left, r.top, scale);
      return c;
    },
    loose(el, scale = devicePixelRatio || 1) {
      const t = el.style.transform;
      el.style.transform = "none";
      try {
        return Paint.el(el, scale);
      } finally {
        el.style.transform = t;
      }
    },
  };
  window.Paint = Paint;
})();
