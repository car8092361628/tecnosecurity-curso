import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";
import { removeLicense, saveLicense } from "../../actions";

export const metadata = { title: "Cursos del catálogo por empresa" };

type CourseRow = { id: string; title: string; slug: string; tenant_id: string; tenants: { name: string } | null };
type LicenseRow = { course_id: string; seats: number | null };
type EnrollmentRow = { course_id: string };

export default async function TenantLicenses({ params, searchParams }: PageProps<"/admin/empresas/[id]/cursos">) {
  const { id } = await params;
  const sp = await searchParams;
  const { supabase } = await requireSuperAdmin();
  const { data: target } = await supabase.from("tenants").select("id, name").eq("id", id).maybeSingle();
  if (!target) notFound();

  const [{ data: courseData }, { data: licenseData }, { data: enrollmentData }] = await Promise.all([
    supabase.from("courses").select("id, title, slug, tenant_id, tenants!courses_tenant_id_fkey(name)").eq("published", true).neq("tenant_id", id).order("title"),
    supabase.from("course_licenses").select("course_id, seats").eq("tenant_id", id),
    supabase.from("enrollments").select("course_id").eq("tenant_id", id),
  ]);
  const courses = (courseData ?? []) as unknown as CourseRow[];
  const licenseOf = new Map(((licenseData ?? []) as LicenseRow[]).map((l) => [l.course_id, l]));
  const used = new Map<string, number>();
  for (const e of (enrollmentData ?? []) as EnrollmentRow[]) used.set(e.course_id, (used.get(e.course_id) ?? 0) + 1);
  const enabled = courses.filter((c) => licenseOf.has(c.id));
  const available = courses.filter((c) => !licenseOf.has(c.id));

  return (
    <div className="space-y-8">
      <div>
        <Link href="/admin/empresas" className="text-sm font-semibold text-brand-700">← Todas las empresas</Link>
        <h1 className="mt-2 text-2xl font-bold">Cursos del catálogo para {target.name}</h1>
        <p className="mt-1 text-sm text-slate-600">
          Los cursos que habilites aparecen en el sitio de {target.name} junto a los suyos. Su administrador puede inscribir a sus alumnos,
          y ellos ven las lecciones, rinden el examen y obtienen su certificado. Deja los cupos vacíos para no poner límite.
        </p>
        {typeof sp.ok === "string" && <p className="mt-3 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Cambios guardados.</p>}
        {typeof sp.error === "string" && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
      </div>

      <section>
        <h2 className="text-lg font-bold">Habilitados ({enabled.length})</h2>
        {enabled.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">Todavía no tiene cursos del catálogo.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {enabled.map((c) => {
              const lic = licenseOf.get(c.id)!;
              return (
                <li key={c.id} className="card flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold">{c.title}</p>
                    <p className="text-sm text-slate-500">
                      De {c.tenants?.name ?? "otra empresa"} · {used.get(c.id) ?? 0} inscritos{lic.seats ? ` de ${lic.seats} cupos` : " · sin límite de cupos"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <form action={saveLicense} className="flex items-center gap-2">
                      <input type="hidden" name="tenant_id" value={id} />
                      <input type="hidden" name="course_id" value={c.id} />
                      <input className="input w-28" name="seats" type="number" min={1} defaultValue={lic.seats ?? ""} placeholder="Sin límite" aria-label="Cupos" />
                      <button className="btn-secondary">Guardar</button>
                    </form>
                    <form action={removeLicense}>
                      <input type="hidden" name="tenant_id" value={id} />
                      <input type="hidden" name="course_id" value={c.id} />
                      <button className="text-sm font-semibold text-red-600" title="Los alumnos ya inscritos conservan su acceso">Quitar</button>
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h2 className="text-lg font-bold">Disponibles en el catálogo ({available.length})</h2>
        {available.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">No hay más cursos publicados en otras empresas.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {available.map((c) => (
              <li key={c.id} className="card flex flex-wrap items-center justify-between gap-3">
                <div>
                  <Link href={`/cursos/${c.slug}`} className="font-semibold hover:text-brand-700">{c.title}</Link>
                  <p className="text-sm text-slate-500">De {c.tenants?.name ?? "otra empresa"}</p>
                </div>
                <form action={saveLicense} className="flex items-center gap-2">
                  <input type="hidden" name="tenant_id" value={id} />
                  <input type="hidden" name="course_id" value={c.id} />
                  <input className="input w-28" name="seats" type="number" min={1} placeholder="Sin límite" aria-label="Cupos" />
                  <button className="btn">Habilitar</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
