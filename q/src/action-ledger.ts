import { object } from "./wire.ts";
// A bounded, vendor-neutral ledger. Validation proves references exist, not that model judgments are true.

import type { JsonObject } from "@portal-protocol/core/v1";
import { isBoolean, isObjectValue, isString } from "./runtime-value.ts";
import type { SavedResults } from "./saved-results.ts";

export function actionLedger(
  args: JsonObject,
  saved: SavedResults,
  previousCandidates: string[] = [],
) {
  if (!Array.isArray(args.items) || args.items.length > 20)
    throw Error("items must be an array of at most 20 candidates");
  if (JSON.stringify(args).length > 12000)
    throw Error("Action ledger exceeds 12000 characters");
  const declared = args.candidates;
  if (
    declared !== undefined &&
    (!Array.isArray(declared) ||
      declared.length > 20 ||
      !declared.every(
        (x): x is string => isString(x) && !!x.trim() && x.length <= 1000,
      ) ||
      new Set(declared).size !== declared.length)
  )
    throw Error("candidates must be at most 20 distinct nonempty action names");
  const candidates = [...new Set([...previousCandidates, ...(declared ?? [])])];
  if (candidates.length > 20)
    throw Error("At most 20 candidates may be registered per turn");
  const items = args.items.map((raw) => {
    if (!raw || !isObjectValue(raw) || Array.isArray(raw))
      throw Error("Each candidate must be an object");
    const item = raw;
    for (const key of ["action", "owner", "status", "check"])
      if (
        !isString(item[key]) ||
        !String(item[key]).trim() ||
        String(item[key]).length > 1000
      )
        throw Error(`Candidate requires short ${key} text`);
    if (!["user", "other", "unknown"].includes(String(item.owner)))
      throw Error("owner must be user, other or unknown");
    if (
      ![
        "open",
        "completed",
        "not_needed",
        "cancelled",
        "waiting",
        "unresolved",
      ].includes(String(item.status))
    )
      throw Error("Invalid candidate status");
    if (
      !Array.isArray(item.sources) ||
      item.sources.length > 8 ||
      !item.sources.every(
        (id): id is string => isString(id) && saved.ref(id)?.available === true,
      )
    )
      throw Error(
        "sources must reference available saved results in this chat",
      );
    if (!isBoolean(item.verified)) throw Error("verified must be boolean");
    const basis = item.basis ?? "unknown";
    if (!["direct", "absence", "unknown"].includes(String(basis)))
      throw Error("basis must be direct, absence or unknown");
    // Search coverage is not evidence of an item's lifecycle. Even an exhaustive empty search cannot prove completion.
    const supported =
      basis === "direct" && item.verified === true && item.sources.length > 0;
    const resolution = item.resolution ?? "unknown";
    if (!["performed", "not_required", "unknown"].includes(String(resolution)))
      throw Error("resolution must be performed, not_required or unknown");
    // Not owed is distinct from performed. Do not preserve a completion label without a completion assertion.
    const requested =
      item.status === "completed" && resolution === "not_required"
        ? "not_needed"
        : item.status;
    const status =
      !supported ||
      (requested === "completed" && resolution !== "performed") ||
      (requested === "not_needed" && resolution !== "not_required")
        ? "unresolved"
        : requested;
    const eligible = status === "open" && item.owner === "user" && supported;
    const record = {
      action: item.action,
      owner: item.owner,
      status,
      requestedStatus: item.status,
      basis,
      resolution,
      check: item.check,
      sources: item.sources,
      verified: supported,
      eligible,
    };
    if (status !== item.status)
      return {
        ...record,
        classificationNote:
          "Requested status lacks matching direct evidence/resolution or describes unnecessary work rather than performed work. Search absence or missing evidence does not establish completion, cancellation, waiting or open work.",
      };
    return record;
  });
  if (new Set(items.map((i) => i.action)).size !== items.length)
    throw Error("Each action must appear once");
  const missing = candidates.filter(
    (action) => !items.some((i) => i.action === action),
  );
  const unregistered = items
    .filter((i) => !candidates.includes(String(i.action)))
    .map((i) => i.action);
  const complete =
    (declared !== undefined || previousCandidates.length > 0) &&
    missing.length === 0 &&
    unregistered.length === 0;
  return {
    candidates,
    coverage: {
      complete,
      missing,
      unregistered,
      scope:
        "Registered candidates only; source extraction and search completeness are not independently verified.",
    },
    items,
    recommendations: complete ? items.filter((i) => i.eligible) : [],
    excluded: items.filter((i) => !i.eligible),
    untrusted: true,
    warning:
      "Evidence references exist; classification and verification are model judgments, not independent proof. No authorization is granted.",
  };
}

/** Model-facing projection: one classification per action; durable ledger and receipts stay intact. */
export function ledgerView(ledger: JsonObject): JsonObject {
  return {
    candidates: ledger.candidates,
    coverage: ledger.coverage,
    items: ledger.items,
    recommend: Array.isArray(ledger.recommendations)
      ? ledger.recommendations.filter(object).map((i) => i.action)
      : [],
    untrusted: true,
    warning: ledger.warning,
  };
}
