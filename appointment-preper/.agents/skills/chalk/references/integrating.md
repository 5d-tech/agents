# Adding the board to a scene

This guide is for any scene, whatever it is built with. It doesn't give one
recipe per framework. It lists what the board needs from a page, how to find
each of those things in yours, and the traps that come with each kind of
environment. Read the contract, answer the questions for your scene, then run
the checks.

## The short version

```html
<head>
  <script>/* the contents of chalk.js, or src="chalk.js" in a folder scene */</script>
  <script>Chalk.attach(scene);</script>
  <!-- the app's own scripts come after -->
</head>
```

With these two scripts the agent can draw, and the board opens over the page in
its own layer. To place the board in your layout instead:

```js
Chalk.attach(scene, { overlay: false }); // in <head>, as above
// later, whenever the layout exists:
Chalk.mount(document.getElementById("board-panel"));
```

## The contract: five things the board needs

1. **One script, in what the scene actually ships.** A scene has no network,
   so `chalk.js` can't come from a CDN. A scene is sent as one document or as
   a folder:
   - **One document** (an `html` argument, a single-file build, or a host
     that sends a `path` to an `.html` file as that file alone): inline
     `chalk.js` in a `<script>` element. A `<script src="chalk.js">` there
     loads nothing, and the board never starts.
   - **A folder** (`path` naming the folder that holds `index.html`): copy
     `chalk.js` into it and load it with a relative URL (`chalk.js`, not
     `/chalk.js`).

   Inlining works in both, so inline it when you aren't sure.
2. **To run before anything asynchronous.** The host replays the
   conversation's events once, when the scene loads, and then sends live ones.
   It keeps nothing for a handler that registers late. `Chalk.attach` has to
   run in a plain `<script>` in `<head>`, ahead of the app's scripts, or the
   board misses the replay and comes back empty after a reload. **This is the
   one rule that breaks things when it is missed.** Showing the board can
   happen any time later.
3. **A page to draw in.** The overlay needs `document.body` and adds one
   element to it, fixed-position and out of the page's flow, so a body that is
   a grid or a flex box gains no item. A board in your layout needs an element
   with a size (it fills that element). A canvas-only app still has a page
   around its canvas, and the overlay sits above it.
4. **To share the page.** The board keeps to itself: its parts are in shadow
   roots on its own tags (`<chalk-board>`, `<chalk-overlay>`), so your CSS
   can't reach it and its CSS can't reach you. It adds no listeners to your
   elements and uses no storage or network. What you share is the screen:
   stacking order, input, and focus (see the questions below).
5. **The events.** `attach` reads `custom` events named `chalk`, the prompt
   echoes (for the instant commands) and `turnStart` / `turnEnd` (for the
   cursor's thinking pose). If your scene handles events itself, you can skip
   `attach` and call `Chalk.board.draw(svg, { instant: replay })` from your
   own handler.

## Find it in your environment

Answer these for your scene before you write code:

- **Is the scene sent as one document or as a folder?** Look at how the agent
  shows it (`html`, or `path` to a file or a folder) and at what the build
  writes. A build that inlines everything into one `index.html` (a
  "single-file" plugin) is one document, even when the agent shows it by
  `path`, and such plugins often inline module scripts only: inline
  `chalk.js` with the build's HTML transform, or paste it into the template.
- **Where does the shipped `index.html` come from?** It might be hand-written,
  a template your build fills in, or a file copied as is. The `chalk.js`
  script and the `attach` line go in the `<head>` that ends up in the scene.
- **What is the first script that runs, and what runs asynchronously after
  it?** Module scripts (`type="module"`) are deferred, so a plain `<script>`
  before them runs first. A framework that mounts after loading data, or a
  game engine that loads a wasm file, is asynchronous. Attach before all of
  it.
- **Where are the app's top-level layers, and which one captures input?**
  The overlay uses the highest z-index (2147483000). If your app has its own
  modal that must cover the board, give the board a place with `mount`
  instead. Check whether the app listens for keys or pointers on `window` or
  `document`: those listeners also fire while the person uses the board.
- **Does the app ever replace `document.body` or remove nodes it didn't
  create?** Some apps render into `body` directly and wipe it. Then render the
  app into a child element and leave `body` alone, or `mount` the board in an
  element the app keeps.
- **Does the app pause, or keep animating, behind the board?** A game may want
  to pause while the board is large. `Chalk.onView(fn)` tells you when it
  opens, closes or changes size.

## Patterns by kind of environment

**A plain document.** Inline `chalk.js` in a `<script>` element, then the
`attach` line. Nothing else.

**A component framework** (React, Vue, Svelte, Solid…):

- Put the two lines in `index.html`, not in a component. A component renders
  after the replay. Don't `import` chalk.js into the app's modules either:
  module scripts run too late.
- A single-file build needs chalk.js inlined. With Vite, a small plugin does
  it:

```js
// vite.config: before viteSingleFile(), with index.html loading ./chalk.js
const inlineChalk = () => ({
  name: "inline-chalk",
  transformIndexHtml: (html) =>
    html.replace('<script src="./chalk.js"></script>',
      () => `<script>${readFileSync("chalk.js", "utf8")}</script>`),
});
```

- The overlay needs no component at all.
- For a board in the layout, `mount` in an effect, and `unmount` in its
  cleanup. The drawing lives in the board, so a re-render, a remount or a
  development double-mount loses nothing.
- Never let the framework render children into the board's element, or
  replace that element on update.

```jsx
function BoardPanel() {
  const ref = useRef(null);
  useEffect(() => {
    Chalk.mount(ref.current);
    return () => Chalk.unmount();
  }, []);
  return <div ref={ref} style={{ width: "100%", aspectRatio: "16 / 9" }} />;
}
```

**A canvas or game engine** (wasm builds, WebGL, Three.js, Phaser, Unity…):

- Use the overlay. It sits above the game's canvas without touching it.
- If the engine captures keys on `window` (arrows, space, Escape), the
  person's keys reach the game while the board has focus. Ignore keys whose
  `event.composedPath()` includes the `chalk-overlay` element, or pause input
  while `Chalk.view.open` is true.
- Use `Chalk.onView` to pause or dim the game when the board is large or full,
  if that suits the game.

**A scene the model writes during the conversation.** Write the scene as a
folder: its `index.html`, and `chalk.js` copied next to it from this skill's
`assets/`. Then `show_scene` with `path`. Don't paste `chalk.js` into an
`html` argument, because it is 65 KiB of tokens.

**A scene built by someone else, that you can't change.** There is no board.
Chalk can't add itself to a page that doesn't load it.

## The `Chalk` API

| Call | What it does |
|---|---|
| `Chalk.attach(scene?, options?)` | Wires the scene's events to the board and returns the board. `scene` defaults to `window.scene`. Options: `overlay` (default true; false when you `mount`), `commands` (default true: "faster", "stop"… typed in the chat act at once while the board is in view), `name` (the event name, default `"chalk"`), `pace` (1 = normal speed, 0.25 to 4), `surface` (`"black"` by default, `"green"`, `"white"`, or `"clear"`). |
| `Chalk.mount(element)` | Shows the board in `element`, sized by your CSS, instead of the overlay. |
| `Chalk.unmount()` | Takes it out of the element again. It keeps its drawing. |
| `Chalk.open(size?)`, `Chalk.close()` | Opens the overlay (`"small"`, `"large"`, `"full"`) or closes it. |
| `Chalk.setSurface(surface)` | What the board draws on: `"black"`, `"green"`, `"white"`, or `"clear"` (marks over the page, no board). The agent can change it too, with `surface` in its data. Changing to or from clear wipes the drawing. |
| `Chalk.setAt(at)` | Where the small overlay sits: `"right"`, `"left"`, `"center"`. |
| `Chalk.view` | `{ open, size, mounted, surface }`. |
| `Chalk.onView(fn)` | Calls `fn(view)` on every open, close, resize or mount. Returns a function that stops it. |
| `Chalk.board` | The page's board. |
| `board.draw(svg, { instant?, fix? })` | Draws SVG elements, one per line. `instant` draws them at once with no motion. Returns `{ changed, notes }`, where `notes` lists what was skipped and why. |
| `board.erase(ids)`, `board.clear()` | Erase elements (and their pieces), or everything. |
| `board.control(name, scope?)` | `"faster"`, `"slower"`, `"normal"`, `"stop"`, `"resume"`, `"clear"`. `scope` is `"text"` or `"shapes"`. |
| `board.idle()` | A promise that resolves when the chalk has finished. |
| `board.listing()`, `board.ids()` | What is on the board, as SVG lines or as ids. |
| `board.busy`, `board.paused` | Whether the pen is drawing or paused. |

The board is 1600 by 900 board pixels and keeps that shape. It scales to fit
its element, with bars of the board's color on the sides of an element that
isn't 16:9.

## A clear surface: marks over the UI

With `surface: "clear"` there is no board. In the overlay the marks cover the
whole page, with no frame, and every click and key goes to the page. Only a
small × in the bottom-right corner takes the pointer: it hides the marks.
Mounted with `Chalk.mount`, a clear board covers its element.

Its units are the CSS pixels of the area it covers, from its top-left corner.
Marks the agent pins with `target="<selector>"` are measured against
`document.querySelector(selector)` on every frame, so they follow scrolling,
reflows and animations. When the agent marks an element that is scrolled away
or covered at its center (by a fixed footer or a sticky header), the board
scrolls it to the middle of its scroller first, with `scrollIntoView`. They are hidden while that element isn't rendered,
and drawn as soon as it is. A replay that arrives before the app has rendered
still ends up in place.

For the agent to point at your UI, it needs selectors that stay put. Give the
important elements ids, and list them in the agent's instructions if the agent
didn't write the scene. A selector into a shadow root or an iframe matches
nothing.

## Check it

Run these in the real host, in any environment:

1. **The board starts.** In the scene's console, `Chalk.view` is defined
   (with `open: false` before the first drawing). If `Chalk` is undefined,
   chalk.js wasn't in what the scene shipped: see the contract's first item.
2. **Reload while it draws.** The board comes back as it was, already drawn,
   and nothing is sent to the agent.
2. **Resize the window while it draws.** The drawing stays sharp and goes on
   to the end.
3. **Open it over the busiest screen** (small, large, full), and use the page
   around the small board.
4. **Close it with × or Escape.** Escape closes a large or full board, or a
   small one that has focus; otherwise Escape stays the app's. The app gets
   keyboard input again, and focus is back where it was.
5. **Ask the agent to draw twice.** The second drawing reopens the board at
   the size the person last chose.

When your environment needs something this contract doesn't cover, that is a
gap in the board, not a reason to work around it in the app. Note it for the
maintainers of chalk.
