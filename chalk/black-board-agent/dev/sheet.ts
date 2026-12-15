// A contact sheet of eval pictures, for looking at many at once.
//   bun dev/sheet.ts <out.png> <cols> <img.png ...>
import { launchChrome } from "@agency/chalk/dev/chrome";

const [out, cols, ...imgs] = process.argv.slice(2);
if (!out || !cols || !imgs.length)
  throw new Error("usage: bun dev/sheet.ts <out.png> <cols> <img.png ...>");
const cells = imgs
  .map(
    (p) =>
      `<figure><img src="${encodeURI(`file://${p.startsWith("/") ? p : `${process.cwd()}/${p}`}`)}"><figcaption>${p.split("/").slice(-2).join("/")}</figcaption></figure>`,
  )
  .join("");
const html = `<body style="background:#222;color:#ccc;font:12px sans-serif;margin:0;display:grid;grid-template-columns:repeat(${cols},480px);gap:4px">${cells}<style>figure{margin:0}img{width:480px;display:block}</style>`;
const page = await (await launchChrome()).newPage({
  viewport: { width: 490 * Number(cols), height: 300 },
});
await Bun.write(`${out}.html`, html);
await page.goto(`file://${out}.html`);
await page.waitForTimeout(300);
await page.screenshot({ path: out, fullPage: true });
await page.context().browser()?.close();
