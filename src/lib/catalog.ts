import type { SupabaseClient } from "@supabase/supabase-js";
import type { CourseCardData } from "@/components/course-card";

type Stat = { course_id: string; rating_avg: number | null; rating_count: number; students: number };

/** Junta a los cursos sus estrellas, alumnos y nombre del instructor (también en cursos del catálogo de otra empresa). */
export async function withCatalogData(
  supabase: SupabaseClient,
  tenantId: string,
  courses: (Omit<CourseCardData, "instructor" | "rating_avg" | "rating_count" | "students"> & { instructor_id?: string | null })[],
) {
  const instructorIds = [...new Set(courses.map((c) => c.instructor_id).filter((x): x is string => Boolean(x)))];
  const [{ data: stats }, { data: instructors }] = await Promise.all([
    supabase.rpc("course_stats", { p_tenant: tenantId }),
    instructorIds.length
      ? supabase.from("instructors").select("user_id, display_name").eq("status", "approved").in("user_id", instructorIds)
      : Promise.resolve({ data: [] as { user_id: string; display_name: string }[] }),
  ]);
  const statOf = new Map(((stats ?? []) as Stat[]).map((s) => [s.course_id, s]));
  const nameOf = new Map((instructors ?? []).map((i) => [i.user_id, i.display_name]));
  return courses.map((c) => {
    const s = statOf.get(c.id);
    return {
      ...c,
      instructor: c.instructor_id ? nameOf.get(c.instructor_id) ?? null : null,
      rating_avg: s?.rating_avg ?? null,
      rating_count: s?.rating_count ?? 0,
      students: s?.students ?? 0,
    };
  });
}
