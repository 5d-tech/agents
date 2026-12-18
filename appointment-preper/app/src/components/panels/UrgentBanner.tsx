import type { Urgent } from "../../contract";
import { Phone } from "../layout/icons";

/** Full-width, calm but unmistakable. Shown above everything when the agent sets `urgent`. */
export function UrgentBanner({ urgent }: { urgent: Urgent }) {
  return (
    <section className="urgent" role="alert" aria-live="assertive">
      <div className="urgent__icon" aria-hidden="true">
        <Phone />
      </div>
      <div className="urgent__body">
        <h2 className="urgent__title">
          {urgent.title || "Please get help now"}
        </h2>
        <p className="urgent__msg">{urgent.message}</p>
        <p className="urgent__call">
          Call <strong>911</strong> or go to the nearest emergency room.
        </p>
      </div>
    </section>
  );
}
