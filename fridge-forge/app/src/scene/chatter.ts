// The speech bubble is for chatter, not recipes. Recipes go in the
// cookbook, so if the agent's reply carries a full recipe anyway, keep only
// the chatty opening: everything before the first heading, list, rule or
// labelled section, capped at a few sentences.

const STRUCTURE =
  /^\s*(#{1,6}\s|[-*•+]\s|\d+[.)]\s|([-*_])\s*(\2\s*){2,}$|\|.*\||\*\*[^*\n]{1,40}:?\*\*:?\s*$)/;
const MAX = 200;

/** A line cut to fit her bubble, and whether it was cut. */
export type Chatter = { text: string; trimmed: boolean };

export function chatterOf(text: string): Chatter {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  let trimmed = false;
  for (const line of lines) {
    if (STRUCTURE.test(line)) {
      trimmed = true;
      break;
    }
    kept.push(line);
  }
  let out = kept.join("\n").trim();
  if (out.length > MAX) {
    // cut at the last sentence end before the cap
    const cut = out.slice(0, MAX);
    const end = Math.max(
      cut.lastIndexOf(". "),
      cut.lastIndexOf("! "),
      cut.lastIndexOf("? "),
      cut.lastIndexOf(".\n"),
    );
    out = (
      end > 80 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "") + "…"
    ).trim();
    trimmed = true;
  }
  return { text: out, trimmed };
}
