// Explicit numeric word budgets from the current user prompt; never inferred from retrieved evidence.
export interface WordBudget {
  min: number;
  max: number;
}
export function wordBudget(prompt: string): WordBudget | undefined {
  const matches = [
    ...prompt
      .replace(/```[\s\S]*?```/g, "")
      .matchAll(
        /\b(about|around|approximately|at most|no more than|under|exactly)\s+(\d{1,5})\s+words\b/gi,
      ),
  ];
  const m = matches.at(-1);
  if (!m) return;
  const n = Number(m[2]);
  if (n < 1 || n > 10000) return;
  if (/about|around|approximately/i.test(m[1]))
    return { min: Math.ceil(n * 0.9), max: Math.floor(n * 1.1) };
  return {
    min: m[1].toLowerCase() === "exactly" ? n : 0,
    max: m[1].toLowerCase() === "under" ? n - 1 : n,
  };
}
export function answerWords(text: string): number {
  const visible = text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*\[[^\]]+\]:\s+\S+.*$/gm, "")
    .replace(/[`*_#>|]/g, "");
  return visible
    .trim()
    .split(/\s+/)
    .filter((t) => /[\p{L}\p{N}]/u.test(t)).length;
}
export function fitsBudget(text: string, budget: WordBudget): boolean {
  const n = answerWords(text);
  return n >= budget.min && n <= budget.max;
}
