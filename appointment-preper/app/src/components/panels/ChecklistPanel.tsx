import type { ChecklistItem } from "../../contract";
import { Check } from "../layout/icons";
import { Illustration } from "../visuals/Illustration";

interface Props {
  items: ChecklistItem[];
  onToggle?: (id: string) => void;
}

/** The get-ready list: illustrated cards grouped by when to do them. Text + picture on every item. */
export function ChecklistPanel({ items, onToggle }: Props) {
  const groups: { when: string; items: ChecklistItem[] }[] = [];
  for (const item of items) {
    const when = item.when || "Before your visit";
    const group = groups.find((x) => x.when === when);
    if (group) group.items.push(item);
    else groups.push({ when, items: [item] });
  }
  const done = items.filter((i) => i.done).length;
  return (
    <div className="checklist" id="checklist">
      <p className="checklist__progress" aria-live="polite">
        <strong>{done}</strong> of <strong>{items.length}</strong> done
      </p>
      {groups.map((g) => (
        <section key={g.when} className="checklist__group">
          <h3 className="checklist__when">{g.when}</h3>
          <ul className="checklist__list">
            {g.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  id={`check-${item.id}`}
                  className={`checkcard${item.done ? " is-done" : ""}`}
                  aria-pressed={!!item.done}
                  onClick={() => onToggle?.(item.id)}
                  disabled={!onToggle}
                >
                  <span className="checkcard__art" aria-hidden="true">
                    <Illustration name={item.art ?? "notebook"} size={88} />
                  </span>
                  <span className="checkcard__text">
                    <span className="checkcard__title">{item.title}</span>
                    {item.detail && (
                      <span className="checkcard__detail">{item.detail}</span>
                    )}
                  </span>
                  <span className="checkcard__box" aria-hidden="true">
                    {item.done && <Check />}
                  </span>
                  <span className="checkcard__state">
                    {item.done ? "Done" : "Tap when done"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
