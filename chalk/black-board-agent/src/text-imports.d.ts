// `import x from "./FILE.md" with { type: "text" }` gives the file as a string;
// Bun inlines it into the bundle.
declare module "*.md" {
  const text: string;
  export default text;
}
