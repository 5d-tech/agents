/**
 * The fork button's guilloché: `count` fine crossing strands, tapered at both ends, as stroked SVG paths in `currentColor`.
 * `point(t,phase)` -> [x,y] gives each strand's curve for t in 0..1; the pulse and the live window's boot animation share this.
 * `normalize` gives each path pathLength=1, so CSS can draw it with stroke-dasharray:1 and a 1 to 0 offset without measuring.
 */
export function strandPaths(
  doc,
  ns,
  { point, count = 28, steps = 160, normalize = false },
) {
  const out = [];
  for (let strand = 0; strand < count; strand++) {
    const phase = (strand / (count - 1)) * Math.PI * 2;
    const points = [];
    for (let step = 0; step <= steps; step++) {
      const [px, py] = point(step / steps, phase);
      points.push(`${step ? "L" : "M"} ${px.toFixed(2)} ${py.toFixed(2)}`);
    }
    const path = doc.createElementNS(ns, "path");
    path.setAttribute("d", points.join(" "));
    if (normalize) path.setAttribute("pathLength", "1");
    for (const [key, value] of Object.entries({
      fill: "none",
      stroke: "currentColor",
      "stroke-width": ".65",
      "stroke-linecap": "round",
    }))
      path.setAttribute(key, value);
    out.push(path);
  }
  return out;
}

// Resolve only after every strand arrives; callers send the invitation afterward.
export async function pulseToPrompt(origin, target) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const bounds = target.getBoundingClientRect();
  const x = bounds.left + 5,
    y = Math.max(70, Math.min(innerHeight - 16, bounds.top + 11));
  const ns = "http://www.w3.org/2000/svg";
  const overlay = document.createElementNS(ns, "svg");
  overlay.classList.add("fork-pulse");
  overlay.setAttribute("aria-hidden", "true");
  overlay.setAttribute("viewBox", `0 0 ${innerWidth} ${innerHeight}`);
  // Fine crossing strands echo the cover's guilloché curves, tapering at both ends.
  const dx = x - origin.x,
    dy = y - origin.y,
    distance = Math.max(1, Math.hypot(dx, dy));
  const nx = -dy / distance,
    ny = dx / distance;
  const amplitude = Math.min(32, innerWidth * 0.055);
  const animations = [];
  for (const path of strandPaths(document, ns, {
    point: (t, phase) => {
      const wave =
        Math.sin(Math.PI * t) * amplitude * Math.sin(t * Math.PI * 3 + phase);
      return [
        Math.max(8, Math.min(innerWidth - 8, origin.x + dx * t + nx * wave)),
        origin.y + dy * t + ny * wave,
      ];
    },
  }))
    overlay.append(path);
  document.body.append(overlay);
  let index = 0;
  for (const path of overlay.children) {
    const length = path.getTotalLength();
    path.style.strokeDasharray = `${length} ${length}`;
    path.style.strokeDashoffset = String(length);
    animations.push(
      path.animate(
        [
          { strokeDashoffset: length, opacity: 0 },
          { strokeDashoffset: length * 0.95, opacity: 0.3, offset: 0.08 },
          { strokeDashoffset: 0, opacity: 0.3 },
        ],
        {
          duration: 420,
          delay: index++ * 16,
          easing: "cubic-bezier(.3,0,.25,1)",
          fill: "both",
        },
      ),
    );
  }
  const cancel = () =>
    animations.forEach((animation) => {
      animation.cancel();
    });
  window.addEventListener("resize", cancel, { once: true });
  try {
    await Promise.all(animations.map((animation) => animation.finished));
    await overlay.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 120,
      fill: "forwards",
    }).finished;
  } finally {
    overlay.remove();
    window.removeEventListener("resize", cancel);
  }
}
