-- Catálogo: categorías, datos de venta del curso, inscripciones y reseñas con estrellas.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de instructores.sql. Se puede ejecutar más de una vez.

-- 1. Categorías por empresa ----------------------------------------------------------------------

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9-]{2,60}$'),
  name text not null check (char_length(name) between 2 and 60),
  position int not null default 1,
  created_at timestamptz not null default now(),
  unique (tenant_id, slug)
);

-- 2. Datos de venta del curso ---------------------------------------------------------------------

alter table public.courses add column if not exists category_id uuid references public.categories(id) on delete set null;
alter table public.courses add column if not exists level text not null default 'todos';
alter table public.courses add column if not exists language text not null default 'Español';
alter table public.courses add column if not exists estimated_hours int;
alter table public.courses add column if not exists what_you_learn text not null default '';
alter table public.courses add column if not exists requirements text not null default '';
alter table public.courses add column if not exists promo_video_url text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'courses_level_check') then
    alter table public.courses add constraint courses_level_check
      check (level in ('todos', 'principiante', 'intermedio', 'avanzado'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'courses_estimated_hours_check') then
    alter table public.courses add constraint courses_estimated_hours_check
      check (estimated_hours is null or estimated_hours between 1 and 1000);
  end if;
end $$;
create index if not exists courses_category_idx on public.courses (category_id);

-- La categoría debe ser de la misma empresa que el curso.
create or replace function public.check_course_category()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.category_id is not null and not exists (
    select 1 from public.categories where id = new.category_id and tenant_id = new.tenant_id
  ) then
    raise exception 'Categoría no válida';
  end if;
  return new;
end;
$$;
drop trigger if exists check_course_category on public.courses;
create trigger check_course_category before insert or update of category_id, tenant_id on public.courses
  for each row execute function public.check_course_category();

-- 3. Inscripciones y reseñas -----------------------------------------------------------------------

create table if not exists public.enrollments (
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, course_id)
);
create index if not exists enrollments_course_idx on public.enrollments (course_id);

create table if not exists public.reviews (
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  rating int not null check (rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 2000),
  author_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, course_id)
);
create index if not exists reviews_course_idx on public.reviews (course_id);

-- El nombre que se muestra en la reseña sale del perfil (nombre + inicial del apellido), no lo escribe el alumno.
create or replace function public.set_review_author()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_first text; v_last text;
begin
  select first_name, last_name into v_first, v_last from public.profiles where id = new.user_id;
  new.author_name := trim(coalesce(v_first, '') || ' ' || coalesce(nullif(left(v_last, 1), '') || '.', ''));
  if tg_op = 'UPDATE' then
    new.user_id := old.user_id;
    new.course_id := old.course_id;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists set_review_author on public.reviews;
create trigger set_review_author before insert or update on public.reviews
  for each row execute function public.set_review_author();

create or replace function public.is_enrolled(p_course uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.enrollments where user_id = auth.uid() and course_id = p_course);
$$;

create or replace function public.course_published(p_course uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select published from public.courses where id = p_course), false);
$$;

-- Estrellas promedio, cantidad de reseñas y alumnos de los cursos publicados de una empresa.
create or replace function public.course_stats(p_tenant uuid)
returns table (course_id uuid, rating_avg numeric, rating_count int, students int)
language sql stable security definer set search_path = public as $$
  select c.id,
         (select round(avg(r.rating)::numeric, 1) from public.reviews r where r.course_id = c.id),
         (select count(*)::int from public.reviews r where r.course_id = c.id),
         (select count(*)::int from public.enrollments e where e.course_id = c.id)
  from public.courses c
  where c.tenant_id = p_tenant and c.published;
$$;

-- 4. Seguridad por filas ---------------------------------------------------------------------------

alter table public.categories enable row level security;
alter table public.enrollments enable row level security;
alter table public.reviews enable row level security;

drop policy if exists "categorias visibles" on public.categories;
create policy "categorias visibles" on public.categories for select using (true);
drop policy if exists "admin categorias" on public.categories;
create policy "admin categorias" on public.categories
  for all using (public.is_tenant_admin(tenant_id)) with check (public.is_tenant_admin(tenant_id));

-- Inscribirse: solo a cursos publicados de una empresa de la que se es miembro.
drop policy if exists "inscripciones propias" on public.enrollments;
create policy "inscripciones propias" on public.enrollments
  for select using (
    user_id = auth.uid()
    or public.is_tenant_admin(public.course_tenant(course_id))
    or public.owns_course(course_id)
  );
drop policy if exists "inscribirse" on public.enrollments;
create policy "inscribirse" on public.enrollments
  for insert with check (
    user_id = auth.uid()
    and public.course_published(course_id)
    and exists (
      select 1 from public.memberships m
      where m.user_id = auth.uid() and m.tenant_id = public.course_tenant(course_id)
    )
  );
drop policy if exists "admin borra inscripciones" on public.enrollments;
create policy "admin borra inscripciones" on public.enrollments
  for delete using (public.is_tenant_admin(public.course_tenant(course_id)));

-- Reseñas: públicas en cursos publicados; solo las escribe un alumno inscrito, una por curso.
drop policy if exists "resenas visibles" on public.reviews;
create policy "resenas visibles" on public.reviews
  for select using (public.course_published(course_id) or user_id = auth.uid() or public.is_tenant_admin(public.course_tenant(course_id)));
drop policy if exists "escribir resena" on public.reviews;
create policy "escribir resena" on public.reviews
  for insert with check (user_id = auth.uid() and public.is_enrolled(course_id) and public.course_published(course_id));
drop policy if exists "editar resena propia" on public.reviews;
create policy "editar resena propia" on public.reviews
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "borrar resena" on public.reviews;
create policy "borrar resena" on public.reviews
  for delete using (user_id = auth.uid() or public.is_tenant_admin(public.course_tenant(course_id)));

-- 5. Permisos para la API de Supabase ----------------------------------------------------------------

grant select on public.categories, public.reviews to anon;
grant select, insert, update, delete on public.categories, public.reviews, public.enrollments to authenticated;
grant execute on function public.course_stats(uuid), public.course_published(uuid) to anon, authenticated;
grant execute on function public.is_enrolled(uuid) to authenticated;
