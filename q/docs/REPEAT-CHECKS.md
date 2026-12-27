# Repeat checks: what Q learns from a mistake

Q can retain a setup mistake when its own runtime verified it. The first two checks cover malformed fork-test prompts (including a custom review test) and bulk reads that exceed an execution's saved-result byte budget. After the same check fails on two different user turns, Q sees one short reminder before a later user turn: use `{text, expect}` entries for tests, or project the needed rows/fields instead of rereading an entire result. If the action isn't needed, the reminder doesn't add it to the task.

Q stores only the fixed check ID and version in its local audit log, at most once per check per turn. It looks back at most 2,048 events and 12 previous user turns in the same chat. The reminder can survive a restart if Agency restores that log; it never follows a user to another chat and expires as the window moves. Text printed by a worker, connector output, attachments and saved notes cannot set a check. A failed check doesn't mean a write or test succeeded.

This doesn't modify the bundle, rewrite the system prompt, re-run tools, change authorization, or make a paid test cheaper. Q still needs the normal approvals and live checks. New correction rules are code changes, with test cases and human review.

## Verification

Run `bun test tests/repeat-checks.test.ts`. This uses the real Portal chat path and real Bun worker with a scripted model. An otherwise identical recovery path reaches the same missing-attachment result in two model requests instead of three after the first mistake pattern is retained, including after the server loses session state and restores the chat log. Separate cases cover valid input, untrusted worker errors, repeated attempts in one turn, wrong chat or author, expired records, and healthy saved-result reads. This proves the runtime and advice path; actual model uptake, hosted restart behavior, and time or token savings are not measured.
