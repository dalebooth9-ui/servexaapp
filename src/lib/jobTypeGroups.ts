/**
 * Company-neutral grouping/ordering of job types for dropdowns.
 * Group = admin override (group_name) → linked print template's system category →
 * known system word in the name → first word shared by 2+ types → "Other" (last).
 * Inside a group: admin group_position, then major/annual/service before minor/visual, then A–Z.
 */
export interface GroupableJobType {
  name: string;
  slug: string;
  group_name?: string | null;
  group_position?: number | null;
  template_category?: string | null;
}

// Generic system vocabulary (not company names). Order = group display order.
const SYSTEMS: { label: string; re: RegExp }[] = [
  { label: "Dry riser", re: /\bdry[\s_-]*riser|\bdamp[\s_-]*riser/i },
  { label: "Wet riser", re: /\bwet[\s_-]*riser/i },
  { label: "Sprinkler", re: /sprinkler|\bmist\b/i },
  { label: "Hydrant", re: /hydrant/i },
  { label: "Hose reel", re: /hose[\s_-]*reel/i },
  { label: "Extinguisher", re: /extinguisher/i },
  { label: "Fire alarm", re: /\balarm/i },
  { label: "Emergency lighting", re: /emergency[\s_-]*light/i },
  { label: "Fire doors", re: /fire[\s_-]*door/i },
  { label: "Remedial", re: /remedial|repair/i },
];
export const OTHER_GROUP = "Other";

function systemOf(text: string | null | undefined): string | null {
  if (!text) return null;
  const s = SYSTEMS.find((x) => x.re.test(text));
  return s ? s.label : null;
}

function cap(w: string) { return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); }

/** Rank inside a group: 0 major/annual/service, 1 minor/visual, 2 everything else. */
export function jobTypeRank(name: string): number {
  if (/\b(annual|major|full|pressure|service|servicing)\b/i.test(name)) return 0;
  if (/\b(minor|visual|monthly|weekly|quarterly)\b/i.test(name)) return 1;
  return 2;
}

export function jobTypeGroupOf<T extends GroupableJobType>(t: T, all: T[]): string {
  const override = t.group_name?.trim();
  if (override) return override;
  // Name-based system first (a "Dry Riser Remedial" stays with dry risers), then template category.
  const bySystem = SYSTEMS.slice(0, -1).find((x) => x.re.test(t.name))?.label
    || systemOf(t.template_category?.replace(/_/g, " "))
    || systemOf(t.name);
  if (bySystem) return bySystem;
  const first = t.name.trim().split(/\s+/)[0]?.toLowerCase();
  if (first && first.length > 2) {
    const shared = all.filter((o) => o.name.trim().split(/\s+/)[0]?.toLowerCase() === first).length;
    if (shared >= 2) return cap(first);
  }
  return OTHER_GROUP;
}

export function groupJobTypes<T extends GroupableJobType>(types: T[]): { group: string; items: T[] }[] {
  const map = new Map<string, T[]>();
  for (const t of types) {
    const g = jobTypeGroupOf(t, types);
    if (!map.has(g)) map.set(g, []);
    map.get(g)!.push(t);
  }
  const order = (g: string) => {
    if (g === OTHER_GROUP) return 10_000;
    const i = SYSTEMS.findIndex((s) => s.label.toLowerCase() === g.toLowerCase());
    return i >= 0 ? i : 1000;
  };
  return [...map.entries()]
    .sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b))
    .map(([group, items]) => ({
      group,
      items: [...items].sort((a, b) =>
        (a.group_position ?? 1e6) - (b.group_position ?? 1e6)
        || jobTypeRank(a.name) - jobTypeRank(b.name)
        || a.name.localeCompare(b.name)),
    }));
}

export function sortJobTypes<T extends GroupableJobType>(types: T[]): T[] {
  return groupJobTypes(types).flatMap((g) => g.items);
}
