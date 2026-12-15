// The modes the agent starts with, written by hand: examples of the script
// API (prompt.ts documents it) that the model can read with mode_read and
// copy. A mode is the body of an async function of `buf` and `agent`.

/** A to-do list: one line per item. Keys and clicks are commands; nothing
 * here calls the model. The items are kept in the buffer's store, so they
 * outlive a restart. */
export const TODO_MODE = String.raw`// A to-do list. a adds, x or Enter or a click ticks, e edits, d deletes.
let items = (await buf.get("items")) ?? [];
await buf.title("To-do");
await buf.readOnly(true);

async function render() {
  const open = items.filter((item) => !item.done).length;
  buf.set("To-do\n", { face: "title" });
  buf.append(open + " open. a adds, x ticks, e edits, d deletes.\n\n", { face: "subtle" });
  if (items.length === 0) buf.append("Nothing yet.\n", { face: "subtle" });
  items.forEach((item, index) => {
    buf.append((item.done ? "☑ " : "☐ ") + item.text, {
      face: item.done ? "done" : undefined,
      data: { index },
      action: "toggle",
    });
    buf.append("\n");
  });
  buf.append("\n");
  buf.append("Add a to-do", { button: true, action: "add" });
  await buf.put("items", items);
}

/** The item under the cursor, by the data of its line. */
const indexOf = (context) => context.span?.data?.index;

buf.command("add", async () => {
  const text = await agent.prompt("New to-do:");
  if (!text || !text.trim()) return;
  items.push({ text: text.trim(), done: false });
  await render();
});
buf.command("toggle", async (context) => {
  const index = indexOf(context);
  if (index === undefined) return;
  items[index].done = !items[index].done;
  await render();
});
buf.command("edit", async (context) => {
  const index = indexOf(context);
  if (index === undefined) return;
  const text = await agent.prompt("Edit:", items[index].text);
  if (!text || !text.trim()) return;
  items[index].text = text.trim();
  await render();
});
buf.command("delete", async (context) => {
  const index = indexOf(context);
  if (index === undefined) return;
  items.splice(index, 1);
  await render();
});
buf.key("a", "add");
buf.key("x", "toggle");
buf.key("e", "edit");
buf.key("d", "delete");
await render();
`;
