// Makes markup from the model safe to show: no scripts, no inline event
// handlers, no `javascript:` links, no frames or plugins. The model's
// interface is declarative; interactivity comes from `data-action`,
// `data-say` and the components. A link keeps its `href` only when the app
// can open it (links.ts); any other link becomes plain text.

import { keptHref } from "./links.ts";

const DROPPED_ELEMENTS =
  "script, iframe, frame, object, embed, link, meta, base, style[data-unsafe]";
const URL_ATTRIBUTES = ["href", "src", "action", "formaction", "xlink:href"];

/** Returns `html` without anything that would run code. */
export function clean(html: string): string {
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const element of template.content.querySelectorAll(DROPPED_ELEMENTS))
    element.remove();
  for (const element of template.content.querySelectorAll("*")) {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim().toLowerCase();
      if (
        name.startsWith("on") ||
        (URL_ATTRIBUTES.includes(name) && value.startsWith("javascript:"))
      )
        element.removeAttribute(attribute.name);
    }
    if (
      (element instanceof HTMLAnchorElement ||
        element instanceof HTMLAreaElement) &&
      !keptHref(element.getAttribute("href") ?? "")
    )
      element.removeAttribute("href");
    // Forms are blocked in a scene: a submit would do nothing.
    if (element instanceof HTMLFormElement)
      element.addEventListener("submit", (event) => event.preventDefault());
  }
  return template.innerHTML;
}
