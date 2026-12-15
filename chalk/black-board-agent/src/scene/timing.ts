// A small latency readout for development: from the user's prompt reaching the
// scene to the first ops and the first ink, in the scene's own clock. Hidden
// unless debug is on (initial state `debug: true`, or `#debug` in the URL).

type Mark = "turn" | "ops" | "ink";

export class Timing {
  #enabled = false;
  #t0 = 0;
  #marks = new Map<Mark, number>();

  constructor(readonly el: HTMLElement) {}

  enable(on: boolean): void {
    this.#enabled = on;
    this.el.hidden = !on;
    this.#render();
  }

  /** A new request: the clock starts now. */
  start(): void {
    this.#t0 = performance.now();
    this.#marks.clear();
    this.#render();
  }

  mark(name: Mark): void {
    if (!this.#t0 || this.#marks.has(name)) return;
    this.#marks.set(name, performance.now() - this.#t0);
    this.#render();
  }

  #render(): void {
    if (!this.#enabled) return;
    const fmt = (m: Mark) => {
      const v = this.#marks.get(m);
      return v === undefined ? "–" : `${Math.round(v)} ms`;
    };
    this.el.textContent = this.#t0
      ? `prompt→turn ${fmt("turn")} · →ops ${fmt("ops")} · →ink ${fmt("ink")}`
      : "timing: waiting for a prompt";
  }
}
