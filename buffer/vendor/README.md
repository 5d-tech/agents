# Vendored libraries

A scene has no network, so CodeMirror travels with the agent: `agent.json`
ships `codemirror.iife.min.js`, `src/main.ts` reads it once, and the `ready`
event publishes it to each chat as a session file that the scene loads.

| File | Packages | License |
| --- | --- | --- |
| `codemirror.iife.min.js` | `@codemirror/state@6.7.6`, `@codemirror/view@6.43.15`, `@codemirror/collab@6.1.1`, `@codemirror/commands@6.11.1`, `@codemirror/language@6.13.1`, `@codemirror/lang-markdown@6.5.2`, `@replit/codemirror-vim@6.4.0`, and what they depend on (`@lezer/*`, `style-mod`, `w3c-keyname`, `crelt`) | MIT, every one |

`entry.js` names what the scene uses and sets `window.CM`. The server side
(`src/doc.ts`) imports `@codemirror/state` from npm; keep its version in
`package.json` the same as here, so both sides read change sets alike.

To update, or after the scene starts using another CodeMirror export (in a
scratch directory, with `entry.js` copied there):

```sh
npm init -y
npm install @replit/codemirror-vim@6.4.0 @codemirror/state@6.7.6 @codemirror/view@6.43.15 @codemirror/collab@6.1.1 \
  @codemirror/commands@6.11.1 @codemirror/language@6.13.1 @codemirror/lang-markdown@6.5.2
bun build entry.js --format iife --minify --outfile codemirror.iife.min.js
```

Copy `codemirror.iife.min.js` here and update the versions in this table and the bundled notices in `LICENSE.txt`.
If the scene uses an export that `entry.js` does not name, it is
`undefined` in the scene.
