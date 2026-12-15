import { useEffect } from "react";

export interface ListedBook {
  index: number;
  label: string;
}

/**
 * The phone layout's way to a book: the shelf's books by title, in a sheet
 * over the bottom of the screen, since a book on the shelf is too small for
 * a finger. Picking one opens it as a click on the shelf does.
 *
 * `blank` is the first empty book of a shelf you can write in, if any.
 */
export function BookList({
  shelf,
  books,
  blank,
  onPick,
  onClose,
}: {
  shelf: string;
  books: ListedBook[];
  blank: number | null;
  onPick: (index: number) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="app-sheet"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="app-sheet-panel" role="dialog" aria-label={shelf}>
        <header>
          <h2>{shelf}</h2>
          <button type="button" onClick={onClose} aria-label="Close the list">
            ✕
          </button>
        </header>
        <ul>
          {books.map((b) => (
            <li key={b.index}>
              <button type="button" onClick={() => onPick(b.index)}>
                {b.label}
              </button>
            </li>
          ))}
          {blank !== null && (
            <li>
              <button
                type="button"
                className="app-sheet-new"
                onClick={() => onPick(blank)}
              >
                ＋ Write in a new book
              </button>
            </li>
          )}
          {books.length === 0 && blank === null && (
            <li className="app-sheet-empty">No books on this shelf yet.</li>
          )}
        </ul>
      </section>
    </div>
  );
}
