// The one-file scene app, driven as its scene would drive it.

import { afterAll, expect, test } from "bun:test";
import {
  fakeModelBroker,
  openScene,
  serveFetch,
} from "@5d-tech/agent-core/testing";
import { createAgent } from "../scene.ts";

const broker = await fakeModelBroker({ reply: () => "Buy milk first." });
const server = await serveFetch(
  (await createAgent({ TOKENS_URL: broker.url, AGRT_AUTH_TOKEN: "test-token" }))
    .fetch,
);
afterAll(async () => {
  await server.close();
  await broker.close();
});

test("items are added and ticked by code, and the model hears of them", async () => {
  const scene = await openScene(server.url);
  expect(scene.slot("todos")).toEqual([]);
  await scene.call("todo.add", { text: "Buy milk" });
  await scene.call("todo.toggle", { index: 0 });
  expect(scene.slot("todos")).toEqual([{ text: "Buy milk", done: true }]);
  await expect(scene.call("todo.add", { text: "" })).rejects.toThrow(
    "todo.add: text must have at least 1 characters",
  );

  await scene.turnEnded(await scene.ask("ask", { question: "What's left?" }));
  const input = JSON.stringify(broker.requests.at(-1)?.messages);
  expect(input).toContain('Added \\"Buy milk\\".');
  expect(input).toContain('Ticked \\"Buy milk\\".');
  expect(input).toContain('{\\"text\\":\\"Buy milk\\",\\"done\\":true}');
  await scene.close();
});
