import {
  depthScale,
  REF_HEIGHT,
  STATIONS,
  WALKABLE,
  WAYPOINTS,
} from "./stations";
import type { ChefDirectorState } from "./useChefDirector";

/** Dev-only geometry overlay: floor, stations, waypoints, feet anchor and depth. */
export default function DebugOverlay({
  scale,
  state,
}: {
  scale: number;
  state: ChefDirectorState;
}) {
  const S = (v: number) => v * scale;
  const size = REF_HEIGHT * depthScale(state.y) * scale;
  return (
    <svg className="kitchen__debug" aria-hidden="true">
      <polygon
        points={WALKABLE.map((p) => `${S(p.x)},${S(p.y)}`).join(" ")}
        fill="rgba(80,200,255,0.12)"
        stroke="rgba(80,200,255,0.9)"
        strokeWidth={1.5}
        strokeDasharray="6 4"
      />
      {WAYPOINTS.map((p, i) => (
        <circle
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders
          key={i}
          cx={S(p.x)}
          cy={S(p.y)}
          r={4}
          fill="rgba(255,255,255,0.7)"
        />
      ))}
      {Object.values(STATIONS).map((s) => (
        <g key={s.id}>
          <circle
            cx={S(s.x)}
            cy={S(s.y)}
            r={7}
            fill="rgba(255,200,0,0.9)"
            stroke="#000"
          />
          <line
            x1={S(s.x)}
            y1={S(s.y)}
            x2={S(s.x) + (s.facing === "right" ? 18 : -18)}
            y2={S(s.y)}
            stroke="#000"
            strokeWidth={2}
          />
          <text
            x={S(s.x) + 10}
            y={S(s.y) - 10}
            fill="#fff"
            stroke="#000"
            strokeWidth={3}
            paintOrder="stroke"
          >
            {s.label}
          </text>
        </g>
      ))}
      {/* her artboard box and the feet anchor */}
      <rect
        x={S(state.x) - size / 2}
        y={S(state.y) - size}
        width={size}
        height={size}
        fill="none"
        stroke="rgba(255,0,255,0.6)"
      />
      <line
        x1={S(state.x) - 10}
        y1={S(state.y)}
        x2={S(state.x) + 10}
        y2={S(state.y)}
        stroke="#f0f"
        strokeWidth={2}
      />
      <line
        x1={S(state.x)}
        y1={S(state.y) - 10}
        x2={S(state.x)}
        y2={S(state.y) + 10}
        stroke="#f0f"
        strokeWidth={2}
      />
      <text
        x={S(state.x) + 12}
        y={S(state.y) + 16}
        fill="#fff"
        stroke="#000"
        strokeWidth={3}
        paintOrder="stroke"
      >
        ({Math.round(state.x)}, {Math.round(state.y)}) depth{" "}
        {depthScale(state.y).toFixed(3)}
      </text>
    </svg>
  );
}
