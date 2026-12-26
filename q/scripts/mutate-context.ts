// Prove the new regressions detect unstable projections, discarded receipts and eager result copies.
import { readFile, writeFile } from "node:fs/promises";

const mutations = [
  {
    file: "src/model-results.ts",
    find: "const { result, ...message } = source;",
    replace:
      'const { result, ...message } = source; if (message.role === "tool" && message.content) message.content = boundedResult(message.content, Math.floor(120000 / messages.length));',
    tests: ["tests/model-results.test.ts"],
  },
  {
    file: "src/model-results.ts",
    find: '"calls",',
    replace: "",
    tests: ["tests/model-results.test.ts"],
  },
  {
    file: "src/saved-results.ts",
    find: "const ref = this.add(id, source, text);",
    replace:
      "return this.add(id, source, text);\n  const ref = this.add(id, source, text);",
    tests: ["tests/lazy-memory.test.ts", "tests/saved-results.test.ts"],
  },
];
for (const [i, m] of mutations.entries()) {
  const original = await readFile(m.file, "utf8");
  if (!original.includes(m.find)) throw Error("Mutation anchor missing");
  try {
    await writeFile(m.file, original.replace(m.find, m.replace));
    const child = Bun.spawn([process.execPath, "test", ...m.tests], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const stderr = new Response(child.stderr).text();
    const stdout = new Response(child.stdout).text();
    const code = await child.exited;
    const diagnostic = (await stdout) + (await stderr);
    if (code === 0 || !diagnostic.includes("(fail)"))
      throw Error(
        "Mutation survived or did not reach assertions: " + diagnostic,
      );
    console.log(`Mutation ${i + 1} rejected by assertions.`);
  } finally {
    await writeFile(m.file, original);
  }
}
