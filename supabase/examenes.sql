-- Exámenes en línea con certificado automático (fase 2).
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de schema.sql y multiempresa.sql. Se puede ejecutar más de una vez.
--
-- Cómo funciona:
-- * Cada curso puede tener un examen final con preguntas de opción múltiple.
-- * Las respuestas correctas solo las ven los administradores de la empresa: el alumno recibe las preguntas
--   a través de funciones que las ocultan, y la nota se calcula en la base de datos, no en el navegador.
-- * El alumno tiene un número limitado de intentos (2 por defecto) y un tiempo límite por intento.
-- * Al aprobar se emite el certificado automáticamente, con el prefijo de la empresa.

-- 1. Tablas ------------------------------------------------------------------------------------

create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null unique references public.courses(id) on delete cascade,
  title text not null default 'Examen final',
  instructions text not null default '',
  pass_score int not null default 70 check (pass_score between 1 and 100),
  time_limit_minutes int not null default 30 check (time_limit_minutes between 1 and 600),
  max_attempts int not null default 2 check (max_attempts between 1 and 20),
  requires_lessons boolean not null default true,
  modality text not null default 'teorico' check (modality in ('teorico', 'teorico-practico')),
  hours int check (hours is null or hours > 0),
  published boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.exam_questions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  position int not null default 1,
  prompt text not null check (length(trim(prompt)) > 0),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 8),
  correct_index int not null check (correct_index >= 0),
  created_at timestamptz not null default now(),
  check (correct_index < jsonb_array_length(options))
);
create index if not exists exam_questions_exam_idx on public.exam_questions (exam_id, position);

create table if not exists public.exam_attempts (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  deadline timestamptz not null,
  submitted_at timestamptz,
  score int,
  passed boolean,
  answers jsonb,
  certificate_code text
);
create index if not exists exam_attempts_user_idx on public.exam_attempts (user_id, exam_id);

-- 2. Funciones auxiliares ----------------------------------------------------------------------

create or replace function public.exam_tenant(p_exam uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select c.tenant_id from public.exams e join public.courses c on c.id = e.course_id where e.id = p_exam;
$$;

-- Código de certificado aleatorio (sin caracteres que se confundan), con el prefijo de la empresa.
create or replace function public.new_certificate_code(p_prefix text)
returns text language plpgsql volatile set search_path = public as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  bytes bytea := uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid());
  part1 text := '';
  part2 text := '';
  i int;
begin
  for i in 0..3 loop
    part1 := part1 || substr(alphabet, (get_byte(bytes, i) % 31) + 1, 1);
    part2 := part2 || substr(alphabet, (get_byte(bytes, i + 16) % 31) + 1, 1);
  end loop;
  return p_prefix || '-' || part1 || '-' || part2;
end;
$$;

-- 3. Rendir el examen --------------------------------------------------------------------------

-- Empieza un intento (o devuelve el que está en curso). Comprueba inscripción, lecciones e intentos.
create or replace function public.start_exam_attempt(p_exam uuid)
returns uuid language plpgsql volatile security definer set search_path = public as $$
declare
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
  if not exists (select 1 from public.memberships where user_id = v_user and tenant_id = v_course.tenant_id) then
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

  insert into public.exam_attempts (exam_id, user_id, deadline)
  values (p_exam, v_user, now() + make_interval(mins => v_exam.time_limit_minutes))
  returning id into v_attempt;
  return v_attempt;
end;
$$;

-- Preguntas de un intento abierto, SIN la respuesta correcta.
create or replace function public.exam_attempt_questions(p_attempt uuid)
returns table (id uuid, "position" int, prompt text, options jsonb)
language sql stable security definer set search_path = public as $$
  select q.id, q.position, q.prompt, q.options
  from public.exam_attempts a
  join public.exam_questions q on q.exam_id = a.exam_id
  where a.id = p_attempt and a.user_id = auth.uid() and a.submitted_at is null
  order by q.position, q.created_at;
$$;

-- Entrega y califica un intento. p_answers = {"<id de pregunta>": <índice elegido>, ...}
-- Si el tiempo ya se acabó (con 2 minutos de margen), el intento cuenta pero se califica sin respuestas.
-- Si aprueba, emite el certificado automáticamente.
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
  from public.exam_questions q where q.exam_id = v_exam.id;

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

-- 4. Seguridad por filas -----------------------------------------------------------------------

alter table public.exams enable row level security;
alter table public.exam_questions enable row level security;
alter table public.exam_attempts enable row level security;

drop policy if exists "examenes publicados" on public.exams;
create policy "examenes publicados" on public.exams
  for select using (
    public.is_tenant_admin(public.course_tenant(course_id))
    or (published and exists (select 1 from public.courses c where c.id = course_id and c.published))
  );
drop policy if exists "admin examenes" on public.exams;
create policy "admin examenes" on public.exams
  for all using (public.is_tenant_admin(public.course_tenant(course_id)))
  with check (public.is_tenant_admin(public.course_tenant(course_id)));

-- Las preguntas (con su respuesta correcta) solo las ve el administrador de la empresa.
drop policy if exists "admin preguntas" on public.exam_questions;
create policy "admin preguntas" on public.exam_questions
  for all using (public.is_tenant_admin(public.exam_tenant(exam_id)))
  with check (public.is_tenant_admin(public.exam_tenant(exam_id)));

-- El alumno ve sus intentos; el administrador ve los de su empresa y puede borrar uno para dar otra oportunidad.
-- Nadie inserta ni modifica intentos directamente: solo con start_exam_attempt y submit_exam_attempt.
drop policy if exists "intentos propios" on public.exam_attempts;
create policy "intentos propios" on public.exam_attempts
  for select using (user_id = auth.uid() or public.is_tenant_admin(public.exam_tenant(exam_id)));
drop policy if exists "admin borra intentos" on public.exam_attempts;
create policy "admin borra intentos" on public.exam_attempts
  for delete using (public.is_tenant_admin(public.exam_tenant(exam_id)));

-- 5. Permisos para la API de Supabase ----------------------------------------------------------

grant select on public.exams to anon;
grant select, insert, update, delete on public.exams, public.exam_questions to authenticated;
revoke insert, update on public.exam_attempts from authenticated, anon;
grant select, delete on public.exam_attempts to authenticated;
grant execute on function public.exam_tenant(uuid) to anon, authenticated;
revoke execute on function public.new_certificate_code(text) from anon, authenticated, public;
revoke execute on function public.start_exam_attempt(uuid), public.exam_attempt_questions(uuid),
  public.submit_exam_attempt(uuid, jsonb) from anon, public;
grant execute on function public.start_exam_attempt(uuid), public.exam_attempt_questions(uuid),
  public.submit_exam_attempt(uuid, jsonb) to authenticated;
