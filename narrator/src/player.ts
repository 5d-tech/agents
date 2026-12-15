// The player scene: one document that lists Narrator's answers and plays
// each one's speech. The agent installs it once per session, with
// `fileAccess: ["speech/"]`, before the first clip (src/agent.ts).
//
// The scene reads only the log the host forwards. Each answer's `messageEnd`
// holds its text and, when it was spoken, a `resource` block whose `uri` is
// `files:speech/<turn>.wav`; the scene loads that clip from
// `files/speech/<turn>.wav` under its own base (Portal.md, "Declared file
// access"). A live answer plays at once; a replayed one is only listed.
//
// A browser plays sound in a frame only after the person has interacted with
// it, so a clip that the browser refuses to start shows "Tap to listen";
// after that tap, later answers play by themselves. Inline script and style
// are allowed in a scene (Portal.md, "Scene CSP"); nothing loads from
// outside.

/** The scene's title; the agent also finds its installation by it. */
export const PLAYER_TITLE = "Narrator";

/** The folder the clips are in, as the scene's `fileAccess` declares it. */
export const SPEECH_FOLDER = "speech/";

/** The scene document. */
export const PLAYER_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Narrator</title>
<style>
  :root {
    --bg: #fbfaf7; --fg: #1d1c1a; --muted: #6b6862; --line: #e4e1da;
    --accent: #2f6f5e; --accent-fg: #ffffff; --now: #eef5f2;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #151514; --fg: #ecebe7; --muted: #a19e97; --line: #2c2b29;
      --accent: #7cc4ad; --accent-fg: #0f1a16; --now: #1c2824;
    }
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--bg); color: var(--fg); }
  body {
    font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
    display: flex; flex-direction: column;
    padding: max(16px, env(safe-area-inset-top)) 16px 16px;
  }
  header { display: flex; align-items: center; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
  h1 { font-size: 18px; margin: 0; flex: 1; }
  #status { color: var(--muted); font-size: 14px; }
  #tap {
    display: none; margin: 16px 0 0; padding: 14px 18px; border: 0; border-radius: 12px;
    background: var(--accent); color: var(--accent-fg); font: inherit; font-weight: 600; cursor: pointer;
  }
  #tap.shown { display: block; }
  ol { list-style: none; margin: 0; padding: 12px 0 0; overflow-y: auto; flex: 1; }
  li { display: flex; gap: 12px; align-items: flex-start; padding: 12px; border-radius: 12px; }
  li.now { background: var(--now); }
  li p { margin: 0; flex: 1; }
  li button {
    flex: none; width: 40px; height: 40px; border-radius: 50%; border: 1px solid var(--line);
    background: transparent; color: var(--fg); font-size: 15px; cursor: pointer;
  }
  li.now button { background: var(--accent); color: var(--accent-fg); border-color: var(--accent); }
  #empty { color: var(--muted); padding-top: 24px; }
</style>
</head>
<body>
<header><h1>Narrator</h1><span id="status"></span></header>
<button id="tap" type="button">Tap to listen</button>
<p id="empty">Ask Narrator something. Each answer is read aloud here.</p>
<ol id="answers"></ol>
<script>
(() => {
  const scene = window.scene;
  const list = document.getElementById("answers");
  const empty = document.getElementById("empty");
  const status = document.getElementById("status");
  const tap = document.getElementById("tap");
  const audio = new Audio();
  /** The row of the clip in the player, and the queue of live clips. */
  let current = null;
  const queue = [];

  /** A clip's URL under the scene's base: files/ and each path segment encoded. */
  const urlOf = (path) => "files/" + path.split("/").map(encodeURIComponent).join("/");

  /** The answer's text and its clip's path, from a messageEnd's content. */
  function answerOf(content) {
    const text = content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    const clip = content.find(
      (b) => b.type === "resource" && typeof b.uri === "string" && b.uri.startsWith("files:speech/"),
    );
    return { text, path: clip ? decodeURIComponent(clip.uri.slice("files:".length).split("?")[0]) : null };
  }

  function mark(row) {
    for (const li of list.children) li.classList.toggle("now", li === row);
    for (const li of list.children) li.querySelector("button").textContent = li === row && !audio.paused ? "❚❚" : "▶";
  }

  function play(row) {
    current = row;
    audio.src = urlOf(row.dataset.path);
    tap.classList.remove("shown");
    audio.play().then(
      () => { status.textContent = "Playing"; mark(row); },
      () => { status.textContent = ""; tap.classList.add("shown"); mark(row); },
    );
  }

  function addRow(answer, live) {
    empty.remove();
    const li = document.createElement("li");
    li.dataset.path = answer.path;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "▶";
    button.setAttribute("aria-label", "Play this answer");
    button.addEventListener("click", () => {
      if (current === li && !audio.paused) { audio.pause(); return; }
      queue.length = 0;
      play(li);
    });
    const p = document.createElement("p");
    p.textContent = answer.text;
    li.append(button, p);
    list.append(li);
    li.scrollIntoView({ block: "end" });
    if (!live) return;
    if (audio.paused && !tap.classList.contains("shown")) play(li);
    else queue.push(li);
  }

  tap.addEventListener("click", () => { if (current) play(current); });
  audio.addEventListener("play", () => { status.textContent = "Playing"; if (current) mark(current); });
  audio.addEventListener("pause", () => { status.textContent = ""; if (current) mark(current); });
  audio.addEventListener("ended", () => {
    status.textContent = "";
    const next = queue.shift();
    if (next) play(next); else if (current) mark(current);
  });
  audio.addEventListener("error", () => { status.textContent = "This clip could not be played"; });

  scene.onEvent((event, replay) => {
    const payload = event.payload;
    if (!payload || payload.type !== "messageEnd" || !Array.isArray(payload.content)) return;
    const answer = answerOf(payload.content);
    if (answer.path && answer.text) addRow(answer, !replay);
  });
})();
</script>
</body>
</html>
`;
