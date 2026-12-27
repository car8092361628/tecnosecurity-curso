-- Roles dentro de cada empresa (Administrador, Instructor, Alumno) y logo subido como archivo.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de academico.sql (y antes de mejoras.sql).
-- Se puede ejecutar más de una vez sin perder datos.

-- 1. Nuevo rol "instructor" en las membresías -------------------------------------------------------------

alter table public.memberships drop constraint if exists memberships_role_check;
alter table public.memberships add constraint memberships_role_check check (role in ('admin', 'instructor', 'student'));

-- 2. Siempre queda al menos un administrador por empresa -----------------------------------------------------

create or replace function public.keep_one_admin()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.role <> 'admin' or auth.uid() is null or public.is_super_admin() then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.role = 'admin' and new.tenant_id = old.tenant_id then
    return new;
  end if;
  -- Al borrar la empresa entera se borran sus membresías: eso sí se permite.
  if not exists (select 1 from public.tenants where id = old.tenant_id) then
    return coalesce(new, old);
  end if;
  if not exists (
    select 1 from public.memberships
    where tenant_id = old.tenant_id and role = 'admin' and user_id <> old.user_id
  ) then
    raise exception 'La empresa debe tener al menos un administrador';
  end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists keep_one_admin on public.memberships;
create trigger keep_one_admin before update or delete on public.memberships
  for each row execute function public.keep_one_admin();

-- 3. El administrador de la empresa asigna roles por correo ----------------------------------------------------
-- Instructor: crea y edita sus cursos de la empresa (que el administrador revisa antes de publicar),
-- sin gestionar personas. Se apoya en la tabla de instructores, aprobado de inmediato.

create or replace function public.set_member_role(p_tenant uuid, p_email text, p_role text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  v_user uuid;
  v_old text;
  v_name text;
  v_slug text;
begin
  if not public.is_tenant_admin(p_tenant) then raise exception 'Sin permiso'; end if;
  if p_role not in ('admin', 'instructor', 'student') then raise exception 'Rol inválido'; end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  if v_user is null then return 'Esa persona aún no tiene cuenta: pídele que se registre en el sitio primero, o invítala desde Alumnos.'; end if;
  select role into v_old from public.memberships where user_id = v_user and tenant_id = p_tenant;
  if v_user = auth.uid() and p_role <> 'admin' and not public.is_super_admin() then
    return 'No puedes quitarte a ti mismo el rol de administrador.';
  end if;
  if v_old = 'admin' and p_role <> 'admin' and not exists (
    select 1 from public.memberships where tenant_id = p_tenant and role = 'admin' and user_id <> v_user
  ) then
    return 'La empresa debe tener al menos un administrador.';
  end if;

  insert into public.memberships (user_id, tenant_id, role) values (v_user, p_tenant, p_role)
  on conflict (user_id, tenant_id) do update set role = excluded.role;

  if p_role = 'instructor' then
    select nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '') into v_name
    from public.profiles p where p.id = v_user;
    v_name := left(coalesce(v_name, split_part(trim(p_email), '@', 1)), 80);
    if char_length(v_name) < 2 then v_name := 'Instructor'; end if;
    v_slug := coalesce(nullif(trim(both '-' from regexp_replace(lower(translate(v_name,
      'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun')), '[^a-z0-9]+', '-', 'g')), ''), 'instructor');
    v_slug := left(v_slug, 60) || '-' || left(replace(v_user::text, '-', ''), 4);
    if char_length(v_slug) < 3 then v_slug := 'instructor-' || left(replace(v_user::text, '-', ''), 4); end if;
    insert into public.instructors (user_id, tenant_id, slug, display_name, status, review_note)
    values (v_user, p_tenant, v_slug, v_name, 'approved', '')
    on conflict (user_id, tenant_id) do update set status = 'approved', review_note = '';
  elsif v_old = 'instructor' then
    update public.instructors set status = 'rejected', review_note = 'Ya no tiene el rol de instructor en la empresa.'
    where user_id = v_user and tenant_id = p_tenant;
  end if;
  return 'ok';
end;
$$;
grant execute on function public.set_member_role(uuid, text, text) to authenticated;

-- 4. Logo de la empresa como archivo (bucket público, 1 MB) -----------------------------------------------------
-- Ruta: <id de la empresa>/<nombre>. Solo el administrador de esa empresa puede subirlo o cambiarlo.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tenant-logos', 'tenant-logos', true, 1048576, array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "subir logo de empresa" on storage.objects;
create policy "subir logo de empresa" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'tenant-logos' and public.is_tenant_admin(public.try_uuid((storage.foldername(name))[1])));
drop policy if exists "cambiar logo de empresa" on storage.objects;
create policy "cambiar logo de empresa" on storage.objects
  for update to authenticated
  using (bucket_id = 'tenant-logos' and public.is_tenant_admin(public.try_uuid((storage.foldername(name))[1])))
  with check (bucket_id = 'tenant-logos' and public.is_tenant_admin(public.try_uuid((storage.foldername(name))[1])));
drop policy if exists "borrar logo de empresa" on storage.objects;
create policy "borrar logo de empresa" on storage.objects
  for delete to authenticated
  using (bucket_id = 'tenant-logos' and public.is_tenant_admin(public.try_uuid((storage.foldername(name))[1])));
drop policy if exists "ver logos de empresa" on storage.objects;
create policy "ver logos de empresa" on storage.objects
  for select using (bucket_id = 'tenant-logos');
