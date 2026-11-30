import { SelectGroup, SelectItem, SelectLabel } from "@/components/ui/select";
import { groupJobTypes, type GroupableJobType } from "@/lib/jobTypeGroups";

/** Grouped job-type <SelectItem>s with small non-clickable group headings. */
export default function JobTypeOptions({ types }: { types: GroupableJobType[] }) {
  return (
    <>
      {groupJobTypes(types).map((g) => (
        <SelectGroup key={g.group}>
          <SelectLabel className="pl-2 pt-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{g.group}</SelectLabel>
          {g.items.map((c) => <SelectItem key={c.slug} value={c.slug}>{c.name}</SelectItem>)}
        </SelectGroup>
      ))}
    </>
  );
}
