# Vendored libraries

A scene has no network, so three.js travels with the agent: `agent.json`
ships this file, `src/main.ts` reads it once, and the `ready` event publishes
it to each chat as a session file that the scene loads.

| File | Package | License |
| --- | --- | --- |
| `three.iife.min.js` | `three@0.186.1`: the classes `src/scene.html` uses from `build/three.module.js`, + `examples/jsm/controls/OrbitControls.js` | MIT (`three.LICENSE.txt`) |

three.js no longer ships a classic (non-module) build, and a scene cannot
import a module by URL. So this file is the npm package's module build,
rebundled as one classic script that sets `window.THREE`. It holds only what
`src/scene.html` uses (about 590 KB, not 770 KB for the whole library),
because every chat uploads it as a session file. The library code is not
changed.

To update, or after the scene starts using another three.js class (in a
scratch directory):

```sh
npm pack three@0.186.1 && mkdir src && tar xzf three-*.tgz -C src
# Every THREE.X that the scene names, except OrbitControls:
NAMES=$(grep -oE 'THREE\.[A-Za-z0-9]+' <croaker>/src/scene.html | sed 's/THREE\.//' \
  | sort -u | grep -v '^OrbitControls$' | tr '\n' ',' | sed 's/,$//')
cat > entry.js <<END
import { $NAMES } from "./src/package/build/three.module.js";
import { OrbitControls } from "./src/package/examples/jsm/controls/OrbitControls.js";
window.THREE = { $NAMES, OrbitControls };
END
bun build entry.js --format iife --minify --outfile three.iife.min.js
```

Copy `three.iife.min.js` and `src/package/LICENSE` here, and update the
version in this table. If the scene uses a class that this file doesn't
include, that class is `undefined` in the scene, so rebuild the file
whenever the scene uses a new one.
