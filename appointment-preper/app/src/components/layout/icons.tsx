// Small UI icons (always shown next to a text label, never alone).
const base = {
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export const ArrowLeft = () => (
  <svg {...base} aria-hidden="true">
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </svg>
);
export const ArrowRight = () => (
  <svg {...base} aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);
export const Check = () => (
  <svg {...base} aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);
export const Help = () => (
  <svg {...base} aria-hidden="true">
    <circle cx="12" cy="12" r="9.5" />
    <path d="M9.3 9.2a2.8 2.8 0 015.4 1c0 1.9-2.7 2.4-2.7 4" />
    <circle cx="12" cy="17.6" r="0.6" fill="currentColor" />
  </svg>
);
export const Plus = () => (
  <svg {...base} aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const Trash = () => (
  <svg {...base} aria-hidden="true">
    <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" />
  </svg>
);
export const Speaker = () => (
  <svg {...base} aria-hidden="true">
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
    <path d="M15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11" />
  </svg>
);
export const SpeakerOff = () => (
  <svg {...base} aria-hidden="true">
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
    <path d="M16 9.5l5 5M21 9.5l-5 5" />
  </svg>
);
export const Printer = () => (
  <svg {...base} aria-hidden="true">
    <path d="M7 9V3.5h10V9M7 17H4.5V10h15v7H17" />
    <path d="M7 14h10v6.5H7z" />
  </svg>
);
export const Download = () => (
  <svg {...base} aria-hidden="true">
    <path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />
  </svg>
);
export const Phone = () => (
  <svg {...base} aria-hidden="true">
    <path d="M5 4h4l1.5 4.5-2.3 1.4a11 11 0 005.9 5.9l1.4-2.3L20 15v4a1.5 1.5 0 01-1.6 1.5A16.5 16.5 0 013.5 5.6 1.5 1.5 0 015 4z" />
  </svg>
);
export const Chat = () => (
  <svg {...base} aria-hidden="true">
    <path d="M4 5.5h16v10H10l-4.5 3.5v-3.5H4z" />
  </svg>
);
export const Pencil = () => (
  <svg {...base} aria-hidden="true">
    <path d="M4 20l1-4.5L15.5 5l3.5 3.5L8.5 19z" />
  </svg>
);
export const Doc = () => (
  <svg {...base} aria-hidden="true">
    <path d="M6 3h8l4 4v14H6z" />
    <path d="M14 3v4h4M9 12h6M9 16h6" />
  </svg>
);
