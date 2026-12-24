// The first item is the default for a personal dashboard. Members start
// with mood in that slot. After the first edit, the saved order takes over.
export const overviewSections = [
  "focus",
  "scores",
  "pulse",
  "training",
  "metrics",
  "mood",
  "activities",
  "trend",
] as const;

export type OverviewSection = (typeof overviewSections)[number];

export function overviewOrder(
  member = false,
  saved?: readonly string[],
): OverviewSection[] {
  const defaults = overviewSections.map((key) => {
    if (member && key === "focus") return "mood";
    if (member && key === "mood") return "focus";
    return key;
  });
  if (!saved) return defaults;
  // Ignore retired panels and include new ones without resetting an existing layout.
  const known = saved.filter((key): key is OverviewSection =>
    overviewSections.some((section) => key === section),
  );
  return [...new Set([...known, ...defaults])];
}

// Leave missing sources in their original slots when reordering a partial day.
export function moveSection(
  order: OverviewSection[],
  from: OverviewSection,
  to: OverviewSection,
  visible: readonly OverviewSection[] = order,
): OverviewSection[] {
  const next = order.filter((id) => visible.includes(id));
  const source = next.indexOf(from);
  const target = next.indexOf(to);
  if (source === target || source < 0 || target < 0) return order;
  next.splice(source, 1);
  next.splice(target, 0, from);
  let index = 0;
  return order.map((id) => (visible.includes(id) ? next[index++] : id));
}
