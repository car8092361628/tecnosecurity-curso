-- TecnoSecurity: endurecimiento fase 4 (pagos completos o nada, cursos internos y datos fiscales).
-- Aplicar DESPUÉS de 04_correo_verificado_y_mfa.sql (y de cupones.sql y certificado-empresa.sql si los usas).
-- Probar primero en Supabase de pruebas. Es re-ejecutable.
-- Si vuelves a ejecutar multiempresa, instructores, catalogo, creador, empresas, cobros o mejoras, ejecuta este
-- archivo al final: esos scripts devuelven permisos y políticas anteriores.
-- Publica la versión de la app que lo acompaña justo después: la anterior no lee los datos que aquí se cierran.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Pagos ────────────────────────────────────────────────────────────────────────────────────
-- refunded_cents: total devuelto hasta ahora (un reembolso parcial no quita el curso).
-- checked_at: última vez que la conciliación diaria lo comparó con PayPal.
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS refunded_cents int NOT NULL DEFAULT 0;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS checked_at timestamptz;
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_status_check
  CHECK (status IN ('created', 'pending', 'completed', 'refunded', 'failed', 'cancelled'));
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_refunded_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_refunded_check CHECK (refunded_cents BETWEEN 0 AND amount_cents);

-- Una sola orden abierta por alumno y curso: dos pestañas no pueden cobrar dos veces.
UPDATE public.payments p SET status = 'cancelled'
 WHERE p.status = 'created' AND EXISTS (
   SELECT 1 FROM public.payments o
    WHERE o.status = 'created' AND o.user_id = p.user_id AND o.course_id = p.course_id
      AND (o.created_at, o.id) > (p.created_at, p.id));
CREATE UNIQUE INDEX IF NOT EXISTS payments_one_open_order ON public.payments (user_id, course_id) WHERE status = 'created';

-- Confirma un pago cobrado: pago, comisión, cupón e inscripción quedan juntos o no queda nada.
-- Se puede repetir sin efecto. Un pago reembolsado o rechazado nunca vuelve a dar acceso.
CREATE OR REPLACE FUNCTION public.complete_payment(p_payment uuid, p_capture text, p_currency text, p_amount_cents int)
 RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
declare
  v public.payments;
  v_instructor uuid;
  v_share int := 0;
  v_cents int;
  v_coupon uuid;
begin
  select * into v from public.payments where id = p_payment for update;
  if not found then return 'missing'; end if;
  if v.status in ('completed', 'refunded', 'failed') then return v.status; end if;
  if p_currency is distinct from v.currency or p_amount_cents is distinct from v.amount_cents then
    update public.payments set status = 'failed', provider_capture_id = p_capture where id = v.id;
    return 'amount';
  end if;
  select c.instructor_id into v_instructor from public.courses c where c.id = v.course_id;
  if v_instructor is not null then
    select t.instructor_share into v_share from public.tenants t where t.id = v.tenant_id;
  end if;
  v_cents := (v.amount_cents::bigint * coalesce(v_share, 0) / 100)::int;
  update public.payments set
    status = 'completed', provider_capture_id = p_capture, completed_at = now(),
    instructor_id = v_instructor, instructor_share = coalesce(v_share, 0),
    instructor_cents = v_cents, platform_cents = v.amount_cents - v_cents
  where id = v.id;
  -- coupon_id existe solo con cupones.sql.
  v_coupon := (to_jsonb(v) ->> 'coupon_id')::uuid;
  if v_coupon is not null then perform public.redeem_coupon(v_coupon); end if;
  if v.user_id is not null and v.course_id is not null then
    insert into public.enrollments (user_id, course_id, tenant_id)
    values (v.user_id, v.course_id, v.tenant_id) on conflict do nothing;
  end if;
  return 'completed';
end;
$function$;

-- Registra el total devuelto hasta ahora. Si es todo el precio, quita la inscripción; si es una parte, el alumno
-- conserva el curso y la comisión se recalcula sobre lo que quedó. NULL = devolución total (contracargo).
CREATE OR REPLACE FUNCTION public.refund_payment(p_payment uuid, p_total_refunded_cents int)
 RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
declare
  v public.payments;
  v_total int;
  v_cents int;
begin
  select * into v from public.payments where id = p_payment for update;
  if not found then return 'missing'; end if;
  if v.status <> 'completed' then return v.status; end if;
  v_total := least(v.amount_cents, greatest(v.refunded_cents, coalesce(p_total_refunded_cents, v.amount_cents), 0));
  if v_total < v.amount_cents then
    v_cents := ((v.amount_cents - v_total)::bigint * v.instructor_share / 100)::int;
    update public.payments set refunded_cents = v_total, instructor_cents = v_cents,
      platform_cents = v.amount_cents - v_total - v_cents,
      refunded_at = case when v_total > v.refunded_cents then now() else v.refunded_at end
    where id = v.id;
    return 'completed';
  end if;
  update public.payments set status = 'refunded', refunded_cents = v_total, refunded_at = now() where id = v.id;
  delete from public.enrollments e
   where e.user_id = v.user_id and e.course_id = v.course_id
     and not exists (select 1 from public.payments o where o.id <> v.id and o.status = 'completed'
                      and o.user_id = v.user_id and o.course_id = v.course_id);
  return 'refunded';
end;
$function$;

REVOKE EXECUTE ON FUNCTION public.complete_payment(uuid, text, text, int), public.refund_payment(uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_payment(uuid, text, text, int), public.refund_payment(uuid, int) TO service_role;

-- Lo que el servidor de pagos necesita leer: el curso que se compra y el cupón.
GRANT SELECT ON public.courses TO service_role;
DO $$ BEGIN
  IF to_regclass('public.coupons') IS NOT NULL THEN EXECUTE 'GRANT SELECT ON public.coupons TO service_role'; END IF;
END $$;

-- ── 2. Cursos internos ──────────────────────────────────────────────────────────────────────────
-- Los cursos de una empresa cerrada (solo por invitación) los ven sus miembros, los miembros de las empresas que
-- los tienen con licencia y quien ya está inscrito. Los de la academia abierta siguen siendo públicos.
CREATE OR REPLACE FUNCTION public.course_visible(p_course uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
  select exists (
    select 1 from public.courses c join public.tenants t on t.id = c.tenant_id
    where c.id = p_course and c.published and (
      (t.active and t.open_signup)
      or (auth.uid() is not null and (
        public.can_access_course(c.id)
        or exists (select 1 from public.enrollments e where e.user_id = auth.uid() and e.course_id = c.id)))
    )
  );
$function$;
REVOKE EXECUTE ON FUNCTION public.course_visible(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.course_visible(uuid) TO anon, authenticated;

DROP POLICY IF EXISTS "cursos publicados" ON public.courses;
CREATE POLICY "cursos publicados" ON public.courses
  FOR SELECT USING (public.course_visible(id) OR public.is_tenant_admin(tenant_id));

DROP POLICY IF EXISTS "secciones visibles" ON public.sections;
CREATE POLICY "secciones visibles" ON public.sections
  FOR SELECT USING (public.course_visible(course_id) OR public.can_edit_course(course_id));

DROP POLICY IF EXISTS "resenas visibles" ON public.reviews;
CREATE POLICY "resenas visibles" ON public.reviews
  FOR SELECT USING (public.course_visible(course_id) OR user_id = (SELECT auth.uid()) OR public.is_tenant_admin(public.course_tenant(course_id)));

DROP POLICY IF EXISTS "lecciones de cursos publicados" ON public.lessons;
CREATE POLICY "lecciones de cursos publicados" ON public.lessons
  FOR SELECT USING (
    public.can_edit_course(course_id)
    OR (is_preview AND public.course_visible(course_id))
    OR (public.course_published(course_id) AND public.is_enrolled(course_id))
  );

CREATE OR REPLACE FUNCTION public.course_syllabus(p_course uuid)
 RETURNS TABLE (id uuid, title text, "position" int, section_id uuid, kind text, duration_minutes int, is_preview boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select l.id, l.title, l.position, l.section_id, l.kind, l.duration_minutes, l.is_preview
  from public.lessons l
  where l.course_id = p_course
    and (public.course_visible(p_course) or public.can_edit_course(p_course));
$function$;

-- ── 3. Datos fiscales y de cobro ────────────────────────────────────────────────────────────────
-- La fila de la empresa y la del instructor siguen siendo públicas (nombre, logo, biografía), pero por columnas:
-- razón social, documento, comisión y correo de PayPal quedan fuera. Una columna nueva nace oculta: agrégala aquí.
REVOKE SELECT ON public.tenants, public.instructors FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, slug, name, hero_title, hero_subtitle, logo_url, color_from, color_to, cert_prefix, active, created_at, open_signup)
  ON public.tenants TO anon, authenticated;
GRANT SELECT (user_id, tenant_id, slug, display_name, headline, specialty, bio, photo_url, website, status, review_note, created_at, reviewed_at)
  ON public.instructors TO anon, authenticated;

-- Datos reservados de las empresas que administra quien pregunta (todas, si es el superadministrador).
-- to_jsonb: legal_name, id_type e id_number existen solo con certificado-empresa.sql.
CREATE OR REPLACE FUNCTION public.tenant_private(p_tenant uuid DEFAULT NULL)
 RETURNS TABLE (tenant_id uuid, instructor_share int, legal_name text, id_type text, id_number text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
  select t.id, t.instructor_share, coalesce(to_jsonb(t) ->> 'legal_name', ''),
         coalesce(to_jsonb(t) ->> 'id_type', ''), coalesce(to_jsonb(t) ->> 'id_number', '')
  from public.tenants t
  where (p_tenant is null or t.id = p_tenant) and public.is_tenant_admin(t.id);
$function$;
REVOKE EXECUTE ON FUNCTION public.tenant_private(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tenant_private(uuid) TO authenticated;

-- El certificado sí muestra quién lo emitió: se entrega solo a quien tiene un código válido de esa empresa.
CREATE OR REPLACE FUNCTION public.certificate_issuer(p_code text, p_tenant uuid)
 RETURNS TABLE (legal_name text, id_type text, id_number text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
  select coalesce(to_jsonb(t) ->> 'legal_name', ''), coalesce(to_jsonb(t) ->> 'id_type', ''), coalesce(to_jsonb(t) ->> 'id_number', '')
  from public.tenants t
  where t.id = p_tenant and exists (select 1 from public.certificates c where c.tenant_id = t.id and c.code = p_code);
$function$;
REVOKE EXECUTE ON FUNCTION public.certificate_issuer(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.certificate_issuer(text, uuid) TO anon, authenticated;
COMMIT;
