// A tiny DOM for the scene's panel code: enough to render and inspect nodes without a browser. Not a spec implementation.
import { isString } from "../src/runtime-value.ts";
export class FakeText {
  constructor(text) {
    this.textContent = String(text);
    this.children = [];
    this.parentNode = null;
  }
}
export class FakeNode {
  constructor(tag) {
    this.tag = tag;
    this.className = "";
    this.children = [];
    this.attrs = {};
    this.dataset = {};
    this.listeners = {};
    this.open = false;
    this.parentNode = null;
    this._text = "";
    this.isConnected = false;
  }
  set textContent(v) {
    this._text = String(v);
    this.children = [];
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join(" ");
  }
  append(...nodes) {
    for (const n of nodes) {
      const node = isString(n) ? new FakeText(n) : n;
      node.parentNode = this;
      this.children.push(node);
    }
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
  }
  getAttribute(k) {
    return this.attrs[k] ?? null;
  }
  addEventListener(type, fn) {
    this.listeners[type] ??= [];
    this.listeners[type].push(fn);
  }
  remove() {
    if (this.parentNode)
      this.parentNode.children = this.parentNode.children.filter(
        (c) => c !== this,
      );
    this.parentNode = null;
  }
  get classList() {
    return { contains: (c) => this.className.split(/\s+/).includes(c) };
  }
  matches(sel) {
    const m = /^\.([\w-]+)$/.exec(sel);
    if (m) return this.classList.contains(m[1]);
    const d = /^\[data-([\w-]+)\]$/.exec(sel);
    if (d)
      return Object.keys(this.dataset).some(
        (k) => k.toLowerCase() === d[1].replace(/-/g, ""),
      );
    return false;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (c instanceof FakeNode) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] ?? null;
  }
}
export const fakeDocument = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (t) => new FakeText(t),
};
export const textOf = (node) => node.textContent.replace(/\s+/g, " ").trim();
