import type { SupabaseClient } from "@supabase/supabase-js";
import { siteLink } from "@/lib/tenant";

export type Step = { title: string; text: string; done: boolean; href: string; action: string };
export type Track = { kind: "company" | "instructor"; slug: string; name: string; steps: Step[] };

const DEFAULT_FROM = "#0466b1";
const DEFAULT_TO = "#019a40";

type TenantRow = { id: string; slug: string; name: string; logo_url: string | null; color_from: string; color_to: string; hero_subtitle: string };
type InstructorRow = {
  tenant_id: string;
  headline: string;
  bio: string;
  photo_url: string | null;
  tenants: { slug: string; name: string } | null;
};

/** Pasos para dejar lista cada empresa que administra el usuario y cada perfil de instructor aprobado. */
export async function getOnboarding(supabase: SupabaseClient, userId: string): Promise<Track[]> {
  const [{ data: adminOf }, { data: instructorData }] = await Promise.all([
    supabase.from("memberships").select("tenant_id").eq("user_id", userId).eq("role", "admin"),
    supabase
      .from("instructors")
      .select("tenant_id, headline, bio, photo_url, tenants(slug, name)")
      .eq("user_id", userId)
      .eq("status", "approved"),
  ]);

  const tenantIds = (adminOf ?? []).map((m) => m.tenant_id as string);
  const { data: tenantData } = tenantIds.length
    ? await supabase.from("tenants").select("id, slug, name, logo_url, color_from, color_to, hero_subtitle").in("id", tenantIds)
    : { data: [] };

  const companies = await Promise.all(
    ((tenantData ?? []) as TenantRow[]).map(async (t): Promise<Track> => {
      const [{ count: courses }, { count: published }, { count: members }, { count: invites }] = await Promise.all([
        supabase.from("courses").select("id", { count: "exact", head: true }).eq("tenant_id", t.id),
        supabase.from("courses").select("id", { count: "exact", head: true }).eq("tenant_id", t.id).eq("published", true),
        supabase.from("memberships").select("user_id", { count: "exact", head: true }).eq("tenant_id", t.id),
        supabase.from("invitations").select("id", { count: "exact", head: true }).eq("tenant_id", t.id),
      ]);
      const go = (path: string) => siteLink(t.slug, path);
      return {
        kind: "company",
        slug: t.slug,
        name: t.name,
        steps: [
          { title: "Sube tu logo", text: "Aparece arriba en tu sitio y en tus certificados.", done: Boolean(t.logo_url), href: go("/admin/empresa"), action: "Subir logo" },
          { title: "Elige tus colores", text: "Escoge una de las paletas o tus colores de marca.", done: t.color_from.toLowerCase() !== DEFAULT_FROM || t.color_to.toLowerCase() !== DEFAULT_TO, href: go("/admin/empresa"), action: "Elegir colores" },
          { title: "Presenta tu sitio", text: "Escribe el título y el subtítulo de tu portada.", done: t.hero_subtitle.trim() !== "", href: go("/admin/empresa"), action: "Escribir portada" },
          { title: "Crea tu primer curso", text: "Agrega secciones, lecciones, videos y archivos.", done: (courses ?? 0) > 0, href: go("/admin"), action: "Crear curso" },
          { title: "Publica un curso", text: "Cuando esté listo, márcalo como publicado.", done: (published ?? 0) > 0, href: go("/admin"), action: "Ver mis cursos" },
          { title: "Invita a tu equipo", text: "Agrega alumnos por correo o sube una lista en CSV.", done: (members ?? 0) > 1 || (invites ?? 0) > 0, href: go("/admin/alumnos"), action: "Invitar" },
        ],
      };
    }),
  );

  const instructors = await Promise.all(
    ((instructorData ?? []) as unknown as InstructorRow[]).map(async (i): Promise<Track> => {
      const slug = i.tenants?.slug ?? "";
      const [{ count: courses }, { count: sent }, { data: balances }] = await Promise.all([
        supabase.from("courses").select("id", { count: "exact", head: true }).eq("tenant_id", i.tenant_id).eq("instructor_id", userId),
        supabase.from("courses").select("id", { count: "exact", head: true }).eq("tenant_id", i.tenant_id).eq("instructor_id", userId).in("review_status", ["review", "approved"]),
        // El correo de PayPal no se lee de la tabla pública: la función lo entrega solo a su dueño.
        supabase.rpc("instructor_balances", { p_tenant: i.tenant_id }),
      ]);
      const go = (path: string) => siteLink(slug, path);
      return {
        kind: "instructor",
        slug,
        name: i.tenants?.name ?? "",
        steps: [
          { title: "Agrega tu foto", text: "Los alumnos confían más en un instructor con rostro.", done: Boolean(i.photo_url), href: go("/ensenar"), action: "Agregar foto" },
          { title: "Completa tu perfil", text: "Un titular corto y una biografía de al menos 100 caracteres.", done: i.headline.trim() !== "" && i.bio.trim().length >= 100, href: go("/ensenar"), action: "Editar perfil" },
          { title: "Configura tu PayPal", text: "El correo de PayPal donde recibirás tus pagos.", done: ((balances ?? []) as { instructor_id: string; payout_email: string | null }[]).some((b) => b.instructor_id === userId && b.payout_email), href: go("/instructor/ventas"), action: "Configurar" },
          { title: "Crea tu primer curso", text: "Arma las secciones y sube tus lecciones.", done: (courses ?? 0) > 0, href: go("/instructor"), action: "Crear curso" },
          { title: "Envía tu curso a revisión", text: "Lo revisamos y, si está bien, se publica en el catálogo.", done: (sent ?? 0) > 0, href: go("/instructor"), action: "Ver mis cursos" },
        ],
      };
    }),
  );

  return [...companies, ...instructors];
}

export const doneCount = (t: Track) => t.steps.filter((s) => s.done).length;
export const isComplete = (t: Track) => doneCount(t) === t.steps.length;
