// Check the fork's identity and summary before running the full review.
// The axe packer enforces the summary cap at publish time. Drafts can exceed it.

import {
  isSemVer,
  MANIFEST_LIMITS,
  summaryLengthError,
} from "@axe-protocol/core";
import { invalidAgentNameReason } from "@axe-protocol/core/refs";
import { isJsonObject, type JsonValue } from "@portal-protocol/core/v1";
import { isString } from "./runtime-value.ts";

/** The slug a fork gets before the user names it (`<name>-<8 hex>` from `start`, e.g. `unnamed-fork-708dbd98`). */
const GENERATED_SLUG = /^unnamed-fork-[0-9a-f]{8}$/;
export const isPlaceholderSlug = (slug: JsonValue | undefined) =>
  isString(slug) && GENERATED_SLUG.test(slug);

/** What Agency would refuse in this manifest, in plain words naming the field; empty when nothing known is wrong. */
export function publishManifestIssues(
  manifest: JsonValue | undefined,
): string[] {
  const issues: string[] = [];
  const m = isJsonObject(manifest) ? manifest : {};
  const about = isJsonObject(m.about) ? m.about : undefined;
  const summaryIssue = summaryLengthError(
    isString(about?.summary) ? about.summary : undefined,
  );
  if (summaryIssue)
    issues.push(
      `agent.json: ${summaryIssue}. Shorten it with an edit, then review again.`,
    );
  if (isString(m.name)) {
    const reason = invalidAgentNameReason(m.name);
    if (reason) issues.push(`agent.json: name ${reason}`);
    if (isPlaceholderSlug(m.name))
      issues.push(
        `agent.json: name "${m.name}" is a placeholder, not a name the user chose. Ask the user for the slug, then configure it.`,
      );
  }
  if (isString(m.version) && !isSemVer(m.version))
    issues.push(
      `agent.json: version "${m.version}" is not SemVer (for example 0.1.0).`,
    );
  if (
    isString(m.displayName) &&
    m.displayName.trim().length > MANIFEST_LIMITS.maxDisplayNameLength
  )
    issues.push(
      `agent.json: displayName must be ${MANIFEST_LIMITS.maxDisplayNameLength} characters or fewer.`,
    );
  return issues;
}
