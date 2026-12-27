import { isString } from "./runtime-value.ts";
// Explicit instant-to-zone conversion for code mode; never infer a timezone from the worker host.
export function localTime(args: { instant: string; timeZone: string }) {
  if (
    !isString(args.instant) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      args.instant,
    )
  )
    throw Error(
      "instant must be ISO date-time with Z or an explicit offset; keep date-only values as dates",
    );
  const date = new Date(args.instant);
  if (!Number.isFinite(date.getTime())) throw Error("Invalid instant");
  if (!isString(args.timeZone) || !args.timeZone.trim())
    throw Error("An explicit IANA timeZone is required");
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: args.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
    timeZoneName: "short",
  });
  const parts = Object.fromEntries(
    format.formatToParts(date).map((p) => [p.type, p.value]),
  );
  return {
    instant: date.toISOString(),
    timeZone: args.timeZone,
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}:${parts.second} ${parts.dayPeriod}`,
    zone: parts.timeZoneName,
    display: format.format(date),
  };
}
