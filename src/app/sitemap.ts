import type { MetadataRoute } from "next";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { currentOrigin, getTenant } from "@/lib/tenant";
import { tenantCourses } from "@/lib/tenant-courses";

/** Mapa del sitio de la empresa que se visita: inicio, catálogo, cursos publicados e instructores. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = await currentOrigin();
  const base: MetadataRoute.Sitemap = [
    { url: `${origin}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${origin}/cursos`, changeFrequency: "daily", priority: 0.9 },
    { url: `${origin}/verificar`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${origin}/ensenar`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${origin}/empresas`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${origin}/registro`, changeFrequency: "monthly", priority: 0.5 },
  ];
  if (!isSupabaseConfigured()) return base;
  const supabase = await createClient();
  const tenant = await getTenant();
  const { ids } = await tenantCourses(supabase, tenant.id);
  const [{ data: courses }, { data: instructors }] = await Promise.all([
    ids.length ? supabase.from("courses").select("slug, created_at").in("id", ids).eq("published", true) : Promise.resolve({ data: [] }),
    supabase.from("instructors").select("slug").eq("tenant_id", tenant.id).eq("status", "approved"),
  ]);
  return [
    ...base,
    ...((courses ?? []) as { slug: string; created_at: string }[]).map((c) => ({ url: `${origin}/cursos/${c.slug}`, lastModified: c.created_at, changeFrequency: "weekly" as const, priority: 0.8 })),
    ...((instructors ?? []) as { slug: string }[]).map((i) => ({ url: `${origin}/instructores/${i.slug}`, changeFrequency: "monthly" as const, priority: 0.5 })),
  ];
}
