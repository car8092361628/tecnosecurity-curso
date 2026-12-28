import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { mfaState } from "@/lib/mfa";
import { toCsv } from "@/lib/csv";
import { assignmentAverage, loadGradebook } from "@/lib/gradebook";

export async function GET(_request: Request, ctx: RouteContext<"/api/calificaciones/[courseId]">) {
  const { courseId } = await ctx.params;
  const { supabase, user } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Inicia sesión" }, { status: 401 });
  if ((await mfaState(supabase)).current !== "aal2") return NextResponse.json({ error: "Escribe el código de tu app autenticadora" }, { status: 403 });
  const { data: canEdit } = await supabase.rpc("can_edit_course", { p_course: courseId });
  if (!canEdit) return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
  const [{ rows, tasks }, { data: course }] = await Promise.all([
    loadGradebook(supabase, courseId),
    supabase.from("courses").select("slug").eq("id", courseId).maybeSingle(),
  ]);
  const csv = toCsv([
    ["Nombre", "Apellido", "Correo", "Empresa", "Inscrito el", "Lecciones vistas", "Lecciones totales", ...tasks.map((t) => `Tarea: ${t.title}`), "Promedio tareas", "Mejor nota examen", "Aprobó examen", "Certificado"],
    ...rows.map((r) => [
      r.first_name,
      r.last_name,
      r.email,
      r.tenant_name,
      r.enrolled_at?.slice(0, 10),
      r.lessons_done,
      r.lessons_total,
      ...tasks.map((t) => (t.id in r.assignments ? (r.assignments[t.id] ?? "Por calificar") : "")),
      assignmentAverage(r, tasks),
      r.exam_score,
      r.exam_passed ? "Sí" : "No",
      r.certificate_code,
    ]),
  ]);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="calificaciones-${course?.slug ?? "curso"}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
