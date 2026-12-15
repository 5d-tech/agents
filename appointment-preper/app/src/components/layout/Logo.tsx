/** The mark: a calendar page with a gentle check — the one spot of personality in the chrome. */
export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <rect x="2" y="2" width="44" height="44" rx="12" fill="var(--accent)" />
      <rect x="11" y="13" width="26" height="23" rx="4" fill="#f5f3ee" />
      <rect x="11" y="13" width="26" height="6" rx="3" fill="#c9dccf" />
      <rect x="16" y="9.5" width="3" height="7" rx="1.5" fill="#f5f3ee" />
      <rect x="29" y="9.5" width="3" height="7" rx="1.5" fill="#f5f3ee" />
      <path
        d="M17.5 27.5l4.2 4 8.8-8.5"
        fill="none"
        stroke="var(--accent)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <Logo size={40} />
      <span className="wordmark__text">
        Appointment <span className="wordmark__accent">Prep</span>
      </span>
    </span>
  );
}
