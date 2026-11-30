import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { sortJobTypes } from "@/lib/jobTypeGroups";

export interface JobCategory {
  id: string;
  name: string;
  slug: string;
  sort_order: number;
  print_template_id?: string | null;
  group_name?: string | null;
  group_position?: number | null;
  template_category?: string | null;
}

export function useJobCategories() {
  const [categories, setCategories] = useState<JobCategory[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchCategories = async () => {
    let { data, error } = await supabase
      .from("job_categories" as any)
      .select("*, print_template:job_sheet_templates!job_categories_print_template_id_fkey(category)")
      .order("sort_order", { ascending: true });
    if (error) ({ data } = await supabase.from("job_categories" as any).select("*").order("sort_order", { ascending: true }));
    const rows = ((data as any[]) || []).map(({ print_template, ...c }: any) => ({ ...c, template_category: print_template?.category ?? null }));
    // Grouped, fixed order everywhere (see src/lib/jobTypeGroups.ts).
    setCategories(sortJobTypes(rows));
    setLoading(false);
  };

  useEffect(() => {
    fetchCategories();
  }, []);

  return { categories, loading, refetch: fetchCategories };
}
