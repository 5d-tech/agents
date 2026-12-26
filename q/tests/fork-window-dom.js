// A little more DOM than fake-dom.js: style, focus, rects, iframes with a recorded contentWindow, and a counter of created iframes.
import { FakeNode, FakeText } from "./fake-dom.js";

export class WNode extends FakeNode {
  constructor(tag, doc) {
    super(tag);
    this.doc = doc;
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    const props = {};
    this.style = {
      props,
      setProperty: (k, v) => (props[k] = v),
      removeProperty: (k) => delete props[k],
    };
    if (tag === "iframe")
      this.contentWindow = {
        posted: [],
        postMessage(m) {
          this.posted.push(m);
        },
      };
  }
  removeAttribute(k) {
    delete this.attrs[k];
  }
  insertBefore(node, ref) {
    node.remove?.();
    node.parentNode = this;
    const i = this.children.indexOf(ref);
    if (i < 0) this.children.push(node);
    else this.children.splice(i, 0, node);
    return node;
  }
  // Enough of the SVG case: `setAttribute('class', …)` is what the real DOM needs for SVG elements, and a test selects by className.
  setAttribute(k, v) {
    super.setAttribute(k, v);
    if (k === "class") this.className = String(v);
  }
  focus() {
    this.doc.activeElement = this;
  }
  contains(n) {
    for (let x = n; x; x = x.parentNode) if (x === this) return true;
    return false;
  }
  getBoundingClientRect() {
    return this.rect;
  }
  setPointerCapture() {}
  fire(type, event = {}) {
    for (const f of this.listeners[type] ?? [])
      f({ preventDefault() {}, ...event });
  }
  /** Every descendant with this class. */
  all(cls) {
    return this.querySelectorAll(`.${cls}`);
  }
  text() {
    return this.textContent.replace(/\s+/g, " ").trim();
  }
}
export function makeDoc() {
  const doc = { created: { iframe: 0 }, activeElement: null };
  doc.createElement = (tag) => {
    if (tag === "iframe") doc.created.iframe++;
    return new WNode(tag, doc);
  };
  doc.createElementNS = (_ns, tag) => new WNode(tag, doc);
  doc.createTextNode = (t) => new FakeText(t);
  doc.createDocumentFragment = () => new WNode("#fragment", doc);
  doc.body = new WNode("body", doc);
  doc.documentElement = new WNode("html", doc);
  return doc;
}
export const rect = (left, top, width, height) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});
