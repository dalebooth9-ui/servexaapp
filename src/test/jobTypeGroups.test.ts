import { describe, it, expect } from "vitest";
import { groupJobTypes } from "@/lib/jobTypeGroups";
const t = (name: string, extra: any = {}) => ({ name, slug: name.toLowerCase().replace(/\W+/g, "_"), ...extra });

describe("job type grouping", () => {
  it("groups by system, major before visual, rest A–Z, Other last", () => {
    const g = groupJobTypes([t("General"), t("Wet Riser Visual"), t("Dry Riser Remedial"), t("Dry Riser Visual"), t("Wet Riser Annual Service"), t("Dry Riser Pressure test")]);
    expect(g.map((x) => x.group)).toEqual(["Dry riser", "Wet riser", "Other"]);
    expect(g[0].items.map((x) => x.name)).toEqual(["Dry Riser Pressure test", "Dry Riser Visual", "Dry Riser Remedial"]);
  });
  it("falls back to a shared first word, else Other", () => {
    const g = groupJobTypes([t("Gas Safety Check"), t("Gas Boiler Install"), t("Window Clean")]);
    expect(g.map((x) => x.group)).toEqual(["Gas", "Other"]);
  });
  it("uses the linked template category when the name says nothing", () => {
    expect(groupJobTypes([t("Annual inspection", { template_category: "dry_riser" })])[0].group).toBe("Dry riser");
  });
  it("respects admin group and position overrides", () => {
    const g = groupJobTypes([t("Dry Riser Visual", { group_position: 1 }), t("Dry Riser Pressure test"), t("Site Survey", { group_name: "Surveys" })]);
    expect(g[0].items[0].name).toBe("Dry Riser Visual");
    expect(g.map((x) => x.group)).toContain("Surveys");
  });
});
