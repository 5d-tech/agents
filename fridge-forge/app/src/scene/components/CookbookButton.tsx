import type { Ref } from "react";

interface Props {
  count: number;
  unseen: number;
  onOpen: () => void;
  ref?: Ref<HTMLButtonElement>;
}

/** The little cookbook in the corner of the kitchen, with a "new" badge. */
export default function CookbookButton({ count, unseen, onOpen, ref }: Props) {
  return (
    <button
      type="button"
      ref={ref}
      className={`cbb ${unseen ? "cbb--new" : ""}`}
      onClick={onOpen}
      aria-label={`Open the cookbook (${count} recipes)`}
    >
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <path
          d="M8 9c0-2 1.5-3.5 3.5-3.5H38v34H11.5C9.6 39.5 8 41 8 43z"
          fill="#b5532c"
        />
        <path d="M8 43c0-2 1.6-3.5 3.5-3.5H38V43z" fill="#f3e3c3" />
        <path d="M14 5.5h4v14l-2-1.6-2 1.6z" fill="#ffd478" />
        <text
          x="24"
          y="31"
          textAnchor="middle"
          fontSize="11"
          fontWeight="800"
          fill="#ffd478"
          fontFamily="Georgia, serif"
        >
          Mama
        </text>
      </svg>
      <span className="cbb__label">Cookbook</span>
      {count > 0 && (
        <span className="cbb__badge">{unseen ? `+${unseen}` : count}</span>
      )}
    </button>
  );
}
