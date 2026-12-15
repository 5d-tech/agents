import { useEffect, useState } from "react";
import type { Recipe } from "../bridge";

/** How long the card stays before tucking itself into the cookbook. */
const SHOWS_MS = 12000;
const TUCK_MS = 450;

interface Props {
  recipe: Recipe;
  onOpen: () => void;
  onDone: () => void;
}

/**
 * A finished dish, peeking out beside the cookbook: photo, name and times,
 * with a button to read it. It sits to the side, never over her or the
 * chat, and tucks itself away into the cookbook after a few seconds (or on
 * ✕). Hovering keeps it out.
 */
export default function RecipePeek({ recipe, onOpen, onDone }: Props) {
  const [hover, setHover] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (hover || leaving) return;
    const t = setTimeout(() => setLeaving(true), SHOWS_MS);
    return () => clearTimeout(t);
  }, [hover, leaving]);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(onDone, TUCK_MS);
    return () => clearTimeout(t);
  }, [leaving, onDone]);

  const meta = [recipe.totalTime, recipe.serves].filter(Boolean).join(" · ");
  return (
    <aside
      className={`peek ${leaving ? "peek--leaving" : ""}`}
      aria-label={`New recipe: ${recipe.name}`}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <button
        type="button"
        className="peek__close"
        onClick={() => setLeaving(true)}
        aria-label="Dismiss"
      >
        ✕
      </button>
      <button type="button" className="peek__body" onClick={onOpen}>
        {recipe.image ? (
          <img className="peek__photo" src={recipe.image} alt="" />
        ) : (
          <span className="peek__photo peek__photo--none" aria-hidden="true">
            🍲
          </span>
        )}
        <span className="peek__text">
          <span className="peek__kicker">
            Fresh out of the kitchen
            {recipe.image && recipe.photoMatch === "close"
              ? " · similar photo"
              : ""}
          </span>
          <strong className="peek__name">{recipe.name}</strong>
          {meta && <span className="peek__meta">{meta}</span>}
          <span className="peek__open">Read the recipe</span>
        </span>
      </button>
    </aside>
  );
}
