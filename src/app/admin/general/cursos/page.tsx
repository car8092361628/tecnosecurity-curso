import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { LocalTime } from "@/components/local-time";
import { num } from "@/lib/admin-panel";

export const metadata = { title: "Cursos de la plataforma" };

type CourseRow = {
  id: string;
  title: string;
  published: boolean;
  review_status: string;
  created_at: string;
  tenants: { name: string } | null;
  enrollments: { count: number }[];
};

const FILTERS = { todos: "Todos", publicados: "Publicados", revision: "En revisión", borradores: "Borradores" } as const;

function status(c: CourseRow) {
  if (c.published && c.review_status === "review") return ["Cambios en revisión", "bg-amber-100 text-amber-800"];
  if (c.published && c.review_status === "returned") return ["Cambios devueltos", "bg-red-100 text-red-700"];
  if (c.published) return ["Publicado", "bg-brand-100 text-brand-700"];
  if (c.review_status === "review") return ["En revisión", "bg-amber-100 text-amber-800"];
  if (c.review_status === "returned") return ["Devuelto", "bg-red-100 text-red-700"];
  return ["Borrador", "bg-slate-100 text-slate-700"];
}

export default async function CoursesPage({ searchParams }: PageProps<"/admin/general/cursos">) {
  const { supabase } = await requireSuperAdmin();
  const sp = await searchParams;
  const filter = (typeof sp.estado === "string" && sp.estado in FILTERS ? sp.estado : "todos") as keyof typeof FILTERS;
  let query = supabase
    .from("courses")
    .select("id, title, published, review_status, created_at, tenants!courses_tenant_id_fkey(name), enrollments(count)")
    .order("created_at", { ascending: false })
    .limit(500);
  if (filter === "publicados") query = query.eq("published", true);
  if (filter === "revision") query = query.eq("review_status", "review");
  if (filter === "borradores") query = query.eq("published", false).neq("review_status", "review");
  const { data, error } = await query;
  const courses = (data ?? []) as unknown as CourseRow[];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {Object.entries(FILTERS).map(([k, label]) => (
          <Link key={k} href={`/admin/general/cursos?estado=${k}`} className={`rounded-full px-3 py-1 text-sm font-semibold ${k === filter ? "bg-brand-600 text-white" : "bg-white ring-1 ring-slate-200"}`}>{label}</Link>
        ))}
      </div>
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      <p className="text-sm text-slate-600">{num(courses.length)} cursos de todas las empresas.</p>
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-4 py-2">Curso</th>
              <th className="px-4 py-2">Empresa</th>
              <th className="px-4 py-2">Estado</th>
              <th className="px-4 py-2">Creado</th>
              <th className="px-4 py-2 text-right">Inscritos</th>
            </tr>
          </thead>
          <tbody>
            {courses.map((c) => {
              const [label, cls] = status(c);
              return (
                <tr key={c.id} className="border-t border-slate-100">
                  <td className="px-4 py-2 font-semibold">{c.title}</td>
                  <td className="px-4 py-2 text-slate-600">{c.tenants?.name ?? "—"}</td>
                  <td className="px-4 py-2"><span className={`rounded px-2 py-0.5 text-xs font-semibold ${cls}`}>{label}</span></td>
                  <td className="px-4 py-2 whitespace-nowrap"><LocalTime value={c.created_at} short /></td>
                  <td className="px-4 py-2 text-right">{c.enrollments[0]?.count ?? 0}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
