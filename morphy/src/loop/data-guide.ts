// What this morphy adds to DESIGN.md and SYSTEM.md: apps that keep their
// data (../app-data.ts). Only the loop keeps a screen's data with the chat,
// so the Pi morphy's instructions stay as they are.

/** For the designer, after DESIGN.md. */
export const DESIGN_DATA = `

## Apps that keep data

When the screen is an app whose content the person changes (a to-do list,
a shopping list, a habit tracker, a budget, a score), keep that content as
data and draw the app from it:

- Put the data in a JSON block before the elements that show it:
  \`<script type="application/json" id="app-data">{…}</script>\`. Give each
  entry an \`id\`. Keep it plain: what the person entered and chose, never
  markup.
- One \`<script type="module">\` at the end draws the app from the data and
  handles its buttons itself: add, tick, edit, remove, clear, reorder.
  After each change it calls \`morphy.save(data)\` with the whole data, which
  keeps it with the screen and lets morphy read it.
- Draw with \`morphy.onData((data) => …)\`: it runs at once with the data,
  and again whenever morphy changes it.
- Mark every field the script reads or draws \`data-local\` (the new
  entry's input, each entry's checkbox): the data keeps them, not the
  canvas's field values.
- These buttons have no \`data-action\`: they work at once, without morphy.
  Use \`data-action\` only for what needs morphy's judgment ("plan my week
  from these").
- When you write such a screen again, keep its data block as the current
  screen has it, unless the brief changes the data.

Example:

\`\`\`html
<h2 class="display-3">Today</h2>
<script type="application/json" id="app-data">{"tasks":[{"id":"t1","text":"Call the bank","done":false}]}</script>
<div class="row"><input id="new-task" type="text" data-local placeholder="Add a task"><button id="add" class="btn primary" type="button">Add</button></div>
<div id="tasks" class="rows"></div>
<button id="clear" class="btn ghost" type="button">Clear completed</button>
<script type="module">
  const list = document.getElementById("tasks");
  let data;
  const save = (next) => { data = next; morphy.save(data); render(data); };
  function render(next) {
    data = next;
    list.replaceChildren(...data.tasks.map((task) => {
      const item = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.dataset.local = "";
      box.checked = task.done;
      box.addEventListener("change", () =>
        save({ ...data, tasks: data.tasks.map((t) => t.id === task.id ? { ...t, done: box.checked } : t) }));
      item.append(box, " ", task.text);
      return item;
    }));
  }
  const input = document.getElementById("new-task");
  const add = () => {
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    save({ ...data, tasks: [...data.tasks, { id: crypto.randomUUID(), text, done: false }] });
  };
  document.getElementById("add").addEventListener("click", add);
  input.addEventListener("keydown", (event) => event.key === "Enter" && add());
  document.getElementById("clear").addEventListener("click", () =>
    save({ ...data, tasks: data.tasks.filter((t) => !t.done) }));
  morphy.onData(render);
</script>
\`\`\`
`;

/** For the model, after the kept sections of SYSTEM.md. */
export const SYSTEM_DATA = `

## Apps that keep data

- When the person wants something they will keep changing (a to-do list, a
  tracker, a budget, a shopping list), ask in the brief for an app that
  keeps its data, with the entries to start with. Its own buttons (add,
  tick, edit, remove, clear) work on the screen without you: do not name
  them as actions.
- Each request shows the app's data in \`<canvas_data>\`. Read it to answer
  questions about it.
- When the person asks in words to change the data ("add call the bank",
  "clear the done ones"), call \`canvas_data\` with the whole new data, in
  the same shape. It is on the screen at once. Never draw or patch for
  that.
- Draw again only to change how the app looks or works.`;
