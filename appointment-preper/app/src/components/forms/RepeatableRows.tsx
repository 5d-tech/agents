import { Plus, Trash } from "../layout/icons";

export interface Column<T> {
  key: keyof T & string;
  label: string;
  placeholder?: string;
  width?: string;
}

interface Props<T extends { id: string }> {
  label: string;
  hint?: string;
  rows: T[];
  columns: Column<T>[];
  onChange: (rows: T[]) => void;
  makeRow: () => T;
  addLabel: string; // "Add another medicine"
  itemName: string; // "Medicine"
  /** A stable id: inputs are `<id>-<row id>-<column>`, the add button `<id>-add`. */
  id?: string;
}

/** A list the person can grow one row at a time. Each row is a small card with its own labels. */
export function RepeatableRows<T extends { id: string }>({
  label,
  hint,
  rows,
  columns,
  onChange,
  makeRow,
  addLabel,
  itemName,
  id,
}: Props<T>) {
  const set = (id: string, key: keyof T, v: string) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, [key]: v } : r)));
  return (
    <fieldset className="field rows" id={id}>
      <legend className="field__label">{label}</legend>
      {hint && <p className="field__hint">{hint}</p>}
      <ol className="rows__list">
        {rows.map((row, i) => (
          <li key={row.id} className="rows__row">
            <p className="rows__num">
              {itemName} {i + 1}
            </p>
            <div className="rows__cols">
              {columns.map((c) => (
                <label
                  key={c.key}
                  className="rows__col"
                  style={{ flexBasis: c.width }}
                >
                  <span className="rows__col-label">{c.label}</span>
                  <input
                    id={id && `${id}-${row.id}-${c.key}`}
                    className="input"
                    value={String(row[c.key] ?? "")}
                    placeholder={c.placeholder}
                    onChange={(e) => set(row.id, c.key, e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                  />
                </label>
              ))}
            </div>
            <button
              type="button"
              id={id && `${id}-${row.id}-remove`}
              className="rows__remove"
              onClick={() => onChange(rows.filter((r) => r.id !== row.id))}
            >
              <Trash /> Remove
            </button>
          </li>
        ))}
      </ol>
      {rows.length === 0 && <p className="rows__empty">Nothing added yet.</p>}
      <button
        type="button"
        id={id && `${id}-add`}
        className="bigbtn bigbtn--secondary rows__add"
        onClick={() => onChange([...rows, makeRow()])}
      >
        <Plus /> {addLabel}
      </button>
    </fieldset>
  );
}
