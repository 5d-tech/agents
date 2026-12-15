// "June", the guide: a calm, simple 2D bust. Blinks gently; the mouth opens
// and closes while speaking. Personality lives here, kept quiet.
interface Props {
  size?: number;
  talking?: boolean;
  mouthOpen?: boolean;
}

export function Avatar({
  size = 112,
  talking = false,
  mouthOpen = false,
}: Props) {
  return (
    <svg
      className={`avatar${talking ? " is-talking" : ""}`}
      width={size}
      height={size}
      viewBox="0 0 120 120"
      aria-hidden="true"
    >
      <circle cx="60" cy="60" r="58" fill="#e3ebe5" />
      <clipPath id="avatar-clip">
        <circle cx="60" cy="60" r="58" />
      </clipPath>
      <g clipPath="url(#avatar-clip)">
        {/* shoulders: sage cardigan over a cream top */}
        <path d="M14 124c2-24 18-36 46-36s44 12 46 36z" fill="#6f9781" />
        <path d="M46 90l14 18 14-18c-4-2-9-3-14-3s-10 1-14 3z" fill="#f4efe4" />
        <path
          d="M46 90l14 18M74 90L60 108"
          stroke="#567a66"
          strokeWidth="2"
          fill="none"
        />
        {/* name tag */}
        <rect x="76" y="100" width="18" height="9" rx="2" fill="#f4efe4" />
        {/* neck */}
        <path d="M51 74h18v16c-3 3-15 3-18 0z" fill="#d9a988" />
        {/* hair back */}
        <path
          d="M30 56c0-22 13-36 30-36s30 14 30 36c0 10-3 18-6 22H36c-3-4-6-12-6-22z"
          fill="#8a8178"
        />
        {/* face */}
        <ellipse cx="60" cy="56" rx="22" ry="25" fill="#e8bc9a" />
        {/* ears */}
        <ellipse cx="38" cy="58" rx="4" ry="6" fill="#e0b190" />
        <ellipse cx="82" cy="58" rx="4" ry="6" fill="#e0b190" />
        {/* hair front: soft side part */}
        <path
          d="M37 50c2-16 12-25 25-25 12 0 21 8 23 22-9-1-20-6-26-14-4 8-12 14-22 17z"
          fill="#9b928a"
        />
        {/* brows */}
        <path
          d="M47 50q5-3 9 0M64 50q5-3 9 0"
          stroke="#6b625b"
          strokeWidth="2"
          strokeLinecap="round"
          fill="none"
        />
        {/* eyes (blink by scaling the group) */}
        <g className="avatar__eyes">
          <ellipse cx="51.5" cy="57" rx="2.6" ry="3" fill="#2f3a42" />
          <ellipse cx="68.5" cy="57" rx="2.6" ry="3" fill="#2f3a42" />
        </g>
        {/* cheeks */}
        <circle cx="46" cy="66" r="4" fill="#e6a58e" opacity="0.45" />
        <circle cx="74" cy="66" r="4" fill="#e6a58e" opacity="0.45" />
        {/* nose */}
        <path
          d="M60 60q-2 5 0 7"
          stroke="#c99476"
          strokeWidth="1.8"
          strokeLinecap="round"
          fill="none"
        />
        {/* mouth */}
        {mouthOpen ? (
          <ellipse cx="60" cy="72" rx="5" ry="3.6" fill="#8c4a42" />
        ) : (
          <path
            d="M53 71q7 5 14 0"
            stroke="#8c4a42"
            strokeWidth="2.4"
            strokeLinecap="round"
            fill="none"
          />
        )}
      </g>
    </svg>
  );
}
