// The component's CSS. Each piece lives in its own shadow root, so none of it
// reaches the scene's page and the page's CSS doesn't reach it.

/** The board: the stage (its color is the host's), the ink canvas, and the
 * cursor (as in Blackboard). On a clear surface the cursor shows only while
 * the pen works, so it doesn't sit over the page. */
export const BOARD_CSS = `
.stage{position:absolute;inset:0}
.stage.clear .cursor{opacity:0;transition:opacity .25s}
.stage.clear.drawing .cursor{opacity:1}
canvas{position:absolute;inset:0;display:block}
.cursor{position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;will-change:transform;--pen:#f2f2f2;z-index:2}
.cursor .ring{position:absolute;left:-11px;top:-11px;width:22px;height:22px;border-radius:50%;border:2px solid #ffffffd0;box-shadow:0 0 6px #0008;transition:transform .12s ease,border-color .2s}
.cursor .tip{position:absolute;left:-3.5px;top:-3.5px;width:7px;height:7px;border-radius:50%;background:var(--pen);box-shadow:0 0 0 1px #0009}
.cursor.down .ring{transform:scale(.62);border-color:#ffffffa0}
.cursor.thinking .ring{animation:think 1.1s ease-in-out infinite}
.cursor.paused .ring{border-style:dashed;border-color:#ffffff80}
@keyframes think{0%,100%{transform:scale(1);opacity:.95}50%{transform:scale(1.35);opacity:.55}}
`;

/** The overlay: a frame over the page, in three sizes, with its own controls. */
export const OVERLAY_CSS = `
.layer{position:fixed;inset:0;z-index:2147483000;pointer-events:none;font:13px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#e8e8e8}
.layer[hidden]{display:none}
.backdrop{position:absolute;inset:0;background:#0009;opacity:0;transition:opacity .2s;pointer-events:none}
.frame{position:absolute;display:flex;flex-direction:column;background:#0b0b0c;border:1px solid #ffffff24;border-radius:12px;box-shadow:0 12px 40px #000a;overflow:hidden;pointer-events:auto}
.bar{display:flex;align-items:center;gap:2px;padding:4px 6px;background:#141416;border-bottom:1px solid #ffffff14}
.title{flex:1;padding:0 4px;color:#ffffffa0;font-size:12px;letter-spacing:.02em;user-select:none}
button{display:inline-grid;place-items:center;width:28px;height:26px;padding:0;margin:0;border:0;border-radius:6px;background:transparent;color:#ffffffb0;font:inherit;cursor:pointer}
button:hover{background:#ffffff14;color:#fff}
button:focus-visible{outline:2px solid #4fc3f7;outline-offset:1px}
button[aria-pressed="true"]{background:#ffffff1f;color:#fff}
button svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.info-btn{font:italic 600 14px/1 Georgia,serif}
.body{position:relative;flex:1;min-height:0}
.info{position:absolute;right:8px;top:40px;width:min(300px,calc(100% - 16px));padding:10px 12px;background:#18181bf2;border:1px solid #333;border-radius:10px;z-index:3;font-size:12px;color:#d6d6d6}
.info[hidden]{display:none}
.info p{margin:4px 0 8px;color:#9a9a9a}
.info dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:4px 10px}
.info dt{color:#ffd23f;white-space:nowrap}
.info dd{margin:0}

.layer[data-size="small"] .frame{bottom:16px;width:clamp(280px,34vw,560px)}
.layer[data-size="small"][data-at="right"] .frame{right:16px}
.layer[data-size="small"][data-at="left"] .frame{left:16px}
.layer[data-size="small"][data-at="center"] .frame{left:50%;transform:translateX(-50%)}
.layer[data-size="small"] .body{flex:none;aspect-ratio:16/9}

.layer[data-size="large"] .backdrop{opacity:1;pointer-events:auto}
.layer[data-size="large"] .frame{inset:max(16px,4vh) max(16px,4vw)}

.layer[data-size="full"] .frame{inset:0;border:0;border-radius:0;box-shadow:none}

.hide{display:none}
.layer.clear .backdrop,.layer.clear .bar,.layer.clear .info{display:none!important}
.layer.clear .frame{inset:0!important;width:auto!important;transform:none!important;border:0!important;border-radius:0!important;box-shadow:none!important;background:transparent!important;pointer-events:none!important}
.layer.clear .body{flex:1!important;aspect-ratio:auto!important}
.layer.clear .hide{display:grid;position:absolute;right:10px;bottom:10px;width:26px;height:26px;border-radius:50%;background:#000a;color:#fff;box-shadow:0 1px 4px #0006;pointer-events:auto;opacity:.6}
.layer.clear .hide:hover,.layer.clear .hide:focus-visible{opacity:1;background:#000c}

@media (max-width:600px){
  .layer[data-size="small"][data-at] .frame{left:8px;right:8px;bottom:8px;width:auto;transform:none}
  .layer[data-size="large"] .backdrop{opacity:0}
  .layer[data-size="large"] .frame{inset:0;border:0;border-radius:0}
  .size-large{display:none}
}
@media (prefers-reduced-motion:reduce){.backdrop{transition:none}}
`;

/** Inline declarations that the page's own CSS can't override. */
export function important(props: Record<string, string>): string {
  return Object.entries(props)
    .map(([k, v]) => `${k}:${v}!important`)
    .join(";");
}
