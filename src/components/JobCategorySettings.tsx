import { useEffect, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useJobCategories } from "@/hooks/useJobCategories";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus, Trash2, Pencil, Check, X, Tags } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { jobTypeGroupOf } from "@/lib/jobTypeGroups";

export default function JobCategorySettings() {
  const { categories, loading, refetch } = useJobCategories();
  const { toast } = useToast();
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");

  const [templates, setTemplates] = useState<{ id: string; name: string; org_id: string | null }[]>([]);
  useEffect(() => {
    supabase.from("job_sheet_templates").select("id,name,org_id").eq("status", "published").order("name")
      .then(({ data }) => setTemplates((data as any[]) || []));
  }, []);

  const setPrintTemplate = async (id: string, templateId: string) => {
    const { error } = await supabase.from("job_categories" as any)
      .update({ print_template_id: templateId === "auto" ? null : templateId } as any).eq("id", id);
    if (error) toast({ title: "Error", description: error.message, variant: "destructive" });
    else { toast({ title: "Print template saved" }); refetch(); }
  };

  const saveGrouping = async (id: string, patch: { group_name?: string | null; group_position?: number | null }) => {
    const { error } = await supabase.from("job_categories" as any).update(patch as any).eq("id", id);
    if (error) toast({ title: "Couldn't save grouping", description: error.message, variant: "destructive" });
    else refetch();
  };

  const toSlug = (name: string) =>
    name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

  const handleAdd = async () => {
    const name = newName.trim();
    if (!name) return;
    const slug = toSlug(name);
    if (categories.some((c) => c.slug === slug)) {
      toast({ title: "Category already exists", variant: "destructive" });
      return;
    }
    setAdding(true);
    const maxOrder = categories.reduce((m, c) => Math.max(m, c.sort_order), -1);
    const { error } = await supabase.from("job_categories" as any).insert({
      name,
      slug,
      sort_order: maxOrder + 1,
    } as any);
    if (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } else {
      setNewName("");
      toast({ title: "Category added" });
      refetch();
    }
    setAdding(false);
  };

  const handleDelete = async (id: string, name: string) => {
    const { error } = await supabase.from("job_categories" as any).delete().eq("id", id);
    if (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } else {
      toast({ title: `"${name}" removed` });
      refetch();
    }
  };

  const startEdit = (id: string, name: string) => {
    setEditingId(id);
    setEditingName(name);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditingName("");
  };

  const handleSaveEdit = async (id: string) => {
    const name = editingName.trim();
    if (!name) return;
    const slug = toSlug(name);
    const { error } = await supabase
      .from("job_categories" as any)
      .update({ name, slug } as any)
      .eq("id", id);
    if (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } else {
      toast({ title: "Category updated" });
      refetch();
      cancelEdit();
    }
  };

  if (loading) return null;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Tags className="h-5 w-5 text-accent" />
          <CardTitle className="text-lg">Job Categories</CardTitle>
        </div>
        <CardDescription>
          Manage the job types available when creating or filtering jobs. Dropdowns group related types automatically; type a Group or an Order in group to override.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-2">
          <Input
            placeholder="New category name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAdd()}
          />
          <Button onClick={handleAdd} disabled={adding || !newName.trim()} size="sm">
            <Plus className="mr-1 h-4 w-4" /> Add
          </Button>
        </div>

        {categories.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">#</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Slug</TableHead>
                <TableHead>Group</TableHead>
                <TableHead className="w-24">Order in group</TableHead>
                <TableHead>Print template</TableHead>
                <TableHead className="w-20" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {categories.map((cat, i) => (
                <TableRow key={cat.id}>
                  <TableCell className="text-muted-foreground">{i + 1}</TableCell>
                  <TableCell className="font-medium">
                    {editingId === cat.id ? (
                      <Input
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleSaveEdit(cat.id);
                          if (e.key === "Escape") cancelEdit();
                        }}
                        className="h-7 py-0 text-sm"
                        autoFocus
                      />
                    ) : (
                      cat.name
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs font-mono">
                    {editingId === cat.id ? toSlug(editingName || cat.name) : cat.slug}
                  </TableCell>
                  <TableCell>
                    <Input
                      key={`g-${cat.id}-${cat.group_name ?? ""}`}
                      aria-label={`Group for ${cat.name}`}
                      defaultValue={cat.group_name ?? ""}
                      placeholder={`Automatic: ${jobTypeGroupOf({ ...cat, group_name: null }, categories)}`}
                      maxLength={60}
                      className="h-8 w-44 text-xs"
                      onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== (cat.group_name ?? null)) saveGrouping(cat.id, { group_name: v }); }}
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      key={`p-${cat.id}-${cat.group_position ?? ""}`}
                      aria-label={`Order in group for ${cat.name}`}
                      type="number"
                      min={1}
                      defaultValue={cat.group_position ?? ""}
                      placeholder="Auto"
                      className="h-8 w-20 text-xs"
                      onBlur={(e) => { const n = e.target.value === "" ? null : Math.max(1, Math.round(Number(e.target.value))); if (n !== (cat.group_position ?? null)) saveGrouping(cat.id, { group_position: Number.isFinite(n as number) ? n : null }); }}
                    />
                  </TableCell>
                  <TableCell>
                    <Select value={(cat as any).print_template_id || "auto"} onValueChange={(v) => setPrintTemplate(cat.id, v)}>
                      <SelectTrigger className="h-8 w-56 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">Automatic (first template for this type)</SelectItem>
                        {templates.map((t) => (
                          <SelectItem key={t.id} value={t.id}>{t.name}{t.org_id ? "" : " (shared)"}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      {editingId === cat.id ? (
                        <>
                          <button onClick={() => handleSaveEdit(cat.id)} className="text-primary hover:text-primary/80">
                            <Check className="h-4 w-4" />
                          </button>
                          <button onClick={cancelEdit} className="text-muted-foreground hover:text-foreground">
                            <X className="h-4 w-4" />
                          </button>
                        </>
                      ) : (
                        <>
                          <button onClick={() => startEdit(cat.id, cat.name)} className="text-muted-foreground hover:text-primary">
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button onClick={() => handleDelete(cat.id, cat.name)} className="text-muted-foreground hover:text-destructive">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
