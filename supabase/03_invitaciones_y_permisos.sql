-- TecnoSecurity: endurecimiento fase 2 (empresas solo por invitación, funciones privilegiadas y archivos).
-- Aplicar DESPUÉS de 01_permisos.sql y 02_inscripciones_examenes.sql. Probar primero en Supabase de pruebas.
-- Es re-ejecutable. Si más adelante vuelves a ejecutar multiempresa.sql, empresas.sql, roles-marca.sql
-- o evaluacion.sql, vuelve a ejecutar este archivo al final (redefine funciones de esos archivos).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Empresas solo por invitación
--    Solo la academia pública (open_signup) acepta registro libre. En las demás empresas
--    se entra con una invitación que la persona acepta (o al crear la cuenta desde el sitio
--    de esa empresa con el correo invitado). Solo el superadministrador cambia open_signup.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS open_signup boolean NOT NULL DEFAULT false;
UPDATE public.tenants SET open_signup = true WHERE slug = 'tecnosecurity' AND NOT open_signup;

CREATE OR REPLACE FUNCTION public.protect_tenant_fields()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is not null and not public.is_super_admin()
     and (new.slug <> old.slug or new.active <> old.active or new.open_signup <> old.open_signup) then
    raise exception 'Solo el superadministrador puede cambiar la dirección, el estado o el registro libre de la empresa';
  end if;
  return new;
end;
$function$;

-- Entrar como alumno a una empresa: solo si tiene registro libre (se mantiene "returns void"
-- para que multiempresa.sql se pueda re-ejecutar sin error).
CREATE OR REPLACE FUNCTION public.join_tenant(p_tenant uuid)
 RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public'
AS $function$
  insert into public.memberships (user_id, tenant_id)
  select auth.uid(), t.id from public.tenants t
  where t.id = p_tenant and t.active and t.open_signup and auth.uid() is not null
  on conflict do nothing;
$function$;

-- Invitaciones pendientes del usuario actual (por su correo), con el nombre de la empresa.
CREATE OR REPLACE FUNCTION public.my_invitations()
 RETURNS TABLE (tenant_id uuid, tenant_slug text, tenant_name text, invited_at timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select t.id, t.slug, t.name, i.created_at
  from public.invitations i
  join public.tenants t on t.id = i.tenant_id and t.active
  join auth.users u on u.id = auth.uid()
  where i.claimed_at is null and i.email = lower(u.email)
    and not exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = t.id)
  order by i.created_at desc;
$function$;

-- Aceptar la invitación de una empresa: recién ahí la empresa ve a la persona.
CREATE OR REPLACE FUNCTION public.accept_invitation(p_tenant uuid)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare
  r record;
  v_email text;
begin
  if auth.uid() is null then return false; end if;
  select lower(email) into v_email from auth.users where id = auth.uid();
  select * into r from public.invitations
  where tenant_id = p_tenant and email = v_email and claimed_at is null
    and exists (select 1 from public.tenants t where t.id = p_tenant and t.active)
  limit 1;
  if not found then return false; end if;
  perform public.add_member(auth.uid(), r.tenant_id, r.first_name, r.last_name, r.group_id);
  update public.invitations set claimed_at = now() where id = r.id;
  return true;
end;
$function$;

-- Cuenta nueva: entra a la empresa desde cuyo sitio se registró solo si esa empresa tiene registro
-- libre o si invitó a ese correo. Las invitaciones de otras empresas quedan pendientes de aceptar.
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare
  v_tenant uuid;
  r record;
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
  if v_tenant is null or not exists (select 1 from public.tenants where id = v_tenant and active) then
    return new;
  end if;
  select * into r from public.invitations
  where tenant_id = v_tenant and email = lower(new.email) and claimed_at is null limit 1;
  if found then
    perform public.add_member(new.id, v_tenant, r.first_name, r.last_name, r.group_id);
    update public.invitations set claimed_at = now() where id = r.id;
  elsif exists (select 1 from public.tenants where id = v_tenant and open_signup) then
    insert into public.memberships (user_id, tenant_id) values (new.id, v_tenant) on conflict do nothing;
  end if;
  return new;
end;
$function$;

-- Importar alumnos (CSV): ya no agrega directamente a quien tiene cuenta; siempre crea una
-- invitación. La persona la acepta en su cuenta. "added" cuenta a quienes ya eran miembros.
CREATE OR REPLACE FUNCTION public.import_members(p_tenant uuid, p_rows jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare
  r jsonb;
  v_email text;
  v_first text;
  v_last text;
  v_group uuid;
  v_group_name text;
  v_user uuid;
  v_added int := 0;
  v_invited int := 0;
  v_errors jsonb := '[]'::jsonb;
begin
  if not public.is_tenant_admin(p_tenant) then raise exception 'Sin permiso'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'Máximo 2000 filas por archivo'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_email := lower(trim(coalesce(r->>'email', '')));
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      v_errors := v_errors || to_jsonb(coalesce(nullif(v_email, ''), '(fila sin correo)'));
      continue;
    end if;
    v_first := left(trim(coalesce(r->>'first_name', '')), 80);
    v_last := left(trim(coalesce(r->>'last_name', '')), 80);
    v_group := null;
    v_group_name := left(trim(coalesce(r->>'group', '')), 80);
    if v_group_name <> '' then
      insert into public.groups (tenant_id, name) values (p_tenant, v_group_name) on conflict (tenant_id, name) do nothing;
      select id into v_group from public.groups where tenant_id = p_tenant and name = v_group_name;
    end if;
    v_user := null;
    select u.id into v_user from auth.users u
    join public.memberships m on m.user_id = u.id and m.tenant_id = p_tenant
    where lower(u.email) = v_email;
    if v_user is not null then
      -- Ya es miembro (aceptó antes): solo se ajusta el grupo.
      perform public.add_member(v_user, p_tenant, v_first, v_last, v_group);
      v_added := v_added + 1;
    else
      insert into public.invitations (tenant_id, email, first_name, last_name, group_id)
      values (p_tenant, v_email, v_first, v_last, v_group)
      on conflict (tenant_id, email) do update set first_name = excluded.first_name, last_name = excluded.last_name,
        group_id = coalesce(excluded.group_id, invitations.group_id), claimed_at = null;
      v_invited := v_invited + 1;
    end if;
  end loop;
  return jsonb_build_object('added', v_added, 'invited', v_invited, 'errors', v_errors);
end;
$function$;

-- Asignar rol: el administrador de una empresa solo puede cambiar el rol de quien ya es miembro
-- (aceptó la invitación). El superadministrador puede asignarlo a cualquier cuenta.
CREATE OR REPLACE FUNCTION public.set_member_role(p_tenant uuid, p_email text, p_role text)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare
  v_user uuid;
  v_old text;
  v_name text;
  v_slug text;
begin
  if not public.is_tenant_admin(p_tenant) then raise exception 'Sin permiso'; end if;
  if p_role not in ('admin', 'instructor', 'student') then raise exception 'Rol inválido'; end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  select role into v_old from public.memberships where user_id = v_user and tenant_id = p_tenant;
  if v_user is null or (v_old is null and not public.is_super_admin()) then
    return 'Esa persona aún no es miembro de tu empresa: invítala desde Alumnos y, cuando acepte la invitación, asígnale el rol.';
  end if;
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
$function$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Funciones privilegiadas (SECURITY DEFINER): quitar a visitantes sin sesión (anon)
--    lo que no necesitan. Se conservan para anon las que usan las páginas públicas
--    (verificar certificado, contacto, visitas, errores, catálogo, perfil público de
--    instructor) y las que usan las políticas de tablas públicas (cursos, lecciones, reseñas…).
-- ─────────────────────────────────────────────────────────────────────────────
DO $acl$
DECLARE
  f text;
BEGIN
  -- Solo para usuarios con sesión.
  FOREACH f IN ARRAY ARRAY[
    'public.can_edit_application(uuid)',
    'public.can_view_application(uuid)',
    'public.import_members(uuid, jsonb)',
    'public.instructor_balances(uuid)',
    'public.tenant_report(uuid)',
    'public.shares_tenant_as_admin(uuid)',
    'public.setting_bool(text)',
    'public.group_tenant(uuid)',
    'public.exam_tenant(uuid)',
    'public.lesson_tenant(uuid)',
    'public.question_course(uuid)',
    'public.owns_exam(uuid)',
    'public.can_access_course(uuid)',
    'public.join_tenant(uuid)',
    'public.my_invitations()',
    'public.accept_invitation(uuid)'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
  -- Internas: solo las llaman otras funciones del servidor (nunca el navegador).
  FOREACH f IN ARRAY ARRAY[
    'public.application_owner(uuid)',
    'public.application_problems_academic(uuid)',
    'public.application_problems_extra(uuid)'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END
$acl$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Archivos (Storage)
-- ─────────────────────────────────────────────────────────────────────────────
-- Logos públicos: sin SVG (un SVG puede llevar código que se ejecuta al abrirlo).
UPDATE storage.buckets SET allowed_mime_types = ARRAY['image/png','image/jpeg','image/webp']
WHERE id = 'tenant-logos';

-- Entregas de tareas: solo formatos de documento, imagen y comprimidos.
UPDATE storage.buckets SET allowed_mime_types = ARRAY[
  'application/pdf','image/png','image/jpeg','image/webp','text/plain',
  'application/zip','application/x-zip-compressed',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation']
WHERE id = 'submissions';

-- El alumno no puede borrar el archivo de una entrega ya calificada (igual que la fila).
DROP POLICY IF EXISTS "borrar entregas" ON storage.objects;
CREATE POLICY "borrar entregas" ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'submissions'
  AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
  AND NOT EXISTS (
    SELECT 1 FROM public.assignment_submissions s
    WHERE s.file_path = objects.name AND s.grade IS NOT NULL
  )
);

COMMIT;
