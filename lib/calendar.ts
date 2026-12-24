// Date-only strings are calendar labels. Do arithmetic in UTC even across DST.
export function validDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const d = new Date(day);
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === day;
}
const calendars = new Map<string, Intl.DateTimeFormat>();
export function dayAt(time: string | Date, zone: string) {
  let cal = calendars.get(zone);
  if (!cal) {
    cal = new Intl.DateTimeFormat("sv-SE", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    calendars.set(zone, cal);
  }
  return cal.format(new Date(time));
}
const hours = new Map<string, Intl.DateTimeFormat>();
// First second past a local date. A calendar day can span 23 or 25 hours.
export function afterDay(day: string, zone: string) {
  const midnight = Date.parse(day) / 1000;
  let low = midnight - 86400,
    high = midnight + 172800;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (dayAt(new Date(middle * 1000), zone) > day) high = middle;
    else low = middle;
  }
  return high;
}
export function fromNoon(time: Date | string, zone: string) {
  let clock = hours.get(zone);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en", {
      timeZone: zone,
      hour: "2-digit",
      hourCycle: "h23",
    });
    hours.set(zone, clock);
  }
  return Number(clock.format(new Date(time))) >= 12;
}
export function shift(day: string, add: number) {
  return new Date(Date.parse(day) + 86400000 * add).toISOString().slice(0, 10);
}
export function days(start: string, end: string) {
  const n = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
  if (!Number.isFinite(n) || n < 1 || n > 40000) return [];
  return Array.from({ length: n }, (_, i) => shift(start, i));
}
export function prettyDate(
  day: string,
  format: "short" | "full" | "long" | "weekday" | "number" = "short",
) {
  const options: Intl.DateTimeFormatOptions =
    format === "number"
      ? { day: "numeric" }
      : format === "weekday"
        ? { weekday: "short" }
        : {
            ...(format === "full" ? { weekday: "long" as const } : {}),
            day: "numeric",
            month: format === "full" ? "long" : "short",
            ...(format !== "short" ? { year: "numeric" as const } : {}),
          };
  return new Date(day).toLocaleDateString("en-US", {
    ...options,
    timeZone: "UTC",
  });
}
export function validZone(zone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
