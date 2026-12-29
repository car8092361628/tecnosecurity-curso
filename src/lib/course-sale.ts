import { getCurrentUser } from "@/lib/auth";
import { parseCart } from "@/lib/cart-ids";

/** Cursos que pide la compra: `courseIds` (carrito) o `courseId` (un solo curso). */
export function requestedCourses(body: { courseId?: unknown; courseIds?: unknown }) {
  return parseCart((Array.isArray(body.courseIds) ? body.courseIds : [body.courseId]).map(String).join("."));
}

/**
 * Cursos pagados del sitio actual que el usuario puede comprar juntos (o un error listo para responder).
 * Si uno solo no se puede comprar, no se vende ninguno: el alumno debe ver el total correcto antes de pagar.
 */
export async function saleContextAll(courseIds: string[]) {
  const { supabase, user, tenant, isMember } = await getCurrentUser();
  if (!user) return { error: "Inicia sesión para comprar.", status: 401 } as const;
  const many = courseIds.length > 1;
  const { data } = await supabase
    .from("courses")
    .select("id, title, slug, price_cents, currency, published, tenant_id")
    .in("id", courseIds)
    .eq("tenant_id", tenant.id);
  const courses = courseIds.flatMap((id) => (data ?? []).find((c) => c.id === id && c.published && c.price_cents > 0) ?? []);
  if (!courses.length || courses.length !== courseIds.length)
    return { error: many ? "Uno de los cursos ya no está a la venta. Recarga la página para ver tu carrito al día." : "Este curso no está a la venta.", status: 400 } as const;
  // Sin ser miembro de la empresa no se puede abrir el curso: no se cobra algo que no se podrá usar.
  if (!isMember) return { error: "Este curso es solo para miembros de la empresa.", status: 403 } as const;
  const { data: enrolled, error } = await supabase.from("enrollments").select("course_id").eq("user_id", user.id).in("course_id", courseIds).limit(1);
  if (error) return { error: "No se pudo registrar la compra.", status: 500 } as const;
  if (enrolled.length) return { error: many ? "Ya tienes uno de estos cursos. Recarga la página para ver tu carrito al día." : "Ya estás inscrito en este curso.", status: 409 } as const;
  return { user, tenant, courses } as const;
}

/** Lo mismo para un solo curso. */
export async function saleContext(courseId: unknown) {
  const ctx = await saleContextAll(requestedCourses({ courseId }));
  return ctx.error !== undefined ? ctx : ({ user: ctx.user, tenant: ctx.tenant, course: ctx.courses[0] } as const);
}
