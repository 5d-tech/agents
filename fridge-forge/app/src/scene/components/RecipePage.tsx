import { renderInline } from "../../components/speech_bubble";
import type { Recipe } from "../bridge";

const list = (xs: string[]) => (
  <ul>
    {xs.map((x, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: a recipe page is rebuilt whole from its dish
      <li key={i}>{renderInline(x)}</li>
    ))}
  </ul>
);

/** One recipe as a two-page spread (stacks into one page when narrow). */
const SOURCES = new Map([
  ["flickr", "Flickr"],
  ["wikimedia", "Wikimedia Commons"],
  ["rawpixel", "rawpixel"],
  ["stocksnap", "StockSnap"],
  ["wordpress", "WordPress Photo Directory"],
  ["nappy", "nappy"],
]);

export default function RecipePage({
  recipe,
  number,
}: {
  recipe: Recipe;
  number: number;
}) {
  const r = recipe;
  const req = r.request;
  const c = r.photoCredit;
  // The closest photo found shows something similar, so the page says so.
  const close = r.photoMatch === "close";
  return (
    <div className="rp">
      <section className="rp__page rp__page--left">
        {r.image && (
          <figure className="rp__photo">
            <img
              src={r.image}
              alt={close ? `Something similar to ${r.name}` : r.name}
            />
            {close && <span className="rp__stamp">Not the actual dish</span>}
            <figcaption>
              {close && (
                <b>The closest photo we could find, not {r.name} itself. </b>
              )}
              {c && (
                <>
                  Photo:{" "}
                  {c.url ? (
                    <a href={c.url} target="_blank" rel="noreferrer">
                      “{c.title}”
                    </a>
                  ) : (
                    `“${c.title}”`
                  )}
                  {c.creator ? ` by ${c.creator}` : ""}
                  {c.source ? `, ${SOURCES.get(c.source) ?? c.source}` : ""} (
                  {c.license}
                  {c.license.startsWith("CC BY") ? ", cropped and resized" : ""}
                  ) via Openverse
                </>
              )}
            </figcaption>
          </figure>
        )}
        <p className="rp__no">Recipe No. {number}</p>
        <h2 className="rp__title">{r.name}</h2>
        <div className="rp__meta">
          {r.totalTime && <span>⏱ {r.totalTime}</span>}
          {r.activeTime && <span>🔪 {r.activeTime} active</span>}
          {r.serves && <span>🍽 {r.serves}</span>}
        </div>
        {r.description && (
          <p className="rp__desc">{renderInline(r.description)}</p>
        )}
        {(req.ingredients.length > 0 || req.time || req.notes.length > 0) && (
          <div className="rp__request">
            <h3>You asked for</h3>
            {req.ingredients.length > 0 && (
              <p className="rp__chips">
                {req.ingredients.map((x, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a recipe page is rebuilt whole from its dish
                  <span key={i}>{x}</span>
                ))}
              </p>
            )}
            {req.time && (
              <p>
                <b>Time you had:</b> {req.time}
              </p>
            )}
            {req.notes.length > 0 && (
              <p className="rp__notes">{req.notes.join(" · ")}</p>
            )}
          </div>
        )}
      </section>
      <section className="rp__page rp__page--right">
        <div className="rp__cols">
          {r.fromFridge.length > 0 && (
            <div>
              <h3>From your fridge</h3>
              {list(r.fromFridge)}
            </div>
          )}
          {r.pantry.length > 0 && (
            <div>
              <h3>Pantry</h3>
              {list(r.pantry)}
            </div>
          )}
        </div>
        {r.steps.length > 0 && (
          <>
            <h3>Method</h3>
            <ol className="rp__steps">
              {r.steps.map((s, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a recipe page is rebuilt whole from its dish
                <li key={i}>
                  {s.time && <b className="rp__time">{s.time}</b>}
                  <span>{renderInline(s.text)}</span>
                </li>
              ))}
            </ol>
          </>
        )}
        {r.tips.length > 0 && (
          <div className="rp__tips">
            <h3>Mama’s tips</h3>
            {list(r.tips)}
          </div>
        )}
      </section>
    </div>
  );
}
