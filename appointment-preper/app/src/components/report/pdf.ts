// A tiny text PDF writer (Helvetica, US Letter) — enough for a clean,
// printable prep sheet without bundling a PDF library. Output is handed to
// scene.saveFile, which accepts application/pdf.

export type Block =
  | { kind: "title"; text: string }
  | { kind: "subtitle"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "para"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "bullet"; text: string }
  | { kind: "check"; text: string } // empty tick box, for questions to ask
  | { kind: "kv"; key: string; text: string }
  | { kind: "space" };

const W = 612,
  H = 792,
  M = 54;
const STYLE = {
  title: { font: "F2", size: 22, lead: 28 },
  subtitle: { font: "F1", size: 12, lead: 17 },
  heading: { font: "F2", size: 14, lead: 20 },
  para: { font: "F1", size: 11.5, lead: 16 },
  strong: { font: "F2", size: 12, lead: 17 },
  bullet: { font: "F1", size: 11.5, lead: 16 },
  check: { font: "F1", size: 11.5, lead: 18 },
  kv: { font: "F1", size: 11.5, lead: 16 },
} as const;

/** Characters outside Latin-1 that WinAnsiEncoding (cp1252) still has, by
 * their byte there. */
const CP1252 = new Map([
  ["€", 0x80],
  ["‚", 0x82],
  ["ƒ", 0x83],
  ["„", 0x84],
  ["†", 0x86],
  ["‡", 0x87],
  ["ˆ", 0x88],
  ["‰", 0x89],
  ["Š", 0x8a],
  ["‹", 0x8b],
  ["Œ", 0x8c],
  ["Ž", 0x8e],
  ["•", 0x95],
  ["–", 0x96],
  ["—", 0x97],
  ["˜", 0x98],
  ["™", 0x99],
  ["š", 0x9a],
  ["›", 0x9b],
  ["œ", 0x9c],
  ["ž", 0x9e],
  ["Ÿ", 0x9f],
]);

/** Stand-ins for characters the PDF's fonts lack, so a dose or a question
 * keeps its meaning: Greek mu becomes the micro sign (25 μg → 25 µg). */
const LOOKALIKE = new Map([
  ["μ", "µ"],
  ["≥", ">="],
  ["≤", "<="],
  ["≠", "!="],
  ["≈", "~"],
  ["→", "->"],
  ["←", "<-"],
  ["−", "-"],
  ["‐", "-"],
  ["‑", "-"],
  ["…", "..."],
  ["✓", "v"],
  ["✔", "v"],
  ["Ł", "L"],
  ["ł", "l"],
  ["Đ", "D"],
  ["đ", "d"],
  ["ı", "i"],
]);

/** One character as WinAnsi PDF string bytes: ASCII as is (escaped where
 * PDF needs it), Latin-1 and cp1252 as octal escapes. Accented letters
 * outside both lose the accent; anything else becomes "?". */
function encChar(c: string): string {
  const code = c.codePointAt(0) ?? 0;
  if (c === "\\" || c === "(" || c === ")") return `\\${c}`;
  if (code >= 0x20 && code <= 0x7e) return c;
  if (c === "‘" || c === "’") return "'";
  if (c === "“" || c === "”") return '"';
  const cp = CP1252.get(c);
  if (cp !== undefined) return `\\${cp.toString(8)}`;
  if (code >= 0xa0 && code <= 0xff) return `\\${code.toString(8)}`;
  const like = LOOKALIKE.get(c);
  if (like !== undefined) return [...like].map(encChar).join("");
  const bare = c.normalize("NFD").replace(/\p{M}/gu, "");
  if (bare !== c && bare.length > 0) return [...bare].map(encChar).join("");
  return "?";
}

/** WinAnsi-safe text for a PDF string: every byte ASCII, so the stream's
 * length is its byte length. */
function enc(s: string): string {
  return [...s].map(encChar).join("");
}

/** Approximate Helvetica widths: good enough to wrap without overflow. */
function width(s: string, size: number, bold: boolean) {
  let w = 0;
  for (const c of s)
    w += /[il.,:;'|!]/.test(c)
      ? 0.25
      : /[mwMW]/.test(c)
        ? 0.85
        : /[A-Z]/.test(c)
          ? 0.68
          : c === " "
            ? 0.28
            : 0.53;
  return w * size * (bold ? 1.06 : 1);
}

/** `word` cut into pieces no wider than `max` (one character at least). */
function pieces(
  word: string,
  max: number,
  size: number,
  bold: boolean,
): string[] {
  if (width(word, size, bold) <= max) return [word];
  const out: string[] = [];
  let piece = "";
  for (const c of word) {
    if (piece && width(piece + c, size, bold) > max) {
      out.push(piece);
      piece = c;
    } else piece += c;
  }
  if (piece) out.push(piece);
  return out;
}

function wrap(
  text: string,
  max: number,
  size: number,
  bold: boolean,
): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const whole of para.split(/\s+/)) {
      // A word wider than a line (a long link) is split into pieces that fit.
      for (const word of pieces(whole, max, size, bold)) {
        const next = line ? `${line} ${word}` : word;
        if (width(next, size, bold) > max && line) {
          out.push(line);
          line = word;
        } else line = next;
      }
    }
    out.push(line);
  }
  return out;
}

export function buildPdf(blocks: Block[], footer: string): Uint8Array {
  const pages: string[] = [];
  let ops: string[] = [];
  let y = H - M;
  const newPage = () => {
    if (ops.length) pages.push(ops.join("\n"));
    ops = [];
    y = H - M;
  };
  const text = (
    font: string,
    size: number,
    x: number,
    yy: number,
    s: string,
    gray = 0.12,
  ) =>
    ops.push(
      `BT /${font} ${size} Tf ${gray} g ${x.toFixed(1)} ${yy.toFixed(1)} Td (${enc(s)}) Tj ET`,
    );
  const need = (h: number) => {
    if (y - h < M + 24) newPage();
  };

  // sage band at top of the first page
  ops.push("0.243 0.416 0.325 rg 0 772 612 20 re f");

  for (const b of blocks) {
    if (b.kind === "space") {
      y -= 8;
      continue;
    }
    const st = STYLE[b.kind];
    const bold = st.font === "F2";
    if (b.kind === "heading") {
      need(st.lead * 2 + 10);
      y -= 10;
      text("F2", st.size, M, y - st.size, b.text, 0.15);
      y -= st.lead;
      ops.push(`0.8 0.78 0.74 RG 0.8 w ${M} ${y + 4} m ${W - M} ${y + 4} l S`);
      y -= 4;
      continue;
    }
    const indent = b.kind === "bullet" || b.kind === "check" ? 18 : 0;
    const label = b.kind === "kv" ? `${b.key}: ` : "";
    const labelW = label ? width(label, st.size, true) : 0;
    const lines = wrap(b.text, W - 2 * M - indent - labelW, st.size, bold);
    lines.forEach((ln, i) => {
      need(st.lead);
      const base = y - st.size;
      if (i === 0) {
        if (b.kind === "bullet") text("F1", st.size, M + 4, base, "•");
        if (b.kind === "check")
          ops.push(`0.3 0.3 0.3 RG 1 w ${M + 1} ${base - 1} 10 10 re S`);
        if (label) text("F2", st.size, M, base, label);
      }
      text(
        st.font,
        st.size,
        M + indent + labelW,
        base,
        ln,
        b.kind === "subtitle" ? 0.3 : 0.12,
      );
      y -= st.lead;
    });
  }
  pages.push(ops.join("\n"));

  // assemble objects
  const objs: string[] = [];
  const add = (s: string) => objs.push(s) - 1 + 1; // returns 1-based id
  const catalog = add(""); // placeholder 1
  const pagesId = add(""); // placeholder 2
  const f1 = add(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  );
  const f2 = add(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  );
  const kids: number[] = [];
  pages.forEach((content, i) => {
    const foot = `BT /F1 9 Tf 0.4 g ${M} 30 Td (${enc(footer)}) Tj ET BT /F1 9 Tf 0.4 g ${W - M - 60} 30 Td (${enc(`Page ${i + 1} of ${pages.length}`)}) Tj ET`;
    const stream = `${content}\n${foot}`;
    const cid = add(
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
    kids.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${cid} 0 R >>`,
      ),
    );
  });
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objs[pagesId - 1] =
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets)
    out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  // Every char is ASCII (non-ASCII was escaped), so length == byte length.
  return new TextEncoder().encode(out);
}
