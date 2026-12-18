import { useEffect, useState } from "react";
import type { Recipe } from "../bridge";
import RecipePage from "./RecipePage";
import "./Cookbook.css";

interface Props {
  recipes: Recipe[];
  onClose: () => void;
  /** Open at this recipe (defaults to the newest). */
  startAt?: number;
}

/** The full cookbook: one spread per recipe, flipped with arrows or keys. */
export default function Cookbook({ recipes, onClose, startAt }: Props) {
  const [index, setIndex] = useState(
    () => startAt ?? Math.max(0, recipes.length - 1),
  );
  const [dir, setDir] = useState<"next" | "prev">("next");
  const go = (i: number) => {
    if (i < 0 || i >= recipes.length || i === index) return;
    setDir(i > index ? "next" : "prev");
    setIndex(i);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") go(index + 1);
      if (e.key === "ArrowLeft") go(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const recipe = recipes[index];
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it (the keydown listener above)
    <div
      className="cb"
      role="dialog"
      aria-modal="true"
      aria-label="Big Mama’s cookbook"
      onClick={onClose}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only keeps a click inside the book from closing it */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the same; no key does anything here */}
      <div className="cb__book" onClick={(e) => e.stopPropagation()}>
        <header className="cb__head">
          <h1>Big Mama’s Cookbook</h1>
          <button
            type="button"
            className="cb__close"
            onClick={onClose}
            aria-label="Close cookbook"
          >
            ✕
          </button>
        </header>
        {recipe ? (
          <div key={recipe.id} className={`cb__spread cb__spread--${dir}`}>
            <RecipePage recipe={recipe} number={index + 1} />
          </div>
        ) : (
          <p className="cb__empty">
            No recipes yet, honey. Tell me what’s in your fridge and I’ll write
            one in.
          </p>
        )}
        {recipes.length > 1 && (
          <nav className="cb__nav">
            <button
              type="button"
              onClick={() => go(index - 1)}
              disabled={index === 0}
              aria-label="Previous recipe"
            >
              ‹
            </button>
            <div className="cb__dots">
              {recipes.map((r, i) => (
                <button
                  type="button"
                  key={r.id}
                  className={i === index ? "is-on" : ""}
                  onClick={() => go(i)}
                  aria-label={`${i + 1}: ${r.name}`}
                  title={r.name}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => go(index + 1)}
              disabled={index === recipes.length - 1}
              aria-label="Next recipe"
            >
              ›
            </button>
          </nav>
        )}
      </div>
    </div>
  );
}
