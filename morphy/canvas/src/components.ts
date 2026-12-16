// The canvas components: custom elements the model writes in its HTML. Each
// does in a few attributes what would otherwise take many tokens of markup,
// and none needs a turn for what it does locally (sorting, tabs, selection).
// A component that should reach the agent dispatches an `m-action` event,
// which the canvas sends.

import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";

/** The named fields of a scope, by name. */
export type Fields = JsonObject;

/** The event a component dispatches to send an action to the agent. */
export type ActionDetail = { action: string; value: JsonValue };

/** Escapes text for HTML. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Parses an attribute's JSON; malformed JSON reads as null. */
function jsonAttribute(element: Element, name: string): JsonValue {
  const raw = element.getAttribute(name);
  if (raw === null) return null;
  try {
    const value: JsonValue = JSON.parse(raw);
    return value;
  } catch {
    return null;
  }
}

/** True for a JSON object (not an array, not null). */
export function isObject(
  value: JsonValue | undefined,
): value is { [key: string]: JsonValue } {
  return (
    value !== null &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) === "[object Object]"
  );
}

function asNumber(value: JsonValue | undefined): number {
  return Number(value) === value && Number.isFinite(value) ? value : 0;
}

function asText(value: JsonValue | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

/** A number for display: 1234 → 1.2k. */
function short(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${(value / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (abs >= 1e4) return `${(value / 1e3).toFixed(1)}k`;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** A round upper bound for an axis. */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((n) => n * power >= value) ?? 10;
  return step * power;
}

const color = (index: number) => `var(--chart-${(index % 6) + 1})`;

type Series = { name: string; values: number[] };

/** `<m-chart type="bar|line|area|pie|donut" data='{"labels":[...],"series":[{"name":"","values":[...]}]}'>` */
class MChart extends HTMLElement {
  static observedAttributes = ["data", "type", "height"];

  connectedCallback() {
    this.render();
  }

  attributeChangedCallback() {
    if (this.isConnected) this.render();
  }

  render() {
    const data = jsonAttribute(this, "data");
    const record = isObject(data) ? data : {};
    const labels = Array.isArray(record.labels)
      ? record.labels.map(asText)
      : [];
    const rawSeries = Array.isArray(record.series)
      ? record.series
      : Array.isArray(record.values)
        ? [{ name: "", values: record.values }]
        : [];
    const series: Series[] = rawSeries.flatMap((entry) =>
      isObject(entry) && Array.isArray(entry.values)
        ? [{ name: asText(entry.name), values: entry.values.map(asNumber) }]
        : [],
    );
    const type = this.getAttribute("type") ?? "bar";
    const height = Number(this.getAttribute("height") ?? 260) || 260;
    const svg =
      type === "pie" || type === "donut"
        ? pie(labels, series[0]?.values ?? [], type === "donut")
        : axes(labels, series, type, height);
    const legendItems =
      type === "pie" || type === "donut"
        ? labels.map((label, i) => ({ label, i }))
        : series.map((s, i) => ({ label: s.name, i })).filter((s) => s.label);
    const legend = legendItems
      .map(
        ({ label, i }) =>
          `<span><i style="background:${color(i)}"></i>${escapeHtml(label)}</span>`,
      )
      .join("");
    this.innerHTML = `${svg}${legend ? `<div class="legend">${legend}</div>` : ""}`;
  }
}

/** Bars, lines or areas over a labelled x axis. */
function axes(
  labels: string[],
  series: Series[],
  type: string,
  height: number,
): string {
  const width = 600;
  const pad = { top: 10, right: 10, bottom: 28, left: 44 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const count = Math.max(labels.length, ...series.map((s) => s.values.length));
  if (count === 0) return "";
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const y = (v: number) => pad.top + plotH - (Math.max(0, v) / max) * plotH;
  const slot = plotW / count;
  const parts: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const value = (max / 4) * i;
    const yy = y(value);
    parts.push(
      `<line x1="${pad.left}" x2="${width - pad.right}" y1="${yy}" y2="${yy}" style="stroke:var(--line)"/>`,
      `<text x="${pad.left - 6}" y="${yy + 4}" text-anchor="end" style="fill:var(--muted);font-size:11px">${short(value)}</text>`,
    );
  }
  const every = Math.ceil(count / 12);
  labels.forEach((label, i) => {
    if (i % every !== 0) return;
    parts.push(
      `<text x="${pad.left + slot * (i + 0.5)}" y="${height - 8}" text-anchor="middle" style="fill:var(--muted);font-size:11px">${escapeHtml(label.slice(0, 14))}</text>`,
    );
  });
  if (type === "bar") {
    const group = slot * 0.7;
    const barW = group / Math.max(1, series.length);
    series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        const x = pad.left + slot * i + (slot - group) / 2 + barW * si;
        const top = y(v);
        parts.push(
          `<rect x="${x}" y="${top}" width="${Math.max(1, barW - 2)}" height="${pad.top + plotH - top}" rx="3" style="fill:${color(si)}"><title>${escapeHtml(`${s.name ? `${s.name}: ` : ""}${short(v)}`)}</title></rect>`,
        );
      });
    });
  } else {
    series.forEach((s, si) => {
      const points = s.values.map(
        (v, i) => `${pad.left + slot * (i + 0.5)},${y(v)}`,
      );
      if (type === "area" && points.length > 0) {
        const base = pad.top + plotH;
        const first = pad.left + slot * 0.5;
        const last = pad.left + slot * (s.values.length - 0.5);
        parts.push(
          `<polygon points="${first},${base} ${points.join(" ")} ${last},${base}" style="fill:${color(si)};opacity:0.18"/>`,
        );
      }
      parts.push(
        `<polyline points="${points.join(" ")}" style="fill:none;stroke:${color(si)};stroke-width:2.5;stroke-linejoin:round"/>`,
      );
      for (const [i, v] of s.values.entries()) {
        parts.push(
          `<circle cx="${pad.left + slot * (i + 0.5)}" cy="${y(v)}" r="3" style="fill:${color(si)}"><title>${escapeHtml(short(v))}</title></circle>`,
        );
      }
    });
  }
  return `<svg viewBox="0 0 ${width} ${height}" role="img">${parts.join("")}</svg>`;
}

/** A pie or donut from one series. */
function pie(labels: string[], values: number[], donut: boolean): string {
  const total = values.reduce((sum, v) => sum + Math.max(0, v), 0);
  if (total === 0) return "";
  const r = 100;
  let angle = -Math.PI / 2;
  const slices = values.map((v, i) => {
    const sweep = (Math.max(0, v) / total) * Math.PI * 2;
    const start = angle;
    angle += sweep;
    const large = sweep > Math.PI ? 1 : 0;
    const x1 = r * Math.cos(start);
    const y1 = r * Math.sin(start);
    const x2 = r * Math.cos(angle);
    const y2 = r * Math.sin(angle);
    const path =
      sweep >= Math.PI * 2 - 1e-6
        ? `M ${-r} 0 A ${r} ${r} 0 1 1 ${r} 0 A ${r} ${r} 0 1 1 ${-r} 0 Z`
        : `M 0 0 L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
    return `<path d="${path}" style="fill:${color(i)};stroke:var(--surface);stroke-width:2"><title>${escapeHtml(`${labels[i] ?? ""}: ${short(v)} (${Math.round((v / total) * 100)}%)`)}</title></path>`;
  });
  const hole = donut
    ? `<circle r="${r * 0.58}" style="fill:var(--surface)"/><text y="6" text-anchor="middle" style="fill:var(--ink);font-size:20px;font-weight:700">${short(total)}</text>`
    : "";
  return `<svg viewBox="-110 -110 220 220" style="max-width:260px;display:block;margin:auto" role="img">${slices.join("")}${hole}</svg>`;
}

/** `<m-table sortable filter><table>…</table></m-table>`: a plain table that
 * sorts by a clicked column and filters by typed text. */
class MTable extends HTMLElement {
  #ready = false;

  connectedCallback() {
    if (this.#ready) return;
    this.#ready = true;
    const table = this.querySelector("table");
    if (!table) return;
    if (this.hasAttribute("filter")) {
      const input = document.createElement("input");
      input.className = "filter";
      // The canvas's own control: not one of the screen's fields.
      input.dataset.local = "";
      input.placeholder = "Filter";
      input.addEventListener("input", () => {
        const query = input.value.toLowerCase();
        for (const row of table.querySelectorAll("tbody tr")) {
          if (row instanceof HTMLElement)
            row.hidden = !row.textContent?.toLowerCase().includes(query);
        }
      });
      this.prepend(input);
    }
    if (this.hasAttribute("sortable")) {
      table.querySelectorAll("th").forEach((th, column) => {
        th.addEventListener("click", () => this.#sort(table, th, column));
      });
    }
  }

  #sort(table: HTMLTableElement, th: HTMLElement, column: number) {
    const body = table.tBodies[0];
    if (!body) return;
    const desc = th.dataset.sort === "asc";
    for (const other of table.querySelectorAll("th"))
      other.removeAttribute("data-sort");
    th.dataset.sort = desc ? "desc" : "asc";
    const cell = (row: HTMLTableRowElement) =>
      row.cells[column]?.textContent?.trim() ?? "";
    const rows = [...body.rows].sort((a, b) => {
      const x = cell(a);
      const y = cell(b);
      const nx = Number.parseFloat(x.replace(/[^\d.-]/g, ""));
      const ny = Number.parseFloat(y.replace(/[^\d.-]/g, ""));
      const order =
        Number.isFinite(nx) && Number.isFinite(ny)
          ? nx - ny
          : x.localeCompare(y);
      return desc ? -order : order;
    });
    body.append(...rows);
  }
}

/** `<m-tabs><section data-tab="One">…</section><section data-tab="Two">…</section></m-tabs>` */
class MTabs extends HTMLElement {
  #ready = false;

  connectedCallback() {
    if (this.#ready) return;
    this.#ready = true;
    const panels = [...this.children].filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.dataset.tab !== undefined,
    );
    const bar = document.createElement("div");
    bar.className = "tabbar";
    bar.setAttribute("role", "tablist");
    const select = (index: number) => {
      panels.forEach((panel, i) => {
        panel.hidden = i !== index;
      });
      [...bar.children].forEach((button, i) => {
        button.setAttribute("aria-selected", String(i === index));
      });
    };
    panels.forEach((panel, i) => {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "tab");
      button.textContent = panel.dataset.tab ?? `Tab ${i + 1}`;
      button.addEventListener("click", () => select(i));
      bar.append(button);
    });
    this.prepend(bar);
    select(0);
  }
}

/** `<m-choice name="plan" [multiple] [action="pick"]><div data-value="a">…</div></m-choice>`:
 * option cards. With `action`, a click sends the action at once. */
class MChoice extends HTMLElement {
  #ready = false;

  connectedCallback() {
    if (this.#ready) return;
    this.#ready = true;
    this.setAttribute("role", "group");
    for (const option of this.#options()) {
      option.setAttribute("role", "button");
      option.tabIndex = 0;
      option.setAttribute("aria-pressed", "false");
      const choose = () => this.#choose(option);
      option.addEventListener("click", choose);
      option.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          choose();
        }
      });
    }
  }

  #options(): HTMLElement[] {
    return [...this.children].filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.dataset.value !== undefined,
    );
  }

  #choose(option: HTMLElement) {
    const multiple = this.hasAttribute("multiple");
    const pressed = option.getAttribute("aria-pressed") === "true";
    if (!multiple)
      for (const other of this.#options())
        other.setAttribute("aria-pressed", "false");
    option.setAttribute("aria-pressed", String(multiple ? !pressed : true));
    const action = this.getAttribute("action");
    if (action) {
      this.dispatchEvent(
        new CustomEvent<ActionDetail>("m-action", {
          bubbles: true,
          detail: { action, value: this.value },
        }),
      );
    }
  }

  /** The chosen value, or values with `multiple`. */
  get value(): JsonValue {
    const chosen = this.#options()
      .filter((option) => option.getAttribute("aria-pressed") === "true")
      .map((option) => option.dataset.value ?? "");
    return this.hasAttribute("multiple") ? chosen : (chosen[0] ?? null);
  }
}

/** `<m-stat label="Revenue" value="$12k" delta="+8%" caption="vs last month">` */
class MStat extends HTMLElement {
  static observedAttributes = ["label", "value", "delta", "caption"];

  connectedCallback() {
    this.render();
  }

  attributeChangedCallback() {
    if (this.isConnected) this.render();
  }

  render() {
    const attr = (name: string) => escapeHtml(this.getAttribute(name) ?? "");
    const delta = this.getAttribute("delta") ?? "";
    const direction = delta.startsWith("-")
      ? "down"
      : delta.startsWith("+")
        ? "up"
        : "";
    this.innerHTML = `<div class="label">${attr("label")}</div><div class="value">${attr("value")}</div>${
      delta || this.hasAttribute("caption")
        ? `<div class="small"><span class="delta ${direction}">${escapeHtml(delta)}</span> <span class="muted">${attr("caption")}</span></div>`
        : ""
    }`;
  }
}

/** `<m-progress value="40" max="100" label="Uploading">` */
class MProgress extends HTMLElement {
  static observedAttributes = ["value", "max", "label"];

  connectedCallback() {
    this.render();
  }

  attributeChangedCallback() {
    if (this.isConnected) this.render();
  }

  render() {
    const max = Number(this.getAttribute("max") ?? 100) || 100;
    const value = Number(this.getAttribute("value") ?? 0) || 0;
    const percent = Math.max(0, Math.min(100, (value / max) * 100));
    const label = this.getAttribute("label");
    this.innerHTML = `${label ? `<div class="row spread small"><span>${escapeHtml(label)}</span><span class="muted">${Math.round(percent)}%</span></div>` : ""}<div class="track"><div class="bar" style="width:${percent}%"></div></div>`;
  }
}

/** `<m-code lang="ts">source</m-code>`: code with a copy button. */
class MCode extends HTMLElement {
  #ready = false;

  connectedCallback() {
    if (this.#ready) return;
    this.#ready = true;
    const source = this.textContent ?? "";
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = source.replace(/^\n/, "");
    pre.append(code);
    const copy = document.createElement("button");
    copy.className = "btn ghost copy";
    copy.type = "button";
    copy.textContent = "Copy";
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(code.textContent ?? "");
        copy.textContent = "Copied";
      } catch {
        const range = document.createRange();
        range.selectNodeContents(code);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(range);
        copy.textContent = "Selected";
      }
    });
    this.replaceChildren(pre, copy);
  }
}

/** Registers every component. Call before any markup is inserted. */
export function defineComponents(): void {
  const all: [string, CustomElementConstructor][] = [
    ["m-chart", MChart],
    ["m-table", MTable],
    ["m-tabs", MTabs],
    ["m-choice", MChoice],
    ["m-stat", MStat],
    ["m-progress", MProgress],
    ["m-code", MCode],
  ];
  for (const [name, element] of all)
    if (!customElements.get(name)) customElements.define(name, element);
}

/** The named fields inside `scope`: inputs, selects, text areas, choices. */
export function fieldValues(scope: Element): Fields {
  const fields: Fields = {};
  for (const element of scope.querySelectorAll("[name]")) {
    const name = element.getAttribute("name");
    if (!name) continue;
    if (element instanceof HTMLInputElement) {
      if (element.type === "checkbox") fields[name] = element.checked;
      else if (element.type === "radio") {
        if (element.checked) fields[name] = element.value;
      } else if (element.type === "number" || element.type === "range")
        fields[name] = element.valueAsNumber;
      else fields[name] = element.value;
    } else if (
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement
    ) {
      fields[name] = element.value;
    } else if (element instanceof MChoice) {
      fields[name] = element.value;
    }
  }
  return fields;
}
