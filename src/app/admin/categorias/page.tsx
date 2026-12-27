import { requireAdmin } from "@/lib/auth";
import { createCategory, deleteCategory, updateCategory } from "./actions";

export const metadata = { title: "Categorías" };

export default async function CategoriesPage({ searchParams }: PageProps<"/admin/categorias">) {
  const { msg } = await searchParams;
  const { supabase, tenant } = await requireAdmin();
  const [{ data: categories }, { data: courses }] = await Promise.all([
    supabase.from("categories").select("id, name, slug, position").eq("tenant_id", tenant.id).order("position").order("name"),
    supabase.from("courses").select("category_id").eq("tenant_id", tenant.id).not("category_id", "is", null),
  ]);
  const used = new Map<string, number>();
  for (const c of courses ?? []) used.set(c.category_id as string, (used.get(c.category_id as string) ?? 0) + 1);

  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl font-bold">Categorías del catálogo</h1>
      <p className="mt-1 text-sm text-slate-500">Agrupan los cursos en el catálogo. El orden define cómo se muestran.</p>
      {msg && <p className="mt-4 rounded-lg bg-brand-50 px-4 py-2 text-sm text-brand-700">{String(msg)}</p>}

      <form action={createCategory} className="card mt-6 flex flex-wrap items-end gap-3">
        <div className="flex-1"><label className="label">Nueva categoría</label><input className="input" name="name" required minLength={2} maxLength={60} placeholder="Por ejemplo: Redes" /></div>
        <button className="btn">Agregar</button>
      </form>

      <div className="mt-6 space-y-3">
        {(categories ?? []).map((c) => (
          <div key={c.id} className="card flex flex-wrap items-end gap-3">
            <form action={updateCategory} className="flex flex-1 flex-wrap items-end gap-3">
              <input type="hidden" name="id" value={c.id} />
              <div className="w-20"><label className="label">Orden</label><input className="input" name="position" type="number" min={1} defaultValue={c.position} /></div>
              <div className="flex-1"><label className="label">Nombre</label><input className="input" name="name" defaultValue={c.name} required minLength={2} maxLength={60} /></div>
              <button className="btn-secondary">Guardar</button>
            </form>
            <span className="text-xs text-slate-500">{used.get(c.id) ?? 0} cursos</span>
            <form action={deleteCategory}>
              <input type="hidden" name="id" value={c.id} />
              <button className="text-sm text-red-600 hover:underline">Borrar</button>
            </form>
          </div>
        ))}
        {(categories ?? []).length === 0 && <p className="text-sm text-slate-500">Todavía no hay categorías.</p>}
      </div>
    </div>
  );
}
