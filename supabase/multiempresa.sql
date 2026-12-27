-- Multiempresa (multitenant) para la plataforma TecnoSecurity.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de schema.sql. Se puede ejecutar más de una vez.
-- Convierte los datos actuales en la primera empresa: "TecnoSecurity" (slug tecnosecurity).

-- 1. Empresas, sus direcciones y sus miembros ------------------------------------------------

create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  hero_title text not null default '',
  hero_subtitle text not null default '',
  logo_url text,
  color_from text not null default '#0466b1' check (color_from ~ '^#[0-9a-fA-F]{6}$'),
  color_to text not null default '#019a40' check (color_to ~ '^#[0-9a-fA-F]{6}$'),
  cert_prefix text not null default 'TS' check (cert_prefix ~ '^[A-Z0-9]{2,5}$'),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.tenant_domains (
  domain text primary key check (domain = lower(domain)),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.memberships (
  user_id uuid not null references auth.users(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  role text not null default 'student' check (role in ('admin', 'student')),
  created_at timestamptz not null default now(),
  primary key (user_id, tenant_id)
);
create index if not exists memberships_tenant_idx on public.memberships (tenant_id);

alter table public.profiles add column if not exists is_super_admin boolean not null default false;

insert into public.tenants (slug, name, hero_title, hero_subtitle, logo_url)
values (
  'tecnosecurity', 'TecnoSecurity',
  'Aprende habilidades que las empresas necesitan, con un certificado que se puede comprobar.',
  'Lecciones prácticas, clases en vivo y certificados con código QR verificable.',
  '/logo.png'
)
on conflict (slug) do nothing;

-- 2. Cada curso y certificado pertenece a una empresa -----------------------------------------

alter table public.courses add column if not exists tenant_id uuid references public.tenants(id) on delete cascade;
alter table public.certificates add column if not exists tenant_id uuid references public.tenants(id) on delete cascade;
update public.courses set tenant_id = (select id from public.tenants where slug = 'tecnosecurity') where tenant_id is null;
update public.certificates set tenant_id = (select id from public.tenants where slug = 'tecnosecurity') where tenant_id is null;
alter table public.courses alter column tenant_id set not null;
alter table public.certificates alter column tenant_id set not null;
create index if not exists courses_tenant_idx on public.courses (tenant_id);
create index if not exists certificates_tenant_idx on public.certificates (tenant_id);

-- La dirección de un curso ya no es única en toda la plataforma, sino dentro de cada empresa.
alter table public.courses drop constraint if exists courses_slug_key;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'courses_tenant_slug_key') then
    alter table public.courses add constraint courses_tenant_slug_key unique (tenant_id, slug);
  end if;
end $$;

-- Los administradores actuales pasan a ser superadministradores y administradores de TecnoSecurity.
update public.profiles set is_super_admin = true where is_admin and not is_super_admin;
insert into public.memberships (user_id, tenant_id, role)
select p.id, t.id, 'admin' from public.profiles p, public.tenants t
where p.is_admin and t.slug = 'tecnosecurity'
on conflict (user_id, tenant_id) do update set role = 'admin';
-- Los alumnos que ya tenían avance o certificados quedan como alumnos de TecnoSecurity.
insert into public.memberships (user_id, tenant_id)
select distinct u.user_id, t.id
from (select user_id from public.progress union select user_id from public.certificates where user_id is not null) u,
     public.tenants t
where t.slug = 'tecnosecurity'
on conflict do nothing;

-- 3. Funciones de permisos ---------------------------------------------------------------------

create or replace function public.is_super_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_super_admin from public.profiles where id = auth.uid()), false);
$$;

-- Se mantiene por compatibilidad: ahora significa "superadministrador".
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin();
$$;

create or replace function public.is_tenant_admin(p_tenant uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin() or exists (
    select 1 from public.memberships
    where user_id = auth.uid() and tenant_id = p_tenant and role = 'admin'
  );
$$;

create or replace function public.course_tenant(p_course uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select tenant_id from public.courses where id = p_course;
$$;

create or replace function public.lesson_tenant(p_lesson uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select c.tenant_id from public.lessons l join public.courses c on c.id = l.course_id where l.id = p_lesson;
$$;

-- Al registrarse en el sitio de una empresa, el alumno queda inscrito en ella.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid;
begin
  insert into public.profiles (id, first_name, last_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'first_name', ''),
    coalesce(new.raw_user_meta_data->>'last_name', '')
  )
  on conflict (id) do nothing;
  begin
    v_tenant := (new.raw_user_meta_data->>'tenant_id')::uuid;
  exception when others then
    v_tenant := null;
  end;
  if v_tenant is not null and exists (select 1 from public.tenants where id = v_tenant and active) then
    insert into public.memberships (user_id, tenant_id) values (new.id, v_tenant) on conflict do nothing;
  end if;
  return new;
end;
$$;

-- Un usuario con sesión que entra al sitio de otra empresa queda inscrito como alumno.
create or replace function public.join_tenant(p_tenant uuid)
returns void language sql volatile security definer set search_path = public as $$
  insert into public.memberships (user_id, tenant_id)
  select auth.uid(), t.id from public.tenants t
  where t.id = p_tenant and t.active and auth.uid() is not null
  on conflict do nothing;
$$;

-- El administrador de una empresa da o quita el rol de administrador por correo.
create or replace function public.set_member_role(p_tenant uuid, p_email text, p_role text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  v_user uuid;
begin
  if not public.is_tenant_admin(p_tenant) then raise exception 'Sin permiso'; end if;
  if p_role not in ('admin', 'student') then raise exception 'Rol inválido'; end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  if v_user is null then return 'Esa persona aún no tiene cuenta: pídele que se registre en el sitio primero.'; end if;
  if v_user = auth.uid() and p_role <> 'admin' and not public.is_super_admin() then
    return 'No puedes quitarte a ti mismo el rol de administrador.';
  end if;
  insert into public.memberships (user_id, tenant_id, role) values (v_user, p_tenant, p_role)
  on conflict (user_id, tenant_id) do update set role = excluded.role;
  return 'ok';
end;
$$;

-- Lista de miembros con su correo, solo para administradores de la empresa.
create or replace function public.tenant_members(p_tenant uuid)
returns table (user_id uuid, email text, first_name text, last_name text, role text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.user_id, u.email::text, p.first_name, p.last_name, m.role, m.created_at
  from public.memberships m
  join auth.users u on u.id = m.user_id
  left join public.profiles p on p.id = m.user_id
  where m.tenant_id = p_tenant and public.is_tenant_admin(p_tenant)
  order by m.role, m.created_at desc;
$$;

-- El superadministrador crea una empresa nueva y su primer administrador (si ya tiene cuenta).
create or replace function public.create_tenant(p_name text, p_slug text, p_domain text, p_admin_email text)
returns uuid language plpgsql volatile security definer set search_path = public as $$
declare
  v_tenant uuid;
  v_user uuid;
begin
  if not public.is_super_admin() then raise exception 'Sin permiso'; end if;
  insert into public.tenants (name, slug, hero_title)
  values (trim(p_name), lower(trim(p_slug)), 'Cursos de ' || trim(p_name))
  returning id into v_tenant;
  if coalesce(trim(p_domain), '') <> '' then
    insert into public.tenant_domains (domain, tenant_id) values (lower(trim(p_domain)), v_tenant);
  end if;
  if coalesce(trim(p_admin_email), '') <> '' then
    select id into v_user from auth.users where lower(email) = lower(trim(p_admin_email));
    if v_user is not null then
      insert into public.memberships (user_id, tenant_id, role) values (v_user, v_tenant, 'admin')
      on conflict (user_id, tenant_id) do update set role = 'admin';
    end if;
  end if;
  return v_tenant;
end;
$$;

-- Solo el superadministrador puede cambiar la dirección interna o desactivar una empresa.
create or replace function public.protect_tenant_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_super_admin()
     and (new.slug <> old.slug or new.active <> old.active) then
    raise exception 'Solo el superadministrador puede cambiar la dirección o el estado de la empresa';
  end if;
  return new;
end;
$$;
drop trigger if exists protect_tenant_fields on public.tenants;
create trigger protect_tenant_fields before update on public.tenants
  for each row execute function public.protect_tenant_fields();

-- Nadie puede darse superadministrador a sí mismo.
create or replace function public.protect_profile_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_super_admin()
     and (new.is_super_admin <> old.is_super_admin or new.is_admin <> old.is_admin) then
    raise exception 'Sin permiso';
  end if;
  return new;
end;
$$;
drop trigger if exists protect_profile_fields on public.profiles;
create trigger protect_profile_fields before update on public.profiles
  for each row execute function public.protect_profile_fields();

-- Verificación pública: por código exacto y dentro de la empresa del sitio.
drop function if exists public.verify_certificate(text);
create or replace function public.verify_certificate(p_code text, p_tenant uuid)
returns table (
  code text, first_name text, last_name text, course_title text,
  modality text, hours int, issued_at date, expires_at date, revoked boolean
) language sql stable security definer set search_path = public as $$
  select c.code, c.first_name, c.last_name, c.course_title, c.modality, c.hours,
         c.issued_at, c.expires_at, c.revoked
  from public.certificates c
  where c.code = upper(trim(p_code)) and c.tenant_id = p_tenant;
$$;

-- 4. Seguridad por filas -----------------------------------------------------------------------

alter table public.tenants enable row level security;
alter table public.tenant_domains enable row level security;
alter table public.memberships enable row level security;

drop policy if exists "empresas visibles" on public.tenants;
create policy "empresas visibles" on public.tenants
  for select using (active or public.is_tenant_admin(id));
drop policy if exists "admin edita su empresa" on public.tenants;
create policy "admin edita su empresa" on public.tenants
  for update using (public.is_tenant_admin(id)) with check (public.is_tenant_admin(id));
drop policy if exists "superadmin crea empresas" on public.tenants;
create policy "superadmin crea empresas" on public.tenants
  for insert with check (public.is_super_admin());
drop policy if exists "superadmin borra empresas" on public.tenants;
create policy "superadmin borra empresas" on public.tenants
  for delete using (public.is_super_admin());

drop policy if exists "dominios visibles" on public.tenant_domains;
create policy "dominios visibles" on public.tenant_domains for select using (true);
drop policy if exists "superadmin dominios" on public.tenant_domains;
create policy "superadmin dominios" on public.tenant_domains
  for all using (public.is_super_admin()) with check (public.is_super_admin());

drop policy if exists "membresia propia o de mi empresa" on public.memberships;
create policy "membresia propia o de mi empresa" on public.memberships
  for select using (user_id = auth.uid() or public.is_tenant_admin(tenant_id));
drop policy if exists "admin quita miembros" on public.memberships;
create policy "admin quita miembros" on public.memberships
  for delete using (public.is_tenant_admin(tenant_id) and user_id <> auth.uid());

drop policy if exists "perfil propio" on public.profiles;
create policy "perfil propio" on public.profiles
  for select using (
    id = auth.uid() or public.is_super_admin() or exists (
      select 1 from public.memberships m where m.user_id = profiles.id and public.is_tenant_admin(m.tenant_id)
    )
  );
drop policy if exists "editar perfil propio" on public.profiles;
create policy "editar perfil propio" on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "cursos publicados" on public.courses;
create policy "cursos publicados" on public.courses
  for select using (published or public.is_tenant_admin(tenant_id));
drop policy if exists "admin cursos" on public.courses;
create policy "admin cursos" on public.courses
  for all using (public.is_tenant_admin(tenant_id)) with check (public.is_tenant_admin(tenant_id));

drop policy if exists "lecciones de cursos publicados" on public.lessons;
create policy "lecciones de cursos publicados" on public.lessons
  for select using (
    public.is_tenant_admin(public.course_tenant(course_id))
    or exists (select 1 from public.courses c where c.id = course_id and c.published)
  );
drop policy if exists "admin lecciones" on public.lessons;
create policy "admin lecciones" on public.lessons
  for all using (public.is_tenant_admin(public.course_tenant(course_id)))
  with check (public.is_tenant_admin(public.course_tenant(course_id)));

drop policy if exists "admin ve progreso" on public.progress;
create policy "admin ve progreso" on public.progress
  for select using (public.is_tenant_admin(public.lesson_tenant(lesson_id)));

drop policy if exists "certificados propios" on public.certificates;
create policy "certificados propios" on public.certificates
  for select using (user_id = auth.uid() or public.is_tenant_admin(tenant_id));
drop policy if exists "admin certificados" on public.certificates;
create policy "admin certificados" on public.certificates
  for all using (public.is_tenant_admin(tenant_id))
  with check (
    public.is_tenant_admin(tenant_id)
    and (course_id is null or public.course_tenant(course_id) = tenant_id)
  );

-- 5. Permisos para la API de Supabase ----------------------------------------------------------

grant usage on schema public to anon, authenticated;
grant select on public.tenants, public.tenant_domains, public.courses, public.lessons to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on function public.is_admin(), public.is_super_admin(), public.is_tenant_admin(uuid),
  public.course_tenant(uuid), public.lesson_tenant(uuid) to anon, authenticated;
grant execute on function public.verify_certificate(text, uuid) to anon, authenticated;
revoke execute on function public.join_tenant(uuid), public.set_member_role(uuid, text, text),
  public.tenant_members(uuid), public.create_tenant(text, text, text, text) from anon, public;
grant execute on function public.join_tenant(uuid), public.set_member_role(uuid, text, text),
  public.tenant_members(uuid), public.create_tenant(text, text, text, text) to authenticated;
