-- Evaluación: preguntas al azar del banco, tareas con entrega y nota, libro de calificaciones y lecciones en orden.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de empresas.sql. Se puede ejecutar más de una vez.

-- 1. Examen con preguntas al azar --------------------------------------------------------------------

-- Cantidad de preguntas que se sacan al azar del banco en cada intento (vacío = todas, en orden aleatorio).
alter table public.exams add column if not exists questions_per_attempt int;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'exams_questions_per_attempt_check') then
    alter table public.exams add constraint exams_questions_per_attempt_check check (questions_per_attempt is null or questions_per_attempt between 1 and 200);
  end if;
end $$;
-- Preguntas que le tocaron a cada intento (vacío en los intentos de antes: se califican con todas).
alter table public.exam_attempts add column if not exists question_ids uuid[];

create or replace function public.start_exam_attempt(p_exam uuid)
returns uuid language plpgsql volatile security definer set search_path = public as $$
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
  if not public.can_access_course(v_course.id) then
    raise exception 'No estás inscrito en esta empresa';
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
$$;

-- Preguntas de un intento abierto, SIN la respuesta correcta, en el orden en que le tocaron.
create or replace function public.exam_attempt_questions(p_attempt uuid)
returns table (id uuid, "position" int, prompt text, options jsonb)
language sql stable security definer set search_path = public as $$
  select q.id, q.position, q.prompt, q.options
  from public.exam_attempts a
  join public.exam_questions q on q.exam_id = a.exam_id
  where a.id = p_attempt and a.user_id = auth.uid() and a.submitted_at is null
    and (a.question_ids is null or q.id = any(a.question_ids))
  order by coalesce(array_position(a.question_ids, q.id), q.position), q.created_at;
$$;

create or replace function public.submit_exam_attempt(p_attempt uuid, p_answers jsonb)
returns table (score int, passed boolean, certificate_code text)
language plpgsql volatile security definer set search_path = public as $$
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
$$;

-- 2. Lecciones en orden ------------------------------------------------------------------------------

-- Si está activo, el alumno abre cada lección solo después de completar las anteriores.
alter table public.courses add column if not exists sequential boolean not null default false;

-- 3. Tareas con entrega ------------------------------------------------------------------------------

alter table public.lessons drop constraint if exists lessons_kind_check;
alter table public.lessons add constraint lessons_kind_check check (kind in ('video', 'texto', 'archivo', 'en_vivo', 'tarea'));
-- Fecha límite de entrega de una tarea.
alter table public.lessons add column if not exists due_at timestamptz;

create table if not exists public.assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 20000),
  file_path text,
  file_name text,
  submitted_at timestamptz not null default now(),
  grade int check (grade is null or grade between 0 and 100),
  feedback text not null default '' check (char_length(feedback) <= 5000),
  graded_at timestamptz,
  graded_by uuid references auth.users(id) on delete set null,
  unique (lesson_id, user_id)
);
create index if not exists assignment_submissions_course_idx on public.assignment_submissions (course_id);

-- Reglas que nadie puede saltarse desde el navegador:
-- * el alumno solo entrega en tareas de cursos donde está inscrito, con un archivo de su propia carpeta,
--   y no puede ponerse nota ni cambiar una entrega ya calificada;
-- * quien edita el curso solo pone nota y comentario, sin tocar lo entregado.
create or replace function public.check_submission()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_lesson public.lessons;
  v_editor boolean;
begin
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
$$;
drop trigger if exists check_submission on public.assignment_submissions;
create trigger check_submission before insert or update on public.assignment_submissions
  for each row execute function public.check_submission();

alter table public.assignment_submissions enable row level security;
drop policy if exists "ver entregas" on public.assignment_submissions;
create policy "ver entregas" on public.assignment_submissions
  for select using (user_id = auth.uid() or public.can_edit_course(course_id));
drop policy if exists "entregar tarea" on public.assignment_submissions;
create policy "entregar tarea" on public.assignment_submissions
  for insert with check (user_id = auth.uid());
drop policy if exists "cambiar o calificar entrega" on public.assignment_submissions;
create policy "cambiar o calificar entrega" on public.assignment_submissions
  for update using (user_id = auth.uid() or public.can_edit_course(course_id));
drop policy if exists "borrar entrega" on public.assignment_submissions;
create policy "borrar entrega" on public.assignment_submissions
  for delete using ((user_id = auth.uid() and grade is null) or public.can_edit_course(course_id));

-- Archivos de las entregas: bucket privado aparte. Ruta: <curso>/<alumno>/<archivo>.
insert into storage.buckets (id, name, public, file_size_limit)
values ('submissions', 'submissions', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists "subir entregas" on storage.objects;
create policy "subir entregas" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'submissions'
    and (storage.foldername(name))[2] = auth.uid()::text
    and public.is_enrolled(public.try_uuid((storage.foldername(name))[1]))
  );
drop policy if exists "leer entregas" on storage.objects;
create policy "leer entregas" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'submissions' and (
      (storage.foldername(name))[2] = auth.uid()::text
      or public.can_edit_course(public.try_uuid((storage.foldername(name))[1]))
    )
  );
drop policy if exists "borrar entregas" on storage.objects;
create policy "borrar entregas" on storage.objects
  for delete to authenticated
  using (bucket_id = 'submissions' and (storage.foldername(name))[2] = auth.uid()::text);

-- 4. Libro de calificaciones ---------------------------------------------------------------------------

-- Una fila por alumno inscrito: avance, mejor nota del examen, nota de cada tarea ({"<lección>": nota}) y certificado.
create or replace function public.course_gradebook(p_course uuid)
returns table (
  user_id uuid, email text, first_name text, last_name text, tenant_name text, enrolled_at timestamptz,
  lessons_done int, lessons_total int, exam_score int, exam_passed boolean, assignments jsonb, certificate_code text
)
language sql stable security definer set search_path = public as $$
  select e.user_id, u.email::text, p.first_name, p.last_name, t.name, e.created_at,
         (select count(*)::int from public.progress pr join public.lessons l on l.id = pr.lesson_id where pr.user_id = e.user_id and l.course_id = p_course),
         (select count(*)::int from public.lessons l where l.course_id = p_course),
         (select max(a.score) from public.exam_attempts a join public.exams x on x.id = a.exam_id where x.course_id = p_course and a.user_id = e.user_id),
         coalesce((select bool_or(a.passed) from public.exam_attempts a join public.exams x on x.id = a.exam_id where x.course_id = p_course and a.user_id = e.user_id), false),
         coalesce((select jsonb_object_agg(s.lesson_id, s.grade) from public.assignment_submissions s where s.course_id = p_course and s.user_id = e.user_id), '{}'::jsonb),
         (select ce.code from public.certificates ce where ce.course_id = p_course and ce.user_id = e.user_id and not ce.revoked order by ce.issued_at desc limit 1)
  from public.enrollments e
  join auth.users u on u.id = e.user_id
  left join public.profiles p on p.id = e.user_id
  left join public.tenants t on t.id = e.tenant_id
  where e.course_id = p_course and public.can_edit_course(p_course)
  order by p.last_name nulls last, p.first_name, u.email;
$$;

-- Fechas del alumno: clases en vivo y entregas de los cursos en los que está inscrito.
create or replace function public.my_calendar(p_from timestamptz, p_to timestamptz)
returns table (lesson_id uuid, course_id uuid, course_slug text, course_title text, lesson_title text, kind text, at timestamptz, submitted boolean)
language sql stable security definer set search_path = public as $$
  select l.id, c.id, c.slug, c.title, l.title, l.kind, coalesce(l.live_at, l.due_at),
         exists (select 1 from public.assignment_submissions s where s.lesson_id = l.id and s.user_id = auth.uid())
  from public.enrollments e
  join public.courses c on c.id = e.course_id and c.published
  join public.lessons l on l.course_id = c.id
  where e.user_id = auth.uid()
    and ((l.kind = 'en_vivo' and l.live_at between p_from and p_to) or (l.kind = 'tarea' and l.due_at between p_from and p_to))
  order by 7;
$$;

-- 5. Permisos para la API de Supabase ----------------------------------------------------------------

grant select, insert, update, delete on public.assignment_submissions to authenticated;
grant execute on function public.course_gradebook(uuid), public.my_calendar(timestamptz, timestamptz) to authenticated;
revoke execute on function public.course_gradebook(uuid), public.my_calendar(timestamptz, timestamptz) from anon, public;
