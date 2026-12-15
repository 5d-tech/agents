// The illustration library. One consistent, muted style: a soft circle
// backdrop, flat shapes, a single dark outline weight. Everything is inline
// SVG (scenes cannot load remote images) and reused by the scene and the report.
import type { ReactElement } from "react";
import type { IllustrationName } from "../../contract";

const C = {
  ink: "#3b4650",
  backdrop: "#e7ece6",
  sage: "#7fa58e",
  sageDark: "#4f7a63",
  sand: "#e8dcc2",
  sandDark: "#cdb991",
  paper: "#fbfaf7",
  sky: "#a9c2d3",
  rose: "#d9a79c",
  amber: "#e2b866",
};
const line = {
  stroke: C.ink,
  strokeWidth: 3,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

const ART = {
  "pill-bottle": (
    <g>
      <rect
        x="40"
        y="38"
        width="40"
        height="52"
        rx="7"
        fill={C.amber}
        {...line}
      />
      <rect
        x="36"
        y="26"
        width="48"
        height="14"
        rx="4"
        fill={C.paper}
        {...line}
      />
      <rect
        x="46"
        y="52"
        width="28"
        height="22"
        rx="3"
        fill={C.paper}
        {...line}
        strokeWidth={2.5}
      />
      <path d="M52 60h16M52 66h10" {...line} strokeWidth={2.5} />
      <rect
        x="82"
        y="72"
        width="20"
        height="10"
        rx="5"
        fill={C.sage}
        {...line}
        transform="rotate(-25 92 77)"
      />
    </g>
  ),
  "med-list": (
    <g>
      <rect
        x="32"
        y="22"
        width="56"
        height="76"
        rx="6"
        fill={C.paper}
        {...line}
      />
      <rect
        x="46"
        y="16"
        width="28"
        height="12"
        rx="4"
        fill={C.sand}
        {...line}
      />
      {[42, 58, 74].map((y) => (
        <g key={y}>
          <circle cx="44" cy={y} r="4.5" fill={C.sage} />
          <path d={`M54 ${y}h24`} {...line} />
        </g>
      ))}
    </g>
  ),
  "id-card": (
    <g>
      <rect
        x="20"
        y="34"
        width="80"
        height="54"
        rx="7"
        fill={C.paper}
        {...line}
      />
      <rect x="20" y="34" width="80" height="12" rx="6" fill={C.sky} />
      <rect x="20" y="34" width="80" height="54" rx="7" fill="none" {...line} />
      <circle cx="42" cy="64" r="9" fill={C.sand} {...line} strokeWidth={2.5} />
      <path
        d="M31 80c2-6 6-8 11-8s9 2 11 8"
        fill={C.sand}
        {...line}
        strokeWidth={2.5}
      />
      <path d="M62 60h26M62 70h18" {...line} />
    </g>
  ),
  fasting: (
    <g>
      <circle cx="54" cy="64" r="28" fill={C.paper} {...line} />
      <circle
        cx="54"
        cy="64"
        r="18"
        fill="none"
        stroke={C.sandDark}
        strokeWidth={3}
      />
      <path d="M18 40v18M14 40v10M22 40v10M18 58v28" {...line} />
      <circle cx="92" cy="40" r="15" fill={C.paper} {...line} />
      <path d="M92 32v8l6 4" {...line} />
      <path
        d="M34 92l40-56"
        stroke={C.ink}
        strokeWidth={4}
        strokeLinecap="round"
        opacity="0.85"
      />
    </g>
  ),
  water: (
    <g>
      <path d="M40 28h40l-6 64H46z" fill={C.paper} {...line} />
      <path d="M43 52h34l-4 37H47z" fill={C.sky} />
      <path d="M40 28h40l-6 64H46z" fill="none" {...line} />
      <path
        d="M58 64c4 0 6-3 6-6"
        stroke={C.paper}
        strokeWidth={3}
        strokeLinecap="round"
        fill="none"
      />
    </g>
  ),
  clothing: (
    <g>
      <path
        d="M44 24l-22 12 8 18 10-5v45h40V49l10 5 8-18-22-12c-2 7-8 11-16 11s-14-4-16-11z"
        fill={C.sage}
        {...line}
      />
      <path
        d="M48 66h24"
        stroke={C.paper}
        strokeWidth={3}
        strokeLinecap="round"
      />
    </g>
  ),
  clock: (
    <g>
      <circle cx="60" cy="62" r="34" fill={C.paper} {...line} />
      {[0, 90, 180, 270].map((a) => (
        <path key={a} d="M60 32v6" {...line} transform={`rotate(${a} 60 62)`} />
      ))}
      <path d="M60 62V44M60 62l12 8" {...line} strokeWidth={4} />
      <circle cx="60" cy="62" r="3.5" fill={C.ink} />
      <path d="M36 26l-10 8M84 26l10 8" {...line} />
    </g>
  ),
  companion: (
    <g>
      <circle cx="44" cy="44" r="13" fill={C.sand} {...line} />
      <path d="M22 96c0-16 10-26 22-26s22 10 22 26z" fill={C.sky} {...line} />
      <circle cx="78" cy="48" r="12" fill={C.sand} {...line} />
      <path d="M58 96c0-14 9-23 20-23s20 9 20 23z" fill={C.sage} {...line} />
    </g>
  ),
  notebook: (
    <g>
      <rect
        x="30"
        y="22"
        width="56"
        height="76"
        rx="6"
        fill={C.paper}
        {...line}
      />
      <path d="M30 22h10v76H30" fill={C.sage} {...line} />
      <path d="M50 42h26M50 54h26M50 66h18" {...line} />
      <path
        d="M92 40l6 6-26 26-9 3 3-9z"
        fill={C.amber}
        {...line}
        strokeWidth={2.5}
      />
    </g>
  ),
  glasses: (
    <g>
      <circle cx="40" cy="64" r="16" fill={C.paper} {...line} />
      <circle cx="80" cy="64" r="16" fill={C.paper} {...line} />
      <path d="M56 62c3-3 5-3 8 0M24 60L16 46M96 60l8-14" {...line} />
      <path
        d="M34 58c2-3 5-4 8-4M74 58c2-3 5-4 8-4"
        stroke={C.sky}
        strokeWidth={3}
        strokeLinecap="round"
        fill="none"
      />
    </g>
  ),
  phone: (
    <g>
      <rect x="40" y="18" width="40" height="84" rx="8" fill={C.ink} />
      <rect x="44" y="26" width="32" height="64" rx="3" fill={C.paper} />
      <path
        d="M50 38h20M50 48h20M50 58h14"
        stroke={C.sageDark}
        strokeWidth={3}
        strokeLinecap="round"
      />
      <circle cx="60" cy="96" r="2.5" fill={C.paper} />
    </g>
  ),
  calendar: (
    <g>
      <rect
        x="24"
        y="30"
        width="72"
        height="64"
        rx="8"
        fill={C.paper}
        {...line}
      />
      <path d="M24 46h72" {...line} />
      <rect x="24" y="30" width="72" height="16" rx="8" fill={C.sage} />
      <rect x="24" y="30" width="72" height="64" rx="8" fill="none" {...line} />
      <path d="M42 24v12M78 24v12" {...line} />
      <rect
        x="66"
        y="64"
        width="16"
        height="14"
        rx="3"
        fill={C.amber}
        {...line}
        strokeWidth={2.5}
      />
      {[38, 54].map((x) => (
        <rect
          key={x}
          x={x}
          y="64"
          width="10"
          height="10"
          rx="2"
          fill={C.backdrop}
        />
      ))}
    </g>
  ),
  thermometer: (
    <g>
      <rect
        x="52"
        y="20"
        width="16"
        height="64"
        rx="8"
        fill={C.paper}
        {...line}
      />
      <circle cx="60" cy="88" r="13" fill={C.rose} {...line} />
      <rect x="57" y="46" width="6" height="40" rx="3" fill={C.rose} />
      <path d="M72 34h8M72 46h8M72 58h8" {...line} />
    </g>
  ),
  car: (
    <g>
      <path d="M22 76V62l10-18h56l10 18v14z" fill={C.sky} {...line} />
      <path
        d="M38 46l-6 14h56l-6-14z"
        fill={C.paper}
        {...line}
        strokeWidth={2.5}
      />
      <circle cx="40" cy="80" r="9" fill={C.ink} />
      <circle cx="80" cy="80" r="9" fill={C.ink} />
      <circle cx="40" cy="80" r="3.5" fill={C.paper} />
      <circle cx="80" cy="80" r="3.5" fill={C.paper} />
    </g>
  ),
  stethoscope: (
    <g>
      <path d="M38 22v22c0 14 8 22 18 22s18-8 18-22V22" fill="none" {...line} />
      <path d="M56 66v10c0 12 8 18 18 18s14-6 14-14v-8" fill="none" {...line} />
      <circle cx="88" cy="64" r="10" fill={C.sage} {...line} />
      <circle cx="88" cy="64" r="4" fill={C.paper} />
      <circle cx="38" cy="22" r="4" fill={C.ink} />
      <circle cx="74" cy="22" r="4" fill={C.ink} />
    </g>
  ),
} satisfies Record<IllustrationName, ReactElement>;

export const ILLUSTRATION_NAMES: readonly IllustrationName[] = [
  "pill-bottle",
  "med-list",
  "id-card",
  "fasting",
  "water",
  "clothing",
  "clock",
  "companion",
  "notebook",
  "glasses",
  "phone",
  "calendar",
  "thermometer",
  "car",
  "stethoscope",
];

interface Props {
  name: IllustrationName;
  size?: number;
  /** Set when the picture carries meaning on its own; otherwise it is decorative. */
  label?: string;
}

export function Illustration({ name, size = 96, label }: Props) {
  const art = ART[name] ?? ART.notebook;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className="illustration"
    >
      <circle cx="60" cy="60" r="58" fill={C.backdrop} />
      {art}
    </svg>
  );
}
