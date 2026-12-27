-- Instructores: cualquiera puede pedir ser instructor, el administrador lo aprueba,
-- y el instructor crea cursos que el administrador revisa antes de publicarlos.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de schema.sql, multiempresa.sql y examenes.sql.
-- Se puede ejecutar más de una vez sin perder datos.

-- 1. Perfiles de instructor (uno por persona y empresa) -----------------------------------------

create table if not exists public.instructors (
  user_id uuid not null references auth.users(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9-]{3,80}$'),
  display_name text not null check (char_length(display_name) between 2 and 80),
  headline text not null default '' check (char_length(headline) <= 120),
  specialty text not null default '' check (char_length(specialty) <= 120),
  bio text not null default '' check (char_length(bio) <= 4000),
  photo_url text check (photo_url is null or photo_url ~ '^https://'),
  website text check (website is null or website ~ '^https://'),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_note text not null default '',
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  primary key (user_id, tenant_id),
  unique (tenant_id, slug)
);
create index if not exists instructors_tenant_status_idx on public.instructors (tenant_id, status);

-- 2. Cada curso puede tener un instructor y un estado de revisión --------------------------------

alter table public.courses add column if not exists instructor_id uuid references auth.users(id) on delete set null;
alter table public.courses add column if not exists review_status text not null default 'approved';
alter table public.courses add column if not exists review_note text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'courses_review_status_check') then
    alter table public.courses add constraint courses_review_status_check
      check (review_status in ('draft', 'review', 'returned', 'approved'));
  end if;
end $$;
create index if not exists courses_instructor_idx on public.courses (instructor_id);

-- 3. Funciones auxiliares ------------------------------------------------------------------------

create or replace function public.is_instructor(p_tenant uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.instructors
    where user_id = auth.uid() and tenant_id = p_tenant and status = 'approved'
  );
$$;

-- Verdadero si el usuario actual es el instructor (aprobado) dueño del curso.
create or replace function public.owns_course(p_course uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.courses c
    join public.instructors i on i.user_id = c.instructor_id and i.tenant_id = c.tenant_id
    where c.id = p_course and c.instructor_id = auth.uid() and i.status = 'approved'
  );
$$;

create or replace function public.owns_exam(p_exam uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.owns_course((select course_id from public.exams where id = p_exam));
$$;

-- 4. Reglas que el instructor no puede saltarse --------------------------------------------------

-- El instructor solo puede pedir; aprobar, rechazar y la nota de revisión son del administrador.
create or replace function public.protect_instructor_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_tenant_admin(new.tenant_id) then
    if tg_op = 'UPDATE' and new.status <> old.status then
      new.reviewed_at := now();
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    new.status := 'pending';
    new.review_note := '';
    new.reviewed_at := null;
  else
    new.user_id := old.user_id;
    new.tenant_id := old.tenant_id;
    new.review_note := old.review_note;
    new.reviewed_at := old.reviewed_at;
    -- Un instructor rechazado que corrige su perfil vuelve a quedar pendiente.
    new.status := case when old.status = 'rejected' then 'pending' else old.status end;
  end if;
  return new;
end;
$$;
drop trigger if exists protect_instructor_fields on public.instructors;
create trigger protect_instructor_fields before insert or update on public.instructors
  for each row execute function public.protect_instructor_fields();

-- El instructor no publica: solo envía a revisión. El administrador aprueba o devuelve.
create or replace function public.protect_course_review()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_tenant_admin(new.tenant_id) then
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
  if new.review_status <> old.review_status
     and not (old.review_status in ('draft', 'returned') and new.review_status = 'review') then
    raise exception 'Solo puedes enviar el curso a revisión';
  end if;
  return new;
end;
$$;
drop trigger if exists protect_course_review on public.courses;
create trigger protect_course_review before insert or update on public.courses
  for each row execute function public.protect_course_review();

-- 5. Seguridad por filas -------------------------------------------------------------------------

alter table public.instructors enable row level security;

drop policy if exists "instructores visibles" on public.instructors;
create policy "instructores visibles" on public.instructors
  for select using (status = 'approved' or user_id = auth.uid() or public.is_tenant_admin(tenant_id));
drop policy if exists "pedir ser instructor" on public.instructors;
create policy "pedir ser instructor" on public.instructors
  for insert with check (
    user_id = auth.uid()
    and exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = instructors.tenant_id)
  );
drop policy if exists "editar perfil de instructor" on public.instructors;
create policy "editar perfil de instructor" on public.instructors
  for update using (user_id = auth.uid() or public.is_tenant_admin(tenant_id))
  with check (user_id = auth.uid() or public.is_tenant_admin(tenant_id));
drop policy if exists "admin borra instructores" on public.instructors;
create policy "admin borra instructores" on public.instructors
  for delete using (public.is_tenant_admin(tenant_id));

-- Cursos del instructor: los ve siempre, los crea en su empresa, los edita y borra mientras no estén publicados.
drop policy if exists "instructor ve sus cursos" on public.courses;
create policy "instructor ve sus cursos" on public.courses
  for select using (instructor_id = auth.uid());
drop policy if exists "instructor crea cursos" on public.courses;
create policy "instructor crea cursos" on public.courses
  for insert with check (instructor_id = auth.uid() and public.is_instructor(tenant_id));
drop policy if exists "instructor edita sus cursos" on public.courses;
create policy "instructor edita sus cursos" on public.courses
  for update using (public.owns_course(id))
  with check (instructor_id = auth.uid() and public.is_instructor(tenant_id));
drop policy if exists "instructor borra borradores" on public.courses;
create policy "instructor borra borradores" on public.courses
  for delete using (public.owns_course(id) and not published and review_status <> 'approved');

drop policy if exists "instructor lecciones" on public.lessons;
create policy "instructor lecciones" on public.lessons
  for all using (public.owns_course(course_id)) with check (public.owns_course(course_id));

drop policy if exists "instructor examenes" on public.exams;
create policy "instructor examenes" on public.exams
  for all using (public.owns_course(course_id)) with check (public.owns_course(course_id));
drop policy if exists "instructor preguntas" on public.exam_questions;
create policy "instructor preguntas" on public.exam_questions
  for all using (public.owns_exam(exam_id)) with check (public.owns_exam(exam_id));
drop policy if exists "instructor ve intentos" on public.exam_attempts;
create policy "instructor ve intentos" on public.exam_attempts
  for select using (public.owns_exam(exam_id));
drop policy if exists "instructor borra intentos" on public.exam_attempts;
create policy "instructor borra intentos" on public.exam_attempts
  for delete using (public.owns_exam(exam_id));

-- El instructor ve el nombre de quienes rindieron sus exámenes.
drop policy if exists "instructor ve a sus alumnos" on public.profiles;
create policy "instructor ve a sus alumnos" on public.profiles
  for select using (
    exists (select 1 from public.exam_attempts a where a.user_id = profiles.id and public.owns_exam(a.exam_id))
  );

-- 6. Permisos para la API de Supabase ------------------------------------------------------------

grant select on public.instructors to anon;
grant select, insert, update, delete on public.instructors to authenticated;
grant execute on function public.is_instructor(uuid), public.owns_course(uuid), public.owns_exam(uuid)
  to anon, authenticated;
