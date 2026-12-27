-- TecnoSecurity: endurecimiento SQL fase 1B (inscripciones, exámenes, concurrencia).
-- Ejecutar tras mejoras.sql y fase 1A. No desplegar sin validar el flujo de cursos.
-- Conserva las inscripciones legítimas (compra, inscripción gratuita, grupo, asignación autorizada).
-- No implementa aún una política nueva de reembolsos ni prueba asistencia a una lección.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.is_enrolled(p_course uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.enrollments e
    JOIN public.courses c ON c.id=e.course_id
    JOIN public.tenants owner_tenant ON owner_tenant.id=c.tenant_id AND owner_tenant.active
    JOIN public.tenants enrolled_tenant ON enrolled_tenant.id=e.tenant_id AND enrolled_tenant.active
    JOIN public.memberships m ON m.tenant_id=e.tenant_id AND m.user_id=e.user_id
    WHERE e.user_id=auth.uid() AND e.course_id=p_course AND c.published
      AND public.course_in_tenant(e.course_id,e.tenant_id)
  );
$function$;

-- El alumno conserva su historial y puede desmarcar; solo puede marcar lecciones de una inscripción vigente.
DROP POLICY IF EXISTS "progreso propio" ON public.progress;
DROP POLICY IF EXISTS "progreso propio lectura" ON public.progress;
DROP POLICY IF EXISTS "progreso propio alta" ON public.progress;
DROP POLICY IF EXISTS "progreso propio cambio" ON public.progress;
DROP POLICY IF EXISTS "progreso propio borrado" ON public.progress;
CREATE POLICY "progreso propio lectura" ON public.progress FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY "progreso propio alta" ON public.progress FOR INSERT TO authenticated WITH CHECK (
  user_id = (SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.lessons l WHERE l.id=progress.lesson_id AND public.is_enrolled(l.course_id)
  )
);
CREATE POLICY "progreso propio cambio" ON public.progress FOR UPDATE TO authenticated
USING (user_id = (SELECT auth.uid())) WITH CHECK (
  user_id = (SELECT auth.uid()) AND EXISTS (
    SELECT 1 FROM public.lessons l WHERE l.id=progress.lesson_id AND public.is_enrolled(l.course_id)
  )
);
CREATE POLICY "progreso propio borrado" ON public.progress FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.start_exam_attempt(p_exam uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_questions uuid[];
  v_user uuid := auth.uid();
  v_exam public.exams;
  v_course public.courses;
  v_attempt uuid;
  v_used int;
  v_total int;
  v_done int;
begin
  if v_user is null then raise exception 'Debes iniciar sesión'; end if;
  select * into v_exam from public.exams where id = p_exam;
  if v_exam.id is null then raise exception 'Examen no encontrado'; end if;
  select * into v_course from public.courses where id = v_exam.course_id;
  if not (v_exam.published and v_course.published) then raise exception 'Este examen no está disponible'; end if;
  -- Serializa intentos concurrentes del mismo alumno y curso.
  perform 1 from public.enrollments where user_id = v_user and course_id = v_course.id for update;
  if not found or not public.is_enrolled(v_course.id) then
    raise exception 'Inscripción válida requerida';
  end if;
  if not exists (select 1 from public.exam_questions where exam_id = p_exam) then
    raise exception 'El examen todavía no tiene preguntas';
  end if;
  if exists (select 1 from public.exam_attempts where exam_id = p_exam and user_id = v_user and passed) then
    raise exception 'Ya aprobaste este examen';
  end if;

  -- Si hay un intento abierto y con tiempo, se continúa ese
  select id into v_attempt from public.exam_attempts
  where exam_id = p_exam and user_id = v_user and submitted_at is null and deadline > now()
  order by started_at desc limit 1;
  if v_attempt is not null then return v_attempt; end if;

  if v_exam.requires_lessons then
    select count(*) into v_total from public.lessons where course_id = v_course.id;
    select count(*) into v_done from public.progress p join public.lessons l on l.id = p.lesson_id
      where p.user_id = v_user and l.course_id = v_course.id;
    if v_done < v_total then raise exception 'Primero completa todas las lecciones del curso'; end if;
  end if;

  select count(*) into v_used from public.exam_attempts where exam_id = p_exam and user_id = v_user;
  if v_used >= v_exam.max_attempts then raise exception 'Ya usaste todos tus intentos'; end if;

  -- Preguntas al azar del banco (todas si el examen no fija una cantidad), en orden aleatorio.
  select array_agg(s.id) into v_questions
  from (select q.id from public.exam_questions q where q.exam_id = p_exam
        order by random() limit coalesce(v_exam.questions_per_attempt, 1000)) s;

  insert into public.exam_attempts (exam_id, user_id, deadline, question_ids)
  values (p_exam, v_user, now() + make_interval(mins => v_exam.time_limit_minutes), v_questions)
  returning id into v_attempt;
  return v_attempt;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.exam_attempt_questions(p_attempt uuid)
 RETURNS TABLE(id uuid, "position" integer, prompt text, options jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select q.id, q.position, q.prompt, q.options
  from public.exam_attempts a
  join public.exams e on e.id = a.exam_id
  join public.exam_questions q on q.exam_id = a.exam_id
  where a.id = p_attempt and a.user_id = auth.uid() and a.submitted_at is null
    and e.published and public.is_enrolled(e.course_id)
    and (a.question_ids is null or q.id = any(a.question_ids))
  order by coalesce(array_position(a.question_ids, q.id), q.position), q.created_at;
$function$
;

CREATE OR REPLACE FUNCTION public.submit_exam_attempt(p_attempt uuid, p_answers jsonb)
 RETURNS TABLE(score integer, passed boolean, certificate_code text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
  v_attempt public.exam_attempts;
  v_exam public.exams;
  v_course public.courses;
  v_tenant public.tenants;
  v_profile public.profiles;
  v_answers jsonb := coalesce(p_answers, '{}'::jsonb);
  v_total int;
  v_correct int;
  v_score int;
  v_passed boolean;
  v_code text;
  v_try int;
begin
  select * into v_attempt from public.exam_attempts a where a.id = p_attempt for update;
  if v_attempt.id is null or v_attempt.user_id is distinct from v_user then raise exception 'Intento no encontrado'; end if;
  if v_attempt.submitted_at is not null then
    return query select v_attempt.score, v_attempt.passed, v_attempt.certificate_code;
    return;
  end if;
  if jsonb_typeof(v_answers) <> 'object' then v_answers := '{}'::jsonb; end if;
  if now() > v_attempt.deadline + interval '2 minutes' then v_answers := '{}'::jsonb; end if;

  select * into v_exam from public.exams e where e.id = v_attempt.exam_id;
  select * into v_course from public.courses c where c.id = v_exam.course_id;
  perform 1 from public.enrollments where user_id = v_user and course_id = v_course.id for update;
  if not found or v_exam.published is not true or not public.is_enrolled(v_course.id) then
    raise exception 'Inscripción válida requerida';
  end if;

  select count(*),
         count(*) filter (where (v_answers ->> q.id::text) ~ '^\d+$' and (v_answers ->> q.id::text)::int = q.correct_index)
    into v_total, v_correct
  from public.exam_questions q
  where q.exam_id = v_exam.id and (v_attempt.question_ids is null or q.id = any(v_attempt.question_ids));

  v_score := case when v_total = 0 then 0 else round(v_correct * 100.0 / v_total) end;
  v_passed := v_score >= v_exam.pass_score;

  if v_passed then
    select c.code into v_code from public.certificates c
    where c.user_id = v_user and c.course_id = v_course.id and not c.revoked
    order by c.issued_at desc limit 1;
    if v_code is null then
      select * into v_tenant from public.tenants t where t.id = v_course.tenant_id;
      select * into v_profile from public.profiles p where p.id = v_user;
      for v_try in 1..5 loop
        v_code := public.new_certificate_code(v_tenant.cert_prefix);
        begin
          insert into public.certificates
            (code, user_id, first_name, last_name, course_id, course_title, modality, hours, tenant_id)
          values
            (v_code, v_user, coalesce(nullif(v_profile.first_name, ''), 'Alumno'), coalesce(v_profile.last_name, ''),
             v_course.id, v_course.title, v_exam.modality, v_exam.hours, v_course.tenant_id);
          exit;
        exception when unique_violation then
          v_code := null;
        end;
      end loop;
    end if;
  end if;

  update public.exam_attempts a
  set submitted_at = now(), score = v_score, passed = v_passed, answers = v_answers, certificate_code = v_code
  where a.id = p_attempt;

  return query select v_score, v_passed, v_code;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.pending_certificates(p_tenant uuid)
 RETURNS TABLE(user_id uuid, first_name text, last_name text, course_id uuid, course_title text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_tenant_admin(p_tenant) then raise exception 'Sin permiso'; end if;
  return query
  with totals as (
    select l.course_id, count(*) as n from public.lessons l
    join public.courses c on c.id = l.course_id
    where c.tenant_id = p_tenant group by l.course_id
  ), done as (
    select p.user_id, l.course_id, count(*) as n from public.progress p
    join public.lessons l on l.id = p.lesson_id
    join totals t on t.course_id = l.course_id
    group by p.user_id, l.course_id
  )
  select d.user_id, coalesce(pr.first_name, ''), coalesce(pr.last_name, ''), d.course_id, c.title
  from done d
  join totals t on t.course_id = d.course_id and d.n >= t.n
  join public.courses c on c.id = d.course_id
  left join public.profiles pr on pr.id = d.user_id
  where c.published
    and exists (
      select 1 from public.enrollments en
      join public.memberships m on m.user_id=en.user_id and m.tenant_id=en.tenant_id
      join public.tenants et on et.id=en.tenant_id and et.active
      join public.tenants ot on ot.id=c.tenant_id and ot.active
      where en.user_id=d.user_id and en.course_id=d.course_id
        and public.course_in_tenant(en.course_id,en.tenant_id)
    )
    and not exists (
    select 1 from public.certificates ce
    where ce.user_id = d.user_id and ce.course_id = d.course_id
  )
  order by c.title, pr.last_name, pr.first_name
  limit 500;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.check_enrollment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_seats int;
  v_used int;
begin
  -- Si ya está inscrito, se deja que la restricción única decida (así "on conflict do nothing" no choca con los cupos).
  if exists (select 1 from public.enrollments where user_id = new.user_id and course_id = new.course_id) then
    return new;
  end if;
  if new.tenant_id is null then
    -- Por defecto, la empresa del curso; si el alumno no es miembro de ella, la primera empresa suya que lo ofrece.
    select coalesce(
      (select c.tenant_id from public.courses c join public.memberships m on m.tenant_id = c.tenant_id and m.user_id = new.user_id where c.id = new.course_id),
      (select l.tenant_id from public.course_licenses l join public.memberships m on m.tenant_id = l.tenant_id and m.user_id = new.user_id where l.course_id = new.course_id order by l.created_at limit 1),
      public.course_tenant(new.course_id)
    ) into new.tenant_id;
  end if;
  if not public.course_in_tenant(new.course_id, new.tenant_id) then
    raise exception 'Este curso no está disponible en esta empresa';
  end if;
  select seats into v_seats from public.course_licenses where tenant_id = new.tenant_id and course_id = new.course_id for update;
  if v_seats is not null then
    -- Tras esperar por el bloqueo, una inscripción simultánea del mismo alumno puede existir.
    if exists (select 1 from public.enrollments where user_id = new.user_id and course_id = new.course_id) then
      return new;
    end if;
    select count(*) into v_used from public.enrollments where tenant_id = new.tenant_id and course_id = new.course_id;
    if v_used >= v_seats then raise exception 'No quedan cupos para este curso en la empresa'; end if;
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.verify_contact_code(p_application uuid, p_code text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c public.contact_codes;
  a public.applications;
begin
  select * into a from public.applications where id = p_application and user_id = auth.uid();
  if not found then return 'La solicitud no existe.'; end if;
  select * into c from public.contact_codes where application_id = p_application for update;
  if not found then return 'Pide primero un código.'; end if;
  if c.expires_at < now() then return 'El código venció. Pide uno nuevo.'; end if;
  if c.attempts >= 5 then return 'Demasiados intentos. Pide un código nuevo.'; end if;
  if c.email <> lower(a.contact_email) then return 'Cambiaste el correo: pide un código nuevo.'; end if;
  if c.code_hash <> public.contact_code_hash(p_code, p_application) then
    update public.contact_codes set attempts = attempts + 1 where application_id = p_application;
    return 'El código no es correcto.';
  end if;
  perform set_config('app.application_system_change', p_application::text, true);
  perform set_config('app.submitting_application', p_application::text, true);
  update public.applications set email_verified_at = now() where id = p_application;
  perform set_config('app.application_system_change', '', true);
  perform set_config('app.submitting_application', '', true);
  delete from public.contact_codes where application_id = p_application;
  return 'ok';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.check_submission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_lesson public.lessons;
  v_editor boolean;
begin
  -- Un UPDATE nunca puede mover la entrega a otra lección ni modificar su titular.
  if tg_op = 'UPDATE' and (new.lesson_id is distinct from old.lesson_id or new.user_id is distinct from old.user_id) then
    raise exception 'No se puede cambiar la lección ni el alumno de una entrega';
  end if;
  select * into v_lesson from public.lessons where id = new.lesson_id;
  if v_lesson.id is null or v_lesson.kind <> 'tarea' then raise exception 'Esta lección no es una tarea'; end if;
  new.course_id := v_lesson.course_id;
  v_editor := public.can_edit_course(v_lesson.course_id);

  if tg_op = 'INSERT' or not v_editor then
    if new.user_id is distinct from auth.uid() then raise exception 'Solo puedes entregar tus propias tareas'; end if;
    if not public.is_enrolled(v_lesson.course_id) then raise exception 'Primero inscríbete en el curso'; end if;
    if tg_op = 'UPDATE' and old.grade is not null then raise exception 'La tarea ya fue calificada'; end if;
    if new.file_path is not null and new.file_path not like v_lesson.course_id::text || '/' || new.user_id::text || '/%' then
      raise exception 'Archivo no válido';
    end if;
    new.submitted_at := now();
    new.grade := null;
    new.feedback := '';
    new.graded_at := null;
    new.graded_by := null;
  else
    -- Quien edita el curso califica: lo entregado no cambia.
    new.user_id := old.user_id;
    new.lesson_id := old.lesson_id;
    new.body := old.body;
    new.file_path := old.file_path;
    new.file_name := old.file_name;
    new.submitted_at := old.submitted_at;
    new.graded_at := case when new.grade is null then null else now() end;
    new.graded_by := case when new.grade is null then null else auth.uid() end;
  end if;
  return new;
end;
$function$
;

COMMIT;
