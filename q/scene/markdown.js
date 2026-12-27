// Parse Markdown with marked, then build an allowlisted DOM. Never interpret provider HTML or load remote images.
import { marked } from "marked";

const element = (tag, text) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};
function safeLink(href) {
  try {
    const url = new URL(href);
    return ["https:", "http:", "mailto:"].includes(url.protocol)
      ? url.href
      : null;
  } catch {
    return null;
  }
}
// Portal saved-result references are UUIDs. Source URLs containing UUID path segments remain URLs.
const referencePattern =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
function hasReference(text) {
  return [...text.matchAll(referencePattern)].length > 0;
}
function referenceText(text) {
  const fragment = document.createDocumentFragment();
  let offset = 0;
  for (const match of text.matchAll(referencePattern)) {
    fragment.append(
      document.createTextNode(text.slice(offset, match.index)),
      element("code", match[0]),
    );
    offset = match.index + match[0].length;
  }
  fragment.append(document.createTextNode(text.slice(offset)));
  return fragment;
}
function inline(parent, tokens = [], preserveText = false) {
  for (const token of tokens) {
    let node;
    if (
      token.type === "strong" ||
      token.type === "em" ||
      token.type === "del"
    ) {
      node = element(
        token.type === "strong" ? "strong" : token.type === "em" ? "em" : "del",
      );
      inline(node, token.tokens, preserveText);
    } else if (token.type === "codespan") node = element("code", token.text);
    else if (token.type === "br") node = element("br");
    else if (token.type === "link" || token.type === "image") {
      const label = token.text ?? "";
      const reference = hasReference(label) && !safeLink(label);
      const href = reference ? null : safeLink(token.href);
      node = element(href ? "a" : "span");
      if (href) {
        node.href = href;
        node.target = "_blank";
        node.rel = "noopener noreferrer";
      }
      if (token.tokens) inline(node, token.tokens, Boolean(href));
      else node.textContent = token.text || "Image";
    } else if (token.tokens) {
      node = element("span");
      inline(node, token.tokens, preserveText);
    } else
      node = preserveText
        ? document.createTextNode(token.text ?? token.raw ?? "")
        : referenceText(token.text ?? token.raw ?? "");
    parent.append(node);
  }
}
function blocks(parent, tokens) {
  for (const token of tokens) {
    let node;
    if (token.type === "space") continue;
    if (token.type === "heading") {
      node = element(`h${Math.min(6, token.depth)}`);
      inline(node, token.tokens);
    } else if (token.type === "paragraph" || token.type === "text") {
      node = element("p");
      inline(node, token.tokens ?? [{ type: "text", text: token.text }]);
    } else if (token.type === "code") {
      node = element("pre");
      node.append(element("code", token.text));
    } else if (token.type === "blockquote") {
      node = element("blockquote");
      blocks(node, token.tokens);
    } else if (token.type === "list") {
      node = element(token.ordered ? "ol" : "ul");
      if (token.ordered && token.start) node.start = token.start;
      for (const item of token.items) {
        const li = element("li");
        if (item.task) li.append(element("span", item.checked ? "✓ " : "○ "));
        blocks(li, item.tokens);
        node.append(li);
      }
    } else if (token.type === "table") {
      node = element("div");
      node.className = "table-scroll";
      const table = element("table");
      const head = element("thead"),
        tr = element("tr");
      for (const cell of token.header) {
        const th = element("th");
        inline(th, cell.tokens);
        tr.append(th);
      }
      head.append(tr);
      table.append(head);
      const body = element("tbody");
      for (const row of token.rows) {
        const r = element("tr");
        for (const cell of row) {
          const td = element("td");
          inline(td, cell.tokens);
          r.append(td);
        }
        body.append(r);
      }
      table.append(body);
      node.append(table);
    } else if (token.type === "hr") node = element("hr");
    else node = element("p", token.text ?? token.raw ?? "");
    parent.append(node);
  }
}
export function renderMarkdown(parent, text) {
  blocks(parent, marked.lexer(text, { gfm: true }));
}
