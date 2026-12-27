-- Creador de cursos: secciones, tipos de lección, archivos en Supabase Storage y preguntas por lección.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de catalogo.sql. Se puede ejecutar más de una vez.

-- 0. Quién puede editar un curso: el admin de su empresa o su instructor aprobado ---------------------

create or replace function public.can_edit_course(p_course uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.is_tenant_admin(public.course_tenant(p_course)), false) or public.owns_course(p_course);
$$;

-- Convierte texto en uuid sin fallar (para leer el curso desde la ruta de un archivo).
create or replace function public.try_uuid(p text)
returns uuid language plpgsql immutable as $$
begin
  return p::uuid;
exception when others then
  return null;
end;
$$;

-- 1. Secciones del temario ------------------------------------------------------------------------

create table if not exists public.sections (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  position int not null default 1,
  created_at timestamptz not null default now()
);
create index if not exists sections_course_idx on public.sections (course_id, position);

-- 2. Tipos de lección, archivo adjunto y vista previa gratis -------------------------------------

alter table public.lessons add column if not exists section_id uuid references public.sections(id) on delete set null;
alter table public.lessons add column if not exists kind text not null default 'video';
alter table public.lessons add column if not exists file_path text;
alter table public.lessons add column if not exists file_name text;
alter table public.lessons add column if not exists duration_minutes int;
alter table public.lessons add column if not exists is_preview boolean not null default false;
alter table public.lessons add column if not exists live_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'lessons_kind_check') then
    alter table public.lessons add constraint lessons_kind_check check (kind in ('video', 'texto', 'archivo', 'en_vivo'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'lessons_duration_check') then
    alter table public.lessons add constraint lessons_duration_check check (duration_minutes is null or duration_minutes between 1 and 1440);
  end if;
end $$;
create index if not exists lessons_section_idx on public.lessons (section_id);

-- La sección y el archivo deben ser del mismo curso que la lección.
create or replace function public.check_lesson_refs()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.section_id is not null and not exists (
    select 1 from public.sections where id = new.section_id and course_id = new.course_id
  ) then
    raise exception 'Sección no válida';
  end if;
  if new.file_path is not null and split_part(new.file_path, '/', 1) <> new.course_id::text then
    raise exception 'Archivo no válido';
  end if;
  return new;
end;
$$;
drop trigger if exists check_lesson_refs on public.lessons;
create trigger check_lesson_refs before insert or update of section_id, file_path, course_id on public.lessons
  for each row execute function public.check_lesson_refs();

-- 3. Preguntas y respuestas por lección ------------------------------------------------------------

create table if not exists public.lesson_questions (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 3 and 4000),
  author_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists lesson_questions_lesson_idx on public.lesson_questions (lesson_id, created_at desc);

create table if not exists public.lesson_answers (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.lesson_questions(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  author_name text not null default '',
  is_instructor boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists lesson_answers_question_idx on public.lesson_answers (question_id, created_at);

create or replace function public.question_course(p_question uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select course_id from public.lesson_questions where id = p_question;
$$;

create or replace function public.profile_display_name(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select trim(coalesce(first_name, '') || ' ' || coalesce(nullif(left(last_name, 1), '') || '.', ''))
  from public.profiles where id = p_user;
$$;

-- El curso sale de la lección y el nombre del perfil: el alumno no puede inventarlos.
create or replace function public.set_question_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.lesson_id := old.lesson_id; new.course_id := old.course_id; new.user_id := old.user_id;
    new.author_name := old.author_name; new.created_at := old.created_at;
    return new;
  end if;
  select course_id into new.course_id from public.lessons where id = new.lesson_id;
  new.author_name := coalesce(public.profile_display_name(new.user_id), '');
  return new;
end;
$$;
drop trigger if exists set_question_fields on public.lesson_questions;
create trigger set_question_fields before insert or update on public.lesson_questions
  for each row execute function public.set_question_fields();

create or replace function public.set_answer_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.question_id := old.question_id; new.user_id := old.user_id; new.author_name := old.author_name;
    new.is_instructor := old.is_instructor; new.created_at := old.created_at;
    return new;
  end if;
  new.author_name := coalesce(public.profile_display_name(new.user_id), '');
  new.is_instructor := public.can_edit_course(public.question_course(new.question_id));
  return new;
end;
$$;
drop trigger if exists set_answer_fields on public.lesson_answers;
create trigger set_answer_fields before insert or update on public.lesson_answers
  for each row execute function public.set_answer_fields();

-- 4. Seguridad por filas ---------------------------------------------------------------------------

alter table public.sections enable row level security;
alter table public.lesson_questions enable row level security;
alter table public.lesson_answers enable row level security;

drop policy if exists "secciones visibles" on public.sections;
create policy "secciones visibles" on public.sections
  for select using (public.course_published(course_id) or public.can_edit_course(course_id));
drop policy if exists "editar secciones" on public.sections;
create policy "editar secciones" on public.sections
  for all using (public.can_edit_course(course_id)) with check (public.can_edit_course(course_id));

drop policy if exists "ver preguntas" on public.lesson_questions;
create policy "ver preguntas" on public.lesson_questions
  for select using (public.is_enrolled(course_id) or public.can_edit_course(course_id));
drop policy if exists "hacer pregunta" on public.lesson_questions;
create policy "hacer pregunta" on public.lesson_questions
  for insert with check (user_id = auth.uid() and (public.is_enrolled(course_id) or public.can_edit_course(course_id)));
drop policy if exists "editar pregunta propia" on public.lesson_questions;
create policy "editar pregunta propia" on public.lesson_questions
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "borrar pregunta" on public.lesson_questions;
create policy "borrar pregunta" on public.lesson_questions
  for delete using (user_id = auth.uid() or public.can_edit_course(course_id));

drop policy if exists "ver respuestas" on public.lesson_answers;
create policy "ver respuestas" on public.lesson_answers
  for select using (public.is_enrolled(public.question_course(question_id)) or public.can_edit_course(public.question_course(question_id)));
drop policy if exists "responder" on public.lesson_answers;
create policy "responder" on public.lesson_answers
  for insert with check (
    user_id = auth.uid()
    and (public.is_enrolled(public.question_course(question_id)) or public.can_edit_course(public.question_course(question_id)))
  );
drop policy if exists "editar respuesta propia" on public.lesson_answers;
create policy "editar respuesta propia" on public.lesson_answers
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "borrar respuesta" on public.lesson_answers;
create policy "borrar respuesta" on public.lesson_answers
  for delete using (user_id = auth.uid() or public.can_edit_course(public.question_course(question_id)));

-- 5. Archivos del curso (bucket privado; se descargan con enlaces temporales) ------------------------
-- Ruta de cada archivo: <id del curso>/<carpeta aleatoria>/<nombre>. Límite por archivo: 50 MB (el máximo del plan gratis).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('course-files', 'course-files', false, 52428800, array[
  'video/mp4', 'video/webm', 'audio/mpeg', 'application/pdf', 'application/zip', 'application/x-zip-compressed',
  'image/png', 'image/jpeg', 'image/webp', 'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'
])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "subir archivos del curso" on storage.objects;
create policy "subir archivos del curso" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'course-files' and public.can_edit_course(public.try_uuid((storage.foldername(name))[1])));
drop policy if exists "cambiar archivos del curso" on storage.objects;
create policy "cambiar archivos del curso" on storage.objects
  for update to authenticated
  using (bucket_id = 'course-files' and public.can_edit_course(public.try_uuid((storage.foldername(name))[1])))
  with check (bucket_id = 'course-files' and public.can_edit_course(public.try_uuid((storage.foldername(name))[1])));
drop policy if exists "borrar archivos del curso" on storage.objects;
create policy "borrar archivos del curso" on storage.objects
  for delete to authenticated
  using (bucket_id = 'course-files' and public.can_edit_course(public.try_uuid((storage.foldername(name))[1])));
-- Leer: quien edita el curso, sus inscritos, o cualquiera con sesión si la lección es de vista previa gratis.
drop policy if exists "leer archivos del curso" on storage.objects;
create policy "leer archivos del curso" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'course-files' and (
      public.can_edit_course(public.try_uuid((storage.foldername(name))[1]))
      or public.is_enrolled(public.try_uuid((storage.foldername(name))[1]))
      or exists (
        select 1 from public.lessons l join public.courses c on c.id = l.course_id
        where l.file_path = storage.objects.name and l.is_preview and c.published
      )
    )
  );

-- 6. Permisos para la API de Supabase ----------------------------------------------------------------

grant select on public.sections to anon;
grant select, insert, update, delete on public.sections, public.lesson_questions, public.lesson_answers to authenticated;
grant execute on function public.can_edit_course(uuid), public.question_course(uuid), public.try_uuid(text) to authenticated;
