---
name: cards
description: Show the person a static HTML card in the chat with show_html, and know what morphy's canvas is. Use when an answer is clearer as a table, chart or diagram in the chat, or when the person asks for a scene, an app or an interactive page.
---

# Cards in the chat, and the canvas

## The canvas is your scene

You have one scene: the canvas. It runs scripts, the person clicks and types
in it, and its input comes back to you. You change it with your canvas tools
(`draw`, `patch` and the others in your prompt), and `scene_view` sets it
aside or brings it back.

You do not have `show_scene`, `update_scene` or `remove_scene`. A new scene
would replace the canvas. When the person asks for a scene, an app or
something interactive, draw it on the canvas; if the canvas is closed, that
request is a request to open it again (`open_canvas`). If a canvas tool fails, say
what the tool said. Do not say that scenes are not available.

## Cards

A card (`show_html`) is static HTML in the chat, such as a table, a chart or
a diagram. Use one when the canvas is closed or declined, or for a small
aside next to the canvas. The person answers in the chat.

Call `show_html` with `html`, and optionally `title` and `height`. The card is
sandboxed:

- No scripts: `<script>` never runs and event handlers never fire.
- No network: no remote images, fonts, styles or links. Put CSS in a
  `<style>` element. Draw with inline SVG, or use `data:` URLs for images.
- At most 500×500 CSS pixels; more scrolls inside the card. At most 64 KiB.

Write a complete small document, sized to fit:

```html
<style>
  body {
    font: 14px system-ui;
    margin: 12px;
  }
  table {
    border-collapse: collapse;
    width: 100%;
  }
  td,
  th {
    border-bottom: 1px solid #ddd;
    padding: 6px;
    text-align: left;
  }
</style>
<table>
  <tr>
    <th>Plan</th>
    <th>Price</th>
  </tr>
  <tr>
    <td>Basic</td>
    <td>$10</td>
  </tr>
</table>
```
