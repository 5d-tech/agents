// Tests of the summarizer's mechanics (groups, retries, progress, restarts) build small histories on purpose. The production trigger compacts only
// once the request has reached its share of the budget, so these files run under the older count rule (3 pending turns or 16,000 chars). The budget
// rule has its own tests (tests/compaction-rework.test.ts, tests/compaction-trigger.test.ts, tests/compaction-window.test.ts). The environment variable carries the choice into the worker processes some tests spawn.
import { afterAll, beforeAll } from "bun:test";
import { limits } from "../src/config";
export function useCountTrigger() {
  let before = limits.compactionTrigger,
    env = process.env.Q_COMPACTION_TRIGGER;
  beforeAll(() => {
    before = limits.compactionTrigger;
    env = process.env.Q_COMPACTION_TRIGGER;
    limits.compactionTrigger = "count";
    process.env.Q_COMPACTION_TRIGGER = "count";
  });
  afterAll(() => {
    limits.compactionTrigger = before;
    if (env === undefined) delete process.env.Q_COMPACTION_TRIGGER;
    else process.env.Q_COMPACTION_TRIGGER = env;
  });
}
