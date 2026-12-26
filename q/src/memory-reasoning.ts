/** Memory requests default to reasoning effort "low". Q_MEMORY_REASONING=default sends no reasoning field (the model's own setting);
 * off disables reasoning. Evidence (offline bench, Nov 30, 2026, Haiku 5.5, same captured payloads): low committed 12/12 chained
 * groups and 8/8 first summaries; default committed 10/12 and 7/8 (two chained failures were the 6,000-token output cap, hit by hidden
 * reasoning), at 15.2 s against 19.6 s mean latency. Reasoning off kept 1 of 4 summaries in pilot-6 (build 11) and stays opt-in.
 * A model that cannot run without reasoning (Sonnet 5.5 answers HTTP 400) is retried once without the field.
 * Shared by the server and the comparison runner so both send the same body. */
export function memoryReasoningFrom(
  env: Record<string, string | undefined>,
): "off" | "low" | undefined {
  const raw = env.Q_MEMORY_REASONING;
  const value = raw?.trim().toLowerCase();
  if (value === "off") return "off";
  if (value === "default") return undefined;
  if (value && value !== "low" && !warned.has(value)) {
    warned.add(value);
    console.error(
      `Q_MEMORY_REASONING=${JSON.stringify(raw)} is not one of low, default or off; using low.`,
    );
  }
  return "low";
}
const warned = new Set<string>();
