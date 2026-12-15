import { expect, test } from "bun:test";
import { readRun } from "./runs.ts";

const event = (kind: string, payload: object, at: string) =>
  JSON.stringify({
    sender: { kind },
    payload,
    sequence: 1,
    createdAt: at,
    sessionId: "s1",
  });

test("readRun: times, inputs, and the build stamp from the setScene", () => {
  const stamp = {
    agent: "lab",
    commit: "abc1234",
    branch: "draft-1",
    dirty: false,
    builtAt: "2026-11-04T18:00:00.000Z",
  };
  const meta = `<meta name="welcome-build" content="${JSON.stringify(stamp).replaceAll('"', "&quot;")}">`;
  const log = [
    event(
      "system",
      { type: "echoCommand", command: { type: "prompt" } },
      "2026-11-04T18:26:26.025Z",
    ),
    event(
      "agent",
      { type: "setScene", html: `<head>\n${meta}\n</head>` },
      "2026-11-04T18:26:27.000Z",
    ),
    event(
      "user",
      { type: "echoCommand", command: { type: "prompt" } },
      "2026-11-04T18:30:00.000Z",
    ),
    event(
      "scene",
      { type: "echoCommand", command: { type: "custom" } },
      "2026-11-04T18:56:04.750Z",
    ),
    '{"truncated',
  ].join("\n");
  const run = readRun(log);
  expect(run?.sessionId).toBe("s1");
  expect(run?.started.toISOString()).toBe("2026-11-04T18:26:26.025Z");
  expect(run?.ended.toISOString()).toBe("2026-11-04T18:56:04.750Z");
  expect(run?.prompts).toBe(1);
  expect(run?.sceneInputs).toBe(1);
  expect(run?.stamp).toEqual(stamp);
});

test("readRun: no stamp without a scene, nothing from an empty file", () => {
  expect(
    readRun(event("agent", { type: "turnStart" }, "2026-11-04T18:00:00Z"))
      ?.stamp,
  ).toBeUndefined();
  expect(readRun("")).toBeUndefined();
});
