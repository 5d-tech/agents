import { useState } from "react";
import { renderInline } from "../../components/speech_bubble";
import type { Order } from "../bridge";

/** The current order, pinned up like a kitchen ticket. On small screens it
 * folds to its header (tap to open) so it doesn't cover Big Mama. */
const STAMP = {
  gathering: "Taking order",
  cooking: "Cooking",
  served: "Served ✓",
} as const;

export default function OrderTicket({ order }: { order: Order }) {
  const [open, setOpen] = useState(false);
  return (
    <aside
      className={`ticket ${open ? "ticket--open" : ""}`}
      aria-label="Your order"
    >
      <div className="ticket__pin" aria-hidden />
      <button
        type="button"
        className="ticket__head"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <b>Order</b>
        <span className={`ticket__stamp ticket__stamp--${order.status}`}>
          {STAMP[order.status]}
        </span>
      </button>
      <div className="ticket__body">
        {order.headline && (
          <p className="ticket__headline">{renderInline(order.headline)}</p>
        )}
        {order.ingredients.length > 0 && (
          <ul className="ticket__items">
            {order.ingredients.map((x, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the ticket is rebuilt whole from each order
              <li key={i}>{x}</li>
            ))}
          </ul>
        )}
        {order.time && <p className="ticket__time">⏱ {order.time}</p>}
        {order.notes.length > 0 && (
          <p className="ticket__notes">{order.notes.join(" · ")}</p>
        )}
      </div>
    </aside>
  );
}
