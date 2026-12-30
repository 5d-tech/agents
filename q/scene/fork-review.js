// Read-only review surface. The composer and Agency approvals are the only confirmation inputs.
import { isObjectValue, isString } from "../src/runtime-value.ts";
import { formatDuration } from "./duration.js";
import { frameDocument } from "./fork-frame.js";
export function renderForkReview(review, disclosureState, tests) {
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const card = el("section", "fork-review");
  card.setAttribute("aria-label", "Fork review");
  const preview = review.isPreview === true;
  const visibility = String(review.visibility ?? "private").toLowerCase();
  const [tag, next] = reviewStage(review);
  const header = el("div", "fork-review-header");
  header.append(
    el("span", "", "Fork review"),
    el(
      "span",
      `fork-review-tag${tag === "Published" || tag === "Ready for confirmation" ? " fork-review-tag-ready" : ""}`,
      tag,
    ),
  );
  card.append(header);
  const title = el("div", "fork-review-title");
  title.append(
    el("div", "fork-review-name", review.name),
    el("span", "fork-review-version", `v${review.version ?? "0.1.0"}`),
  );
  card.append(title);
  if (review.slug) card.append(el("div", "fork-review-address", review.slug));
  /** What the card says about the checks: a count only when some ran, and plainly "No checks ran" when none did (never "0 checks passed"). */
  const checksText = (n) =>
    n > 0 ? `✓ ${n} ${n === 1 ? "check" : "checks"} passed` : "No checks ran";
  const summary = el("div", "fork-review-summary");
  summary.append(
    el("span", "", visibility[0].toUpperCase() + visibility.slice(1)),
    el("span", "fork-review-separator", "·"),
    el(
      "span",
      "",
      preview
        ? "Sample · checks not run"
        : checksText(review.checks?.length ?? 0),
    ),
  );
  card.append(summary);
  card.append(
    el(
      "p",
      "fork-review-access",
      visibility === "open"
        ? "Anyone can use it and download its source."
        : visibility === "public"
          ? "Anyone can use it. Source stays private."
          : "Accessible only within your namespace.",
    ),
  );
  if (review.sha256) {
    const artifact = el("details", "fork-review-artifact");
    artifact.open = disclosureState.artifact === true;
    artifact.append(
      el("summary", "", "Bundle details"),
      el("p", "fork-review-hash", `SHA-256 ${review.sha256}`),
      el(
        "p",
        "",
        "Source diffs are shown below. Generated build files remain in the bundle.",
      ),
    );
    artifact.addEventListener("toggle", () => {
      disclosureState.artifact = artifact.open;
    });
    card.append(artifact);
  }
  if (review.test && isObjectValue(review.test) && tests) {
    const found = tests.entry(review.test.testId);
    // The review's own result is authoritative: a panel stuck on "running" (its final status never arrived) shows the result the review carries.
    const entry = !found
      ? { test: review.test, events: [], captured: [], errors: [] }
      : found.test?.outcome === "running" && review.test.outcome !== "running"
        ? { ...found, test: review.test, interrupted: false }
        : found;
    card.append(renderForkTest(entry, tests, "review"));
  }
  const changes = orderedChanges(
    review.changes ??
      (preview
        ? [
            {
              path: "scene/terminal.js",
              diff: '− open: turn.status === "running"\n+ open: true\n\nIllustrative diff — no source files changed.',
            },
          ]
        : []),
  );
  const generated = changes.filter(isGenerated).length;
  card.append(
    el(
      "div",
      "fork-review-changes",
      `Changes · ${changes.length} ${changes.length === 1 ? "file" : "files"}${generated ? ` · ${generated} generated` : ""}`,
    ),
  );
  disclosureState.files ??= {};
  for (const change of changes) {
    const details = el("details", "fork-review-diff");
    details.open = disclosureState.files[change.path] === true;
    const parsed = parseDiff(change.diff ?? "");
    const heading = el("summary", "");
    heading.append(el("span", "", change.path));
    if (isGenerated(change))
      heading.append(el("span", "diff-generated", "generated"));
    if (parsed.added || parsed.removed) {
      const counts = el("span", "diff-counts");
      counts.append(
        el("span", "diff-added", `+${parsed.added}`),
        el("span", "diff-removed", `−${parsed.removed}`),
      );
      heading.append(counts);
    }
    details.append(heading);
    // Populate full text only when expanded; avoid building hidden generated-file DOM.
    const populate = () => {
      if (details.querySelector(".diff-lines")) return;
      const lines = el("div", "diff-lines");
      lines.setAttribute("aria-label", "Unified diff");
      for (const row of parsed.rows) {
        const line = el("div", `diff-line diff-${row.kind}`);
        line.append(
          el("span", "diff-number", row.old == null ? "" : String(row.old)),
          el("span", "diff-number", row.next == null ? "" : String(row.next)),
          el("span", "diff-sign", row.sign),
          el("code", "diff-text", row.text || " "),
        );
        lines.append(line);
      }
      details.append(lines);
      if (change.total != null && change.diff.length !== change.total)
        details.append(el("p", "", "Diff is still loading."));
    };
    if (details.open) populate();
    details.addEventListener("toggle", () => {
      disclosureState.files[change.path] = details.open;
      if (details.open) populate();
    });
    card.append(details);
  }
  card.append(el("p", "fork-review-next", next));
  return card;
}

function reviewStage(review) {
  if (review.isPreview === true)
    return ["Prototype · not published", "Publishing is disconnected."];
  switch (review.status) {
    case "superseded":
      return [
        "Out of date",
        "There is a newer draft. Ask Q for its current review before publishing.",
      ];
    case "discarded":
      return ["Fork discarded", "This review can no longer be published."];
    case "rejected":
      return [
        "Not published",
        "Agency rejected this attempt. Fix the reported problem and review again.",
      ];
    case "published":
      return ["Published", "Publication completed."];
    case "uncertain":
      return [
        "Publication unconfirmed",
        "Check the publication receipt before attempting anything else.",
      ];
    case "publishing":
    case "uploaded":
    case "finishing":
      return ["Publishing", "Follow the publishing request in Agency."];
  }
  if (review.confirmation === "declined")
    return [
      "Publishing declined",
      "Saved edits remain. Nothing is waiting for your confirmation.",
    ];
  if (review.slugConfirmed === false)
    return [
      "Address not confirmed",
      "Confirm the address shown above or tell Q which address you want. Q will update this review before you can publish.",
    ];
  return [
    "Ready for confirmation",
    "Reply “publish” to confirm this fork. Agency will then request publishing approval.",
  ];
}

/** Old review events may omit the generated flag, so retain the known output paths too. */
export const isGenerated = (change) =>
  Boolean(change.generated) ||
  change.path.startsWith("dist/") ||
  change.path === "scene/terminal.bundle.js";
export function sourceChanges(changes) {
  return changes.filter((change) => !isGenerated(change));
}
/** Every changed file, source first, then the generated ones (marked): a user-visible edit may live only in a generated file. */
export function orderedChanges(changes) {
  return [
    ...changes.filter((c) => !isGenerated(c)),
    ...changes.filter(isGenerated),
  ];
}

/** Decode unified hunk coordinates; never invent line numbers for unnumbered text. */
export function parseDiff(diff) {
  const rows = [];
  let old = null,
    next = null,
    added = 0,
    removed = 0;
  for (const line of diff.split("\n")) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      old = Number(hunk[1]);
      next = Number(hunk[2]);
      rows.push({ kind: "hunk", text: line, sign: "" });
      continue;
    }
    if (old === null && /^(Index:|={3,}|--- |\+\+\+ )/.test(line)) continue;
    if (line.startsWith("+")) {
      added++;
      rows.push({
        kind: "added",
        old: null,
        next,
        sign: "+",
        text: line.slice(1),
      });
      if (next !== null) next++;
    } else if (line.startsWith("-") || line.startsWith("−")) {
      removed++;
      rows.push({
        kind: "removed",
        old,
        next: null,
        sign: "−",
        text: line.slice(1),
      });
      if (old !== null) old++;
    } else if (line.startsWith(" ")) {
      rows.push({ kind: "context", old, next, sign: "", text: line.slice(1) });
      if (old !== null) old++;
      if (next !== null) next++;
    } else if (line) rows.push({ kind: "note", text: line, sign: "" });
  }
  return { rows, added, removed };
}

const STATES = {
  running: { glyph: "●", label: "Running" },
  answered: { glyph: "●", label: "Answers recorded" },
  failed: { glyph: "✕", label: "Failed" },
  stopped: { glyph: "■", label: "Stopped" },
  warn: { glyph: "⚠", label: "Warning" },
  error: { glyph: "!", label: "Error" },
  skipped: { glyph: "–", label: "Skipped" },
  unavailable: { glyph: "○", label: "Unavailable" },
};
const PROMPT_STATUS = {
  pending: ["○", "Queued"],
  running: ["●", "Running"],
  completed: ["✓", "Answered"],
  errored: ["✕", "Errored"],
  stopped: ["■", "Stopped"],
  not_run: ["–", "Not run"],
};
const usd = (n) => `$${Number(n).toFixed(n >= 1 ? 2 : 4)}`;
/** A budget is a round figure: $0.20, not $0.2000. */
const budget = (n) =>
  Math.abs(n * 100 - Math.round(n * 100)) < 1e-9
    ? `$${Number(n).toFixed(2)}`
    : usd(n);

/** Known skip reasons in plain words; an unknown reason is shown as it came. */
const SKIP_REASONS = [
  [
    /not enough time left/i,
    "Not enough time left in this turn. Ask Q to test the fork on its own.",
  ],
  [
    /skiptest/i,
    "The test was skipped on request. Ask Q to test the fork on its own if you want one.",
  ],
];
export function skipReason(raw) {
  const reason = isString(raw) ? raw.trim() : "";
  if (!reason) return "The test was skipped.";
  return SKIP_REASONS.find(([pattern]) => pattern.test(reason))?.[1] ?? reason;
}
/** A prompt's error without the internal code in front (`modelError: …`); human sentences are left alone. */
export function plainPromptError(raw) {
  return String(raw)
    .replace(/^(?:[a-z]+(?:[A-Z][a-z0-9]*)+|[a-z]+(?:_[a-z0-9]+)+):\s*/, "")
    .trim();
}
/** The proxy refused a request with 429 (too many waiting), and the prompt's error says the model service was rate limited. Only then can the panel say the queue was full. */
export const promptQueueFull = (test, p) =>
  test.queueRefused > 0 &&
  p.status === "errored" &&
  (p.errors ?? []).some((e) => /rate limited|\b429\b/i.test(e));
const PAGE_ERROR_LABEL = "The fork’s page threw an error:";
/** The text for a page error row. Kinds are internal (`error`, `rejection`, `render`) and are not shown. */
export function pageErrorText(e) {
  if (e.name === "flood" || /^The page rendered nothing/.test(e.text))
    return e.text;
  return `${PAGE_ERROR_LABEL} ${e.text}`;
}

/** The outcome as a state, a label and one honest sentence. Stopped is neither a pass nor a fail. */
export function forkTestView(test) {
  switch (test.outcome) {
    case "running":
      return {
        state: "running",
        label: "Running",
        note: "The fork is answering the test prompts. Its own page is shown below as it goes.",
      };
    case "passed":
      // Normal completion proves only that answers exist, not that they matched the expectations.
      if (test.isolation === "none")
        return {
          state: "answered",
          label: "Answers recorded · not isolated",
          warn: true,
          note: "The prompts completed. Expected behavior was not checked automatically; compare the answers below.",
        };
      return {
        state: "answered",
        label: "Answers recorded",
        note: "The prompts completed. Expected behavior was not checked automatically; compare the answers below.",
      };
    case "failed":
      return {
        state: "failed",
        label: "Failed",
        note: "A prompt ended with an error or an unexpected stop.",
      };
    case "stopped_at_budget": {
      const budgetLabel = Number.isFinite(test.budgetUsd)
        ? `${budget(test.budgetUsd)} budget`
        : "budget";
      return {
        state: "stopped",
        label: "Stopped · budget",
        note: `Reached the ${budgetLabel} before finishing. Neither a pass nor a fail. Ask Q to run the test again with a higher budget.`,
      };
    }
    case "stopped_at_deadline":
      return {
        state: "stopped",
        label: "Stopped · deadline",
        note: "Ran past the time limit before finishing. Neither a pass nor a fail. Ask Q to run the test again on its own, with fewer or shorter prompts.",
      };
    case "stopped_unknown_usage":
      return {
        state: "stopped",
        label: "Stopped · usage unknown",
        note: "The model route sent no cost data, so the budget couldn’t be checked. Neither a pass nor a fail. Try again later.",
      };
    case "aborted":
      return {
        state: "stopped",
        label: "Stopped",
        note: "Cancelled with the turn. Neither a pass nor a fail.",
      };
    case "error":
      return {
        state: "error",
        label: "Error",
        note: "The fork crashed or never started.",
      };
    case "skipped": {
      const reason = skipReason(test.reason);
      return {
        state: "skipped",
        label: "Skipped",
        note: `${/[.!?]$/.test(reason) ? reason : reason + "."} A skipped test never blocks publishing.`,
      };
    }
    case "unavailable":
      return {
        state: "unavailable",
        label: "Unavailable",
        note:
          isString(test.reason) && test.reason
            ? test.reason
            : "The test could not run here.",
      };
    default:
      return {
        state: "unavailable",
        label: "Unavailable",
        note: "This test result was not recognized.",
      };
  }
}
/** One quiet line on whether the fork could see Q's process: absent when the result does not say (a test that never started). */
export function forkIsolationLine(test) {
  if (test.isolation === "namespace")
    return { state: "namespace", text: "Isolated" };
  if (test.isolation === "none")
    return {
      state: "none",
      text: "Not isolated: the fork could read Q’s credentials",
    };
  return undefined;
}
/** Short, single-paragraph answers show in full; anything longer starts closed so a long test stays scannable. */
export const answerOpensByDefault = (text) =>
  String(text).length <= 240 && String(text).split("\n").length <= 4;
export const answerPreview = (text) => {
  const flat = String(text).replace(/\s+/g, " ").trim();
  return flat.length > 72 ? `${flat.slice(0, 72)}…` : flat;
};
/** "3 requests · $0.0121 (estimated) · 4.2s", or what is not known. */
export function forkTestTotals(test) {
  const parts = [];
  if (Number.isInteger(test.requests))
    parts.push(
      `${test.requests} ${test.requests === 1 ? "request" : "requests"}`,
    );
  if (test.cost && Number.isFinite(test.cost.usd)) {
    const src = test.cost.source;
    const tag =
      src === "estimated"
        ? " (estimated)"
        : src === "mixed"
          ? " (partly estimated)"
          : "";
    parts.push(
      src === "none" && !test.cost.usd
        ? "cost unknown"
        : `${test.cost.complete === false ? "at least " : ""}${usd(test.cost.usd)}${tag}`,
    );
  }
  if (test.missingUsage > 0)
    parts.push(`usage missing for ${test.missingUsage}`);
  const d = formatDuration(test.durationMs);
  if (d) parts.push(d);
  return parts.join(" · ");
}

const disclosureSummary = (label) => {
  const s = document.createElement("summary");
  for (const [c, t] of [
    ["fork-test-chevron", "›"],
    ["", label],
  ]) {
    const n = document.createElement("span");
    n.className = c;
    n.textContent = t;
    s.append(n);
  }
  return s;
};
/** The nested test panel: outcome, prompts, totals, then the fork's own page in a sandboxed frame. `tests` = {hub, frames, support, state(testId), entry(testId)}. */
export function renderForkTest(entry, tests, where = "turn") {
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const test = entry.test,
    view =
      entry.interrupted && test.outcome === "running"
        ? {
            state: "stopped",
            label: "Interrupted",
            note: "The turn ended before the test reported a result. Neither a pass nor a fail.",
          }
        : forkTestView(test),
    glyph = view.warn ? STATES.warn.glyph : STATES[view.state].glyph;
  const disclosure = tests.state(test.testId ?? "x");
  const root = el("section", "fork-test");
  root.dataset.state = view.state;
  root.dataset.where = where;
  if (view.warn) root.dataset.warn = "true";
  root.setAttribute("aria-label", "Fork test");
  const head = el("div", "fork-test-head");
  head.append(el("span", "fork-test-title", "Fork test"));
  const badge = el("span", "fork-test-badge");
  badge.append(
    el("span", "fork-test-glyph", glyph),
    el("span", "", view.label),
  );
  badge.setAttribute("role", "status");
  head.append(badge);
  root.append(head);
  root.append(el("p", "fork-test-note", view.note));
  const iso = view.warn
    ? {
        state: "none",
        text: "Treat this as a smoke test: the fork could read Q’s credentials. Run on Linux to isolate it.",
      }
    : forkIsolationLine(test);
  if (iso) {
    const line = el("p", "fork-test-isolation", iso.text);
    line.dataset.isolation = iso.state;
    root.append(line);
  }
  if (test.error && view.state === "error")
    root.append(el("p", "fork-test-error-line", test.error));
  if (view.state === "error" && test.stderrTail) {
    const d = el("details", "fork-test-stderr");
    d.open = true;
    d.append(disclosureSummary("Fork output"), el("pre", "", test.stderrTail));
    root.append(d);
  }
  const prompts = Array.isArray(test.prompts) ? test.prompts : [];
  if (prompts.length) {
    const list = el("ol", "fork-test-prompts");
    prompts.forEach((p, i) => {
      const full = promptQueueFull(test, p);
      const [pg, pl] =
        entry.interrupted && (p.status === "running" || p.status === "pending")
          ? ["■", "Not finished"]
          : full
            ? ["✕", "Queue full"]
            : (PROMPT_STATUS[p.status] ?? PROMPT_STATUS.not_run);
      const li = el("li", "fork-test-prompt");
      li.dataset.status =
        entry.interrupted && (p.status === "running" || p.status === "pending")
          ? "stopped"
          : p.status;
      const top = el("div", "fork-test-prompt-head");
      top.append(
        el(
          "span",
          "fork-test-prompt-kind",
          p.kind === "smoke" ? "Smoke" : `Prompt ${i + 1}`,
        ),
      );
      const st = el("span", "fork-test-prompt-status");
      st.append(el("span", "fork-test-glyph", pg), el("span", "", pl));
      top.append(st);
      li.append(top);
      li.append(el("div", "fork-test-prompt-text", p.text ?? ""));
      if (p.expect)
        li.append(el("div", "fork-test-expect", `Expected: ${p.expect}`));
      const meta = [];
      const d = formatDuration(p.durationMs);
      if (d && p.status !== "not_run") meta.push(d);
      if (Number.isInteger(p.toolCalls) && p.toolCalls > 0)
        meta.push(
          `${p.toolCalls} tool ${p.toolCalls === 1 ? "call" : "calls"}`,
        );
      if (meta.length)
        li.append(el("div", "fork-test-prompt-meta", meta.join(" · ")));
      if (full)
        li.append(
          el(
            "div",
            "fork-test-error-line",
            "Queue full: too many model requests were waiting in the test, so this prompt could not run. Ask Q to run the test again.",
          ),
        );
      else if (p.errors?.length)
        li.append(
          el(
            "div",
            "fork-test-error-line",
            p.errors.map(plainPromptError).filter(Boolean).join(" · "),
          ),
        );
      if (p.answer) {
        // A short answer is open by default; a long one is closed with a one-line preview. The user's choice wins and survives redraws.
        const a = el("details", "fork-test-answer");
        const chosen = disclosure.answers?.[i];
        a.open =
          chosen === undefined
            ? answerOpensByDefault(p.answer)
            : chosen === true;
        const sum = el("summary", "");
        sum.append(
          el("span", "fork-test-chevron", "›"),
          el("span", "fork-test-answer-label", "Answer"),
          el("span", "fork-test-answer-preview", answerPreview(p.answer)),
        );
        a.append(sum, el("p", "fork-test-answer-text", p.answer));
        a.addEventListener("toggle", () => {
          disclosure.answers ??= {};
          disclosure.answers[i] = a.open;
        });
        li.append(a);
      }
      list.append(li);
    });
    root.append(list);
  }
  const totals = forkTestTotals(test);
  if (totals) root.append(el("p", "fork-test-totals", totals));
  if (entry.relay?.omittedEvents > 0 || entry.omitted > 0)
    root.append(
      el(
        "p",
        "fork-test-detail",
        `${(entry.relay?.omittedEvents ?? 0) + (entry.omitted ?? 0)} fork events were not shown.`,
      ),
    );
  if (entry.clipped > 0)
    root.append(
      el(
        "p",
        "fork-test-detail",
        `${entry.clipped} oversized fork ${entry.clipped === 1 ? "event was" : "events were"} clipped.`,
      ),
    );
  if (entry.errors?.length) {
    const box = el("div", "fork-test-page-errors");
    box.setAttribute("role", "alert");
    box.append(
      el(
        "div",
        "fork-test-page-errors-title",
        "Page errors in the fork’s scene",
      ),
    );
    for (const e of entry.errors)
      box.append(el("div", "fork-test-error-line", pageErrorText(e)));
    root.append(box);
  }
  // The fork's own page. Replay builds it from the recorded chunks and events and never runs the test again.
  if (
    ["skipped", "unavailable", "error"].includes(view.state) &&
    entry.html === undefined
  ) {
    /* nothing to show */
  } else {
    const box = el("div", "fork-test-frame");
    const bar = el("div", "fork-test-frame-bar");
    bar.append(el("span", "fork-test-frame-title", "Fork's scene · read-only"));
    // Without moveBefore a frame reloads on every redraw, and a running test redraws on every event. So while it runs the page waits; once it ends redraws are rare and the replay restores the page.
    const live = view.state === "running" && tests.moves === false;
    const supported =
      tests.support && !!tests.hub && entry.html !== undefined && !live;
    if (supported) {
      const toggle = el(
        "button",
        "fork-test-expand",
        disclosure.expanded ? "Collapse" : "Expand",
      );
      toggle.type = "button";
      toggle.setAttribute(
        "aria-expanded",
        String(disclosure.expanded === true),
      );
      toggle.dataset.control = `fork-test-expand:${test.testId}`;
      toggle.addEventListener("click", () => {
        disclosure.expanded = !disclosure.expanded;
        tests.redraw?.();
      });
      bar.append(toggle);
    }
    box.append(bar);
    if (supported) {
      const slot = el("div", "fork-test-slot");
      slot.dataset.forkFrame = test.testId;
      if (disclosure.expanded) slot.dataset.expanded = "true";
      frameFor(entry, tests);
      box.append(slot);
    } else {
      const why =
        live && tests.support && tests.hub
          ? "This browser cannot keep a live page steady while it updates. The fork’s page appears here when the test ends."
          : !tests.support || !tests.hub
            ? "This viewer cannot show the fork’s page inside Q’s scene. The results above are complete."
            : entry.sceneTooLarge || entry.relay?.sceneOmitted
              ? "The fork’s page was too large to relay. The results above are complete."
              : entry.scenePending
                ? "The fork’s page arrived incomplete: a part of it never reached this view. The results above are complete."
                : view.state === "running"
                  ? "Waiting for the fork’s page…"
                  : "No page was received from the fork. The results above are complete.";
      const fallback = el("p", "fork-test-fallback", why);
      fallback.dataset.fallback = "true";
      box.append(fallback);
    }
    root.append(box);
  }
  if (entry.captured?.length) {
    const d = el("details", "fork-test-captured");
    d.open = disclosure.captured === true;
    d.append(
      disclosureSummary(
        `Captured, not sent · ${entry.captured.length}${entry.capturedMore ? "+" : ""}`,
      ),
      el(
        "p",
        "fork-test-detail",
        `The fork’s page tried to send these. Nothing was forwarded to Agency.${entry.capturedMore ? " More were sent than are listed." : ""}`,
      ),
    );
    const list = el("div", "fork-test-capture-list");
    for (const c of entry.captured) {
      const row = el("div", "fork-test-capture");
      row.append(
        el("span", "fork-test-capture-name", c.name),
        el("code", "", c.text),
      );
      list.append(row);
    }
    d.append(list);
    d.addEventListener("toggle", () => {
      disclosure.captured = d.open;
    });
    root.append(d);
  }
  return root;
}

/** One persistent iframe per test, so redraws do not reload the fork's page. Its srcdoc is set once per scene. */
function frameFor(entry, tests) {
  const id = entry.test.testId;
  let held = tests.frames[id];
  if (!held || held.html !== entry.html) {
    tests.hub.unregister(id);
    held?.iframe.remove();
    const iframe = document.createElement("iframe");
    iframe.className = "fork-test-iframe";
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("title", "The fork's scene (read-only test preview)");
    iframe.setAttribute("loading", "eager");
    iframe.srcdoc = frameDocument(entry.html);
    held = tests.frames[id] = { iframe, html: entry.html };
  }
  held.seen = true;
  tests.hub.register(id, held.iframe, () => entry.events);
  tests.hub.sync(id);
  return held.iframe;
}
/** Before a redraw empties the page: park live frames in a holder so browsers that can move frames keep their state. */
export function parkForkFrames(tests) {
  if (!tests?.holder) return;
  for (const held of Object.values(tests.frames))
    if (held.iframe.isConnected && tests.holder.moveBefore)
      try {
        tests.holder.moveBefore(held.iframe, null);
      } catch {}
  for (const held of Object.values(tests.frames)) held.seen = false;
}
/** After a redraw: put each frame in its slot (moved when the browser can, otherwise reloaded and replayed from the recorded events) and drop frames no longer shown. */
export function mountForkFrames(root, tests) {
  if (!tests) return;
  for (const slot of root.querySelectorAll("[data-fork-frame]")) {
    const held = tests.frames[slot.dataset.forkFrame];
    if (!held) continue;
    if (held.iframe.parentNode === slot) continue;
    if (slot.moveBefore && held.iframe.isConnected)
      try {
        slot.moveBefore(held.iframe, null);
        continue;
      } catch {}
    slot.append(held.iframe);
  }
  for (const [id, held] of Object.entries(tests.frames))
    if (!held.seen) {
      held.iframe.remove();
      tests.hub?.unregister(id);
      delete tests.frames[id];
    }
}
