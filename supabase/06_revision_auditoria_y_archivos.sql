-- TecnoSecurity: endurecimiento fase 5 (revisión de cursos, registro de auditoría y conservación de documentos).
-- Aplicar DESPUÉS de 05_pagos_y_datos_publicos.sql. Probar primero en Supabase de pruebas. Es re-ejecutable.
-- Si vuelves a ejecutar instructores, catalogo, creador, empresas, cobros o 05, ejecuta este archivo al final.
-- Antes de aplicarlo, mira si algún curso ya publicado quedaría oculto por estar en revisión:
--   select id, title, review_status from public.courses where published and review_status in ('review', 'returned');
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Un curso aprobado que cambia vuelve a revisión ───────────────────────────────────────────
-- Mientras se revisa: los inscritos siguen estudiando; el público no lo ve y nadie nuevo se inscribe ni compra.

CREATE OR REPLACE FUNCTION public.course_visible(p_course uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
  select exists (
    select 1 from public.courses c join public.tenants t on t.id = c.tenant_id
    where c.id = p_course and c.published and (
      (c.review_status not in ('review', 'returned') and (
        (t.active and t.open_signup)
        or (auth.uid() is not null and public.can_access_course(c.id))))
      or (auth.uid() is not null
          and exists (select 1 from public.enrollments e where e.user_id = auth.uid() and e.course_id = c.id))
    )
  );
$function$;

CREATE OR REPLACE FUNCTION public.protect_course_review()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
declare
  -- Lo que decide la revisión, o no cambia lo que se ofrece.
  v_skip text[] := array['published', 'review_status', 'review_note', 'sequential', 'estimated_hours'];
begin
  if auth.uid() is null or public.is_tenant_admin(new.tenant_id) then
    -- Publicar a mano un curso pendiente equivale a aprobarlo.
    if tg_op = 'UPDATE' and new.published and not old.published
       and new.review_status in ('review', 'returned') and new.review_status = old.review_status then
      new.review_status := 'approved';
      new.review_note := '';
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.instructor_id := auth.uid();
    new.published := false;
    new.review_status := 'draft';
    new.review_note := '';
    return new;
  end if;
  new.instructor_id := old.instructor_id;
  new.tenant_id := old.tenant_id;
  new.published := old.published;
  new.review_note := old.review_note;
  if new.review_status <> old.review_status and new.review_status <> 'review' then
    raise exception 'Solo puedes enviar el curso a revisión';
  end if;
  if old.review_status = 'approved' and to_jsonb(new) - v_skip is distinct from to_jsonb(old) - v_skip then
    new.review_status := 'review';
  end if;
  return new;
end;
$function$;

-- Las lecciones, secciones y exámenes también forman parte de lo aprobado.
-- No cuentan el orden, las fechas ni el enlace de una clase en vivo, que cambian durante el curso.
CREATE OR REPLACE FUNCTION public.content_needs_review()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
declare
  v_skip text[] := array['position', 'section_id', 'duration_minutes', 'live_at', 'due_at'];
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_course uuid;
begin
  if auth.uid() is null then return null; end if;
  if v_new ->> 'kind' = 'en_vivo' and v_old ->> 'kind' = 'en_vivo' then v_skip := v_skip || 'video_url'::text; end if;
  if tg_op = 'UPDATE' and v_new - v_skip is not distinct from v_old - v_skip then return null; end if;
  if tg_table_name = 'exam_questions' then
    select course_id into v_course from public.exams where id = (v_row ->> 'exam_id')::uuid;
  else
    v_course := (v_row ->> 'course_id')::uuid;
  end if;
  update public.courses c set review_status = 'review'
   where c.id = v_course and c.review_status = 'approved' and not public.is_tenant_admin(c.tenant_id);
  return null;
end;
$function$;
DROP TRIGGER IF EXISTS content_needs_review ON public.lessons;
CREATE TRIGGER content_needs_review AFTER INSERT OR UPDATE OR DELETE ON public.lessons
  FOR EACH ROW EXECUTE FUNCTION public.content_needs_review();
DROP TRIGGER IF EXISTS content_needs_review ON public.sections;
CREATE TRIGGER content_needs_review AFTER INSERT OR UPDATE OR DELETE ON public.sections
  FOR EACH ROW EXECUTE FUNCTION public.content_needs_review();
DROP TRIGGER IF EXISTS content_needs_review ON public.exams;
CREATE TRIGGER content_needs_review AFTER INSERT OR UPDATE OR DELETE ON public.exams
  FOR EACH ROW EXECUTE FUNCTION public.content_needs_review();
DROP TRIGGER IF EXISTS content_needs_review ON public.exam_questions;
CREATE TRIGGER content_needs_review AFTER INSERT OR UPDATE OR DELETE ON public.exam_questions
  FOR EACH ROW EXECUTE FUNCTION public.content_needs_review();

-- Nadie se inscribe en un curso que se está revisando. Un pago ya cobrado (lo registra el servidor) sí inscribe.
CREATE OR REPLACE FUNCTION public.enrollment_needs_approved_course()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
begin
  if auth.uid() is not null
     and exists (select 1 from public.courses where id = new.course_id and review_status in ('review', 'returned'))
     and not exists (select 1 from public.enrollments where user_id = new.user_id and course_id = new.course_id) then
    raise exception 'Este curso está en revisión. Intenta más tarde';
  end if;
  return new;
end;
$function$;
DROP TRIGGER IF EXISTS enrollment_needs_approved_course ON public.enrollments;
CREATE TRIGGER enrollment_needs_approved_course BEFORE INSERT ON public.enrollments
  FOR EACH ROW EXECUTE FUNCTION public.enrollment_needs_approved_course();

-- ── 2. Registro de auditoría ────────────────────────────────────────────────────────────────────
-- Quién cambió roles, certificados, pagos a instructores, comisiones, cupones y publicación, y cuándo.
-- Se escribe solo desde los triggers. Nadie lo edita ni lo borra desde la aplicación, tampoco el superadministrador.
CREATE TABLE IF NOT EXISTS public.audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  actor uuid,            -- null: el sistema (pagos, tareas programadas) o alguien desde el panel de Supabase
  tenant_id uuid,
  entity text NOT NULL,
  entity_id text NOT NULL DEFAULT '',
  action text NOT NULL CHECK (action IN ('insert', 'update', 'delete')),
  changes jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS audit_log_recent_idx ON public.audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_tenant_idx ON public.audit_log (tenant_id, created_at DESC);
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audit_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.audit_log TO authenticated, service_role;
DROP POLICY IF EXISTS "admin ve auditoria" ON public.audit_log;
CREATE POLICY "admin ve auditoria" ON public.audit_log FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (tenant_id IS NOT NULL AND public.is_tenant_admin(tenant_id)));

CREATE OR REPLACE FUNCTION public.audit_log_is_append_only()
 RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $function$
begin
  raise exception 'El registro de auditoría no se puede modificar';
end;
$function$;
DROP TRIGGER IF EXISTS audit_log_no_changes ON public.audit_log;
CREATE TRIGGER audit_log_no_changes BEFORE UPDATE OR DELETE OR TRUNCATE ON public.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION public.audit_log_is_append_only();

-- Argumentos: las columnas que se registran. Con "~" se anota que cambió, sin guardar el dato (es personal).
CREATE OR REPLACE FUNCTION public.audit_change()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
declare
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}' end;
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}' end;
  v_row jsonb := case when tg_op = 'DELETE' then v_old else v_new end;
  v_changes jsonb := '{}';
  v_arg text;
  v_col text;
begin
  -- Altas y bajas normales de alumnos: no son una decisión administrativa.
  if tg_table_name = 'memberships' and v_row ->> 'role' = 'student'
     and (tg_op = 'INSERT' or (tg_op = 'DELETE' and (auth.uid() is null or auth.uid()::text = v_row ->> 'user_id'))) then
    return null;
  end if;
  foreach v_arg in array tg_argv loop
    v_col := ltrim(v_arg, '~');
    if v_new -> v_col is distinct from v_old -> v_col then
      v_changes := v_changes || jsonb_build_object(v_col, case
        when v_arg like '~%' then to_jsonb('(dato personal)'::text)
        when tg_op = 'UPDATE' then jsonb_build_array(v_old -> v_col, v_new -> v_col)
        else v_row -> v_col end);
    end if;
  end loop;
  if tg_op = 'UPDATE' and v_changes = '{}' then return null; end if;
  insert into public.audit_log (actor, tenant_id, entity, entity_id, action, changes) values (
    auth.uid(),
    case when tg_table_name = 'tenants' then (v_row ->> 'id')::uuid else (v_row ->> 'tenant_id')::uuid end,
    tg_table_name, coalesce(v_row ->> 'id', v_row ->> 'user_id', ''), lower(tg_op), v_changes);
  return null;
end;
$function$;

DROP TRIGGER IF EXISTS audit_change ON public.memberships;
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON public.memberships
  FOR EACH ROW EXECUTE FUNCTION public.audit_change('user_id', 'role');
DROP TRIGGER IF EXISTS audit_change ON public.profiles;
CREATE TRIGGER audit_change AFTER UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.audit_change('is_admin', 'is_super_admin');
DROP TRIGGER IF EXISTS audit_change ON public.instructors;
CREATE TRIGGER audit_change AFTER UPDATE OR DELETE ON public.instructors
  FOR EACH ROW EXECUTE FUNCTION public.audit_change('status', '~payout_email');
DROP TRIGGER IF EXISTS audit_change ON public.certificates;
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON public.certificates
  FOR EACH ROW EXECUTE FUNCTION public.audit_change('code', 'user_id', 'course_title', 'modality', 'hours', 'issued_at', 'expires_at', 'revoked', '~first_name', '~last_name');
DROP TRIGGER IF EXISTS audit_change ON public.payouts;
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON public.payouts
  FOR EACH ROW EXECUTE FUNCTION public.audit_change('instructor_id', 'amount_cents', 'currency', 'paid_at', 'note');
DROP TRIGGER IF EXISTS audit_change ON public.tenants;
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.audit_change('slug', 'name', 'active', 'open_signup', 'instructor_share', 'cert_prefix', 'legal_name', 'id_type', 'id_number');
DROP TRIGGER IF EXISTS audit_change ON public.courses;
CREATE TRIGGER audit_change AFTER UPDATE OR DELETE ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.audit_change('title', 'published', 'review_status', 'price_cents', 'instructor_id');
DO $$ BEGIN
  IF to_regclass('public.coupons') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS audit_change ON public.coupons;
    CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON public.coupons
      FOR EACH ROW EXECUTE FUNCTION public.audit_change('code', 'course_id', 'percent_off', 'amount_off_cents', 'max_uses', 'expires_at', 'active');
  END IF;
END $$;

-- ── 3. Plazo de conservación de los documentos de solicitudes ───────────────────────────────────
-- Lista lo que ya venció; la tarea diaria /api/cron/documentos lo borra del almacenamiento y luego de la tabla.
-- Los plazos los pasa la aplicación (src/lib/retencion.ts), los mismos que muestra la política de privacidad.
--   abiertas: borradores, devueltas y rechazadas, contados desde el último movimiento.
--   aprobadas: aprobadas y suspendidas, contados desde la aprobación o la última revalidación.
--   Las solicitudes que esperan nuestra respuesta (enviadas o en revisión) nunca vencen.
--   huérfanos: archivos que ya no pertenecen a ninguna solicitud ni título (subidas a medias), a los 7 días.
CREATE OR REPLACE FUNCTION public.expired_documents(p_open_days int, p_approved_days int, p_limit int DEFAULT 200)
 RETURNS TABLE(bucket text, path text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
  select * from (
    select 'application-files'::text, f.path
    from public.application_files f join public.applications a on a.id = f.application_id
    where (a.status in ('draft', 'needs_changes', 'rejected')
           and greatest(a.updated_at, a.reviewed_at, f.created_at) < now() - make_interval(days => greatest(p_open_days, 30)))
       or (a.status in ('approved', 'suspended')
           and greatest(a.approved_at, a.last_revalidated_at, a.reviewed_at, f.created_at) < now() - make_interval(days => greatest(p_approved_days, 30)))
    union all
    select o.bucket_id, o.name from storage.objects o
    where o.created_at < now() - interval '7 days' and (
      (o.bucket_id = 'application-files' and not exists (select 1 from public.application_files f where f.path = o.name))
      or (o.bucket_id = 'academic-files' and not exists (select 1 from public.academic_records r where r.document_path = o.name)))
  ) x limit least(greatest(p_limit, 1), 1000);
$function$;

-- Se llama cuando el archivo ya no está en el almacenamiento.
CREATE OR REPLACE FUNCTION public.forget_documents(p_paths text[])
 RETURNS int LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
declare v_count int;
begin
  delete from public.application_files f where f.path = any(p_paths)
    and not exists (select 1 from storage.objects o where o.bucket_id = 'application-files' and o.name = f.path);
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

-- ── 4. Permisos de las funciones ────────────────────────────────────────────────────────────────
REVOKE EXECUTE ON FUNCTION public.expired_documents(int, int, int), public.forget_documents(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expired_documents(int, int, int), public.forget_documents(text[]) TO service_role;
REVOKE EXECUTE ON FUNCTION public.protect_course_review(), public.content_needs_review(), public.enrollment_needs_approved_course(),
  public.audit_change(), public.audit_log_is_append_only() FROM PUBLIC, anon, authenticated;
-- Las tablas y funciones creadas después de 01_permisos.sql (por ejemplo, cupones) quedan con los mismos límites.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT p.oid::regprocedure AS f FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype = 'trigger'::regtype LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.f);
  END LOOP;
  FOR r IN SELECT c.oid::regclass AS t FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') LOOP
    EXECUTE format('REVOKE TRUNCATE, REFERENCES, TRIGGER%s ON %s FROM anon, authenticated',
      CASE WHEN current_setting('server_version_num')::int >= 170000 THEN ', MAINTAIN' ELSE '' END, r.t);
  END LOOP;
END $$;
COMMIT;
