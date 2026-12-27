-- Formación académica de cada usuario: títulos, certificaciones y experiencia, con documento de respaldo.
-- Es obligatoria (al menos un registro) para enviar la solicitud de instructor independiente, y opcional
-- para cualquier otra persona desde "Mi cuenta". El administrador general verifica cada registro.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de registro.sql (y antes de mejoras.sql).
-- Se puede ejecutar más de una vez sin perder datos.

-- 1. Tabla ---------------------------------------------------------------------------------------------

create table if not exists public.academic_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('degree', 'certification', 'experience')),
  -- Título: técnico, licenciatura, maestría, doctorado u otro.
  level text not null default '' check (level in ('', 'tecnico', 'licenciatura', 'diplomado', 'especialidad', 'maestria', 'doctorado', 'otro')),
  -- Carrera, nombre de la certificación o cargo.
  title text not null check (char_length(title) between 2 and 160),
  -- Institución, entidad que la emite o empresa.
  institution text not null check (char_length(institution) between 2 and 160),
  country text not null default '' check (country ~ '^([A-Z]{2})?$'),
  year int check (year is null or year between 1950 and 2100),
  expires_on date,
  verify_url text not null default '' check (verify_url = '' or verify_url ~ '^https?://' or char_length(verify_url) <= 80),
  start_date date,
  end_date date,
  description text not null default '' check (char_length(description) <= 600),
  document_path text check (document_path is null or char_length(document_path) <= 400),
  document_name text not null default '' check (char_length(document_name) <= 200),
  verified boolean not null default false,
  verified_at timestamptz,
  verified_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index if not exists academic_records_user_idx on public.academic_records (user_id, kind);
create index if not exists academic_records_verified_by_idx on public.academic_records (verified_by);

-- 2. Reglas -------------------------------------------------------------------------------------------

-- Solo el administrador general verifica. Si la persona cambia un registro verificado, vuelve a revisarse.
create or replace function public.protect_academic_record()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if auth.uid() is null or public.is_super_admin() then
    if tg_op = 'INSERT' or new.verified is distinct from old.verified then
      new.verified_at := case when new.verified then now() end;
      new.verified_by := case when new.verified then auth.uid() end;
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    new.verified := false;
    new.verified_at := null;
    new.verified_by := null;
    return new;
  end if;
  new.user_id := old.user_id;
  new.created_at := old.created_at;
  if (new.kind, new.level, new.title, new.institution, new.country, new.year, new.expires_on, new.verify_url,
      new.start_date, new.end_date, new.document_path)
     is distinct from
     (old.kind, old.level, old.title, old.institution, old.country, old.year, old.expires_on, old.verify_url,
      old.start_date, old.end_date, old.document_path) then
    new.verified := false;
    new.verified_at := null;
    new.verified_by := null;
  else
    new.verified := old.verified;
    new.verified_at := old.verified_at;
    new.verified_by := old.verified_by;
  end if;
  return new;
end;
$$;
drop trigger if exists protect_academic_record on public.academic_records;
create trigger protect_academic_record before insert or update on public.academic_records
  for each row execute function public.protect_academic_record();

-- El administrador de una empresa ve la formación de las personas de su empresa.
create or replace function public.shares_tenant_as_admin(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships mine
    join public.memberships theirs on theirs.tenant_id = mine.tenant_id
    where mine.user_id = auth.uid() and mine.role = 'admin' and theirs.user_id = p_user
  );
$$;

-- Perfil público: solo registros verificados y vigentes de instructores aprobados, sin documentos.
create or replace function public.public_academic_records(p_user uuid)
returns table (kind text, level text, title text, institution text, country text, year int, expires_on date, verify_url text, start_date date, end_date date)
language sql stable security definer set search_path = public as $$
  select r.kind, r.level, r.title, r.institution, r.country, r.year, r.expires_on, r.verify_url, r.start_date, r.end_date
  from public.academic_records r
  where r.user_id = p_user and r.verified
    and (r.expires_on is null or r.expires_on >= current_date)
    and exists (select 1 from public.instructors i where i.user_id = p_user and i.status = 'approved')
  order by case r.kind when 'degree' then 1 when 'certification' then 2 else 3 end,
           coalesce(r.year, extract(year from r.end_date)::int, extract(year from r.start_date)::int) desc nulls last;
$$;

-- 3. La solicitud de instructor exige al menos un registro de formación -------------------------------

create or replace function public.application_problems_academic(p_application uuid)
returns text[] language sql stable security definer set search_path = public as $$
  select case
    when a.kind = 'instructor' and not exists (select 1 from public.academic_records r where r.user_id = a.user_id)
      then array['Agrega al menos un registro de formación académica (título, certificación o experiencia).']
    else '{}'::text[]
  end
  from public.applications a where a.id = p_application;
$$;

-- 4. Seguridad por filas --------------------------------------------------------------------------------

alter table public.academic_records enable row level security;

drop policy if exists "ver formacion" on public.academic_records;
create policy "ver formacion" on public.academic_records
  for select using (user_id = (select auth.uid()) or public.is_super_admin() or public.shares_tenant_as_admin(user_id));
drop policy if exists "agregar formacion" on public.academic_records;
create policy "agregar formacion" on public.academic_records
  for insert with check (user_id = (select auth.uid()));
drop policy if exists "editar formacion" on public.academic_records;
create policy "editar formacion" on public.academic_records
  for update using (user_id = (select auth.uid()) or public.is_super_admin())
  with check (user_id = (select auth.uid()) or public.is_super_admin());
drop policy if exists "borrar formacion" on public.academic_records;
create policy "borrar formacion" on public.academic_records
  for delete using (user_id = (select auth.uid()) or public.is_super_admin());

grant select, insert, update, delete on public.academic_records to authenticated;
grant execute on function public.public_academic_records(uuid) to anon, authenticated;
grant execute on function public.shares_tenant_as_admin(uuid), public.application_problems_academic(uuid) to authenticated;

-- 5. Documentos (bucket privado) -----------------------------------------------------------------------------
-- Ruta: <id del usuario>/<carpeta aleatoria>/<nombre>. PDF o imagen, 5 MB.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('academic-files', 'academic-files', false, 5242880, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "subir documentos academicos" on storage.objects;
create policy "subir documentos academicos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'academic-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "leer documentos academicos" on storage.objects;
create policy "leer documentos academicos" on storage.objects
  for select to authenticated
  using (bucket_id = 'academic-files' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_super_admin()));
drop policy if exists "borrar documentos academicos" on storage.objects;
create policy "borrar documentos academicos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'academic-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
