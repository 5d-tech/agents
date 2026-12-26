// Bun embeds the editable system prompt in the built server.
declare module "*.md" {
  const content: string;
  export default content;
}

declare module "*.template" {
  const content: string;
  export default content;
}
declare module "*.js" {
  const content: string;
  export default content;
}
