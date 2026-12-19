-- Esquema de la plataforma TecnoSecurity. Ejecútalo en el editor SQL de Supabase.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  first_name text not null default '',
  last_name text not null default '',
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.courses (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  title text not null,
  summary text not null default '',
  description text not null default '',
  image_url text,
  published boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.lessons (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  position int not null default 1,
  title text not null,
  video_url text,
  content text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  completed_at timestamptz not null default now(),
  primary key (user_id, lesson_id)
);

create table if not exists public.certificates (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  user_id uuid references auth.users(id) on delete set null,
  first_name text not null,
  last_name text not null,
  course_id uuid references public.courses(id) on delete set null,
  course_title text not null,
  modality text not null check (modality in ('teorico', 'teorico-practico')),
  hours int,
  issued_at date not null default current_date,
  expires_at date not null default (current_date + interval '2 years'),
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);

-- Crear el perfil automáticamente cuando alguien se registra
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, first_name, last_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'first_name', ''),
    coalesce(new.raw_user_meta_data->>'last_name', '')
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

-- Seguridad por filas
alter table public.profiles enable row level security;
alter table public.courses enable row level security;
alter table public.lessons enable row level security;
alter table public.progress enable row level security;
alter table public.certificates enable row level security;

drop policy if exists "perfil propio" on public.profiles;
create policy "perfil propio" on public.profiles
  for select using (id = auth.uid() or public.is_admin());
drop policy if exists "editar perfil propio" on public.profiles;
create policy "editar perfil propio" on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid() and is_admin = public.is_admin());

drop policy if exists "cursos publicados" on public.courses;
create policy "cursos publicados" on public.courses
  for select using (published or public.is_admin());
drop policy if exists "admin cursos" on public.courses;
create policy "admin cursos" on public.courses
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "lecciones de cursos publicados" on public.lessons;
create policy "lecciones de cursos publicados" on public.lessons
  for select using (
    public.is_admin() or exists (select 1 from public.courses c where c.id = course_id and c.published)
  );
drop policy if exists "admin lecciones" on public.lessons;
create policy "admin lecciones" on public.lessons
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "progreso propio" on public.progress;
create policy "progreso propio" on public.progress
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "admin ve progreso" on public.progress;
create policy "admin ve progreso" on public.progress
  for select using (public.is_admin());

-- Los certificados no se leen directamente: la verificación pública usa la función de abajo.
drop policy if exists "certificados propios" on public.certificates;
create policy "certificados propios" on public.certificates
  for select using (user_id = auth.uid() or public.is_admin());
drop policy if exists "admin certificados" on public.certificates;
create policy "admin certificados" on public.certificates
  for all using (public.is_admin()) with check (public.is_admin());

-- Verificación pública: solo por código exacto, devuelve datos mínimos.
create or replace function public.verify_certificate(p_code text)
returns table (
  code text, first_name text, last_name text, course_title text,
  modality text, hours int, issued_at date, expires_at date, revoked boolean
) language sql stable security definer set search_path = public as $$
  select c.code, c.first_name, c.last_name, c.course_title, c.modality, c.hours,
         c.issued_at, c.expires_at, c.revoked
  from public.certificates c
  where c.code = upper(trim(p_code));
$$;
grant execute on function public.verify_certificate(text) to anon, authenticated;

-- Permisos para la API de Supabase (los proyectos nuevos no los dan automáticamente).
-- La seguridad por filas de arriba sigue limitando qué puede ver o cambiar cada usuario.
grant usage on schema public to anon, authenticated;
grant select on public.courses, public.lessons to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- Para hacerte administrador después de registrarte:
-- insert into public.profiles (id, is_admin)
--   select id, true from auth.users where lower(email) = 'TU-CORREO'
--   on conflict (id) do update set is_admin = true;
