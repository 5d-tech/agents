// Lets a style object set CSS custom properties (`--name`), which React
// passes through to the element, without a cast at each use.

import "react";

declare module "react" {
  interface CSSProperties {
    [name: `--${string}`]: string | number | undefined;
  }
}
