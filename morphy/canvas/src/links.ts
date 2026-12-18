// Links on the canvas. A scene cannot open a tab: the chat app opens a link
// after the person agrees (`scene.openLink`, Portal.md "Opening a link").
// The bootstrap already turns a click on an off-origin `<a href>` into
// `openLink`, but it drops the answer. The canvas opens its links itself, so
// that the person hears why a link did not open, and so that it stops asking
// once the app has blocked links for this scene.

import type { SceneWindowApi } from "@portal-protocol/core/v1";

/** Schemes the app opens. Any other link is refused before anyone is asked. */
const LINK_SCHEMES = ["https:", "mailto:"];

/** Elements whose clicks the canvas handles as input, not as links. */
const INPUT_SELECTOR = "[data-action], [data-say], [data-screen]";

/** What the person reads when a link is refused on the canvas, or after the
 * app blocked links. */
const INVALID = "This link cannot be opened.";
const BLOCKED = "This canvas can no longer open links.";

/** True for an `href` the canvas keeps as a link: an https or mailto URL, or
 * an anchor in the page (`#id`). Anything else (a relative path, `http:`,
 * `javascript:`) goes nowhere in a scene. */
export function keptHref(href: string): boolean {
  const value = href.trim();
  if (value.startsWith("#")) return value.length > 1;
  try {
    return LINK_SCHEMES.includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** The text for a link the app did not open, or null when nothing is said:
 * a decline, and a question that is already open (`busy`), need no words. */
function refusalText(code: string, url: string): string | null {
  switch (code) {
    case "declined":
    case "busy":
      return null;
    case "not-live":
      return "Links open only in a live conversation.";
    case "not-visible":
      return "Links open only while the canvas is on screen.";
    case "invalid-url":
      return INVALID;
    case "blocked":
      return BLOCKED;
    case "unsupported-host":
      return `This app cannot open links. The address is ${url}`;
    default:
      return "The link did not open.";
  }
}

/**
 * Returns the canvas's way to open a link, for clicks and for scripts
 * (`morphy.open`). `notify` tells the person why a link did not open. After
 * the app answers `blocked`, the canvas stops asking and says so instead.
 */
export function linkOpener(
  api: SceneWindowApi,
  notify: (text: string) => void,
): (href: string) => void {
  let blocked = false;
  /** Asks the app, and tells the person why a link did not open. */
  async function ask(url: string): Promise<void> {
    try {
      await api.openLink(url);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "blocked") blocked = true;
      const text = refusalText(code, url);
      if (text) notify(text);
    }
  }
  return (href) => {
    if (blocked) {
      notify(BLOCKED);
      return;
    }
    if (!keptHref(href) || href.trim().startsWith("#")) {
      notify(INVALID);
      return;
    }
    void ask(new URL(href.trim()).href);
  };
}

/** Opens every link the person clicks on the canvas with `open`, except an
 * anchor in the page, which scrolls as usual, and an element the canvas
 * handles as input. */
export function wireLinks(open: (href: string) => void): void {
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest(INPUT_SELECTOR)) return;
    const anchor = target.closest("a[href], area[href]");
    const href = anchor?.getAttribute("href") ?? "";
    if (!anchor || href.trim().startsWith("#")) return;
    event.preventDefault();
    open(href);
  });
}
