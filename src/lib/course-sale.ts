import { getCurrentUser } from "@/lib/auth";

/** Curso pagado del sitio actual que el usuario puede comprar (o un error listo para responder). */
export async function saleContext(courseId: unknown) {
  const { supabase, user, tenant, isMember } = await getCurrentUser();
  if (!user) return { error: "Inicia sesión para comprar.", status: 401 } as const;
  const { data: course } = await supabase
    .from("courses")
    .select("id, title, slug, price_cents, currency, published, tenant_id")
    .eq("id", String(courseId ?? ""))
    .eq("tenant_id", tenant.id)
    .maybeSingle();
  if (!course || !course.published || course.price_cents <= 0) return { error: "Este curso no está a la venta.", status: 400 } as const;
  // Sin ser miembro de la empresa no se puede abrir el curso: no se cobra algo que no se podrá usar.
  if (!isMember) return { error: "Este curso es solo para miembros de la empresa.", status: 403 } as const;
  const { data: enrolled } = await supabase.from("enrollments").select("course_id").eq("course_id", course.id).eq("user_id", user.id).maybeSingle();
  if (enrolled) return { error: "Ya estás inscrito en este curso.", status: 409 } as const;
  return { user, tenant, course } as const;
}
