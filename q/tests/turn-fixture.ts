// Minimal in-process turn contexts for tests of Q's local state and scratch ownership.
import type { TurnContext } from "@portal-protocol/core/v1";

/** Fail a fixture if the exercised code starts to use an unstubbed Portal operation. */
function unexpectedOperation(): never {
  throw Error("The test turn has no Portal output adapter");
}

/** Supply an isolated turn with explicit overrides for the operations the test exercises. */
export function fixtureTurn<T extends Partial<TurnContext>>(
  overrides: T,
): TurnContext & T {
  return {
    sessionId: "fixture",
    turnId: "fixture-turn",
    signal: new AbortController().signal,
    history: [],
    fileBase: [],
    prompt: [],
    captureCheckpoint: unexpectedOperation,
    appendCheckpoint: unexpectedOperation,
    message: unexpectedOperation,
    toolCall: unexpectedOperation,
    request: unexpectedOperation,
    block: unexpectedOperation,
    unblock: unexpectedOperation,
    waitForRecheck: unexpectedOperation,
    takeSteering: unexpectedOperation,
    notice: unexpectedOperation,
    publishFile: unexpectedOperation,
    readFile: unexpectedOperation,
    fileInfo: unexpectedOperation,
    removeFile: unexpectedOperation,
    setScene: unexpectedOperation,
    custom: unexpectedOperation,
    setSceneView: unexpectedOperation,
    removeScene: unexpectedOperation,
    newSceneId: unexpectedOperation,
    ...overrides,
  };
}
