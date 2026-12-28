-- TecnoSecurity: endurecimiento fase 3 (invitaciones con correo verificado y segundo factor en la base).
-- Aplicar DESPUÉS de 03_invitaciones_y_permisos.sql. Probar primero en Supabase de pruebas. Es re-ejecutable.
-- Si vuelves a ejecutar multiempresa, instructores, empresas, academico o 03, ejecuta este archivo al final.
--
-- ANTES de aplicarlo en producción:
--   1. Cada administrador e instructor activa su app en /mi-cuenta/seguridad. Sin segundo factor
--      dejan de tener permisos de gestión hasta activarla (la app los lleva a esa pantalla).
--   2. En Supabase Auth, "Confirm email" debe estar activado. Apagado, Supabase da por bueno
--      cualquier correo, también al cambiarlo, y ninguna regla de la base puede suplir esa prueba.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Segundo factor ───────────────────────────────────────────────────────────────────────────
-- La sesión pasó el segundo factor (aal2). Se lee del token que valida Supabase, no del navegador.
CREATE OR REPLACE FUNCTION public.session_has_mfa()
 RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $function$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', '') = 'aal2';
$function$;
-- La usan las políticas de tablas públicas, por eso también anon.
REVOKE EXECUTE ON FUNCTION public.session_has_mfa() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.session_has_mfa() TO anon, authenticated;

-- Las funciones de rol son la base de todas las políticas y de las funciones admin_*:
-- con solo la contraseña responden "no", también por la API directa.
CREATE OR REPLACE FUNCTION public.is_super_admin()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select public.session_has_mfa()
    and coalesce((select is_super_admin from public.profiles where id = auth.uid()), false);
$function$;

CREATE OR REPLACE FUNCTION public.is_tenant_admin(p_tenant uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select public.is_super_admin() or (public.session_has_mfa() and exists (
    select 1 from public.memberships
    where user_id = auth.uid() and tenant_id = p_tenant and role = 'admin'
  ));
$function$;

CREATE OR REPLACE FUNCTION public.is_instructor(p_tenant uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select public.session_has_mfa() and exists (
    select 1 from public.instructors
    where user_id = auth.uid() and tenant_id = p_tenant and status = 'approved'
  );
$function$;

CREATE OR REPLACE FUNCTION public.owns_course(p_course uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select public.session_has_mfa() and exists (
    select 1 from public.courses c
    join public.instructors i on i.user_id = c.instructor_id and i.tenant_id = c.tenant_id
    where c.id = p_course and c.instructor_id = auth.uid() and i.status = 'approved'
  );
$function$;

CREATE OR REPLACE FUNCTION public.shares_tenant_as_admin(p_user uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select public.session_has_mfa() and exists (
    select 1 from public.memberships mine
    join public.memberships theirs on theirs.tenant_id = mine.tenant_id
    where mine.user_id = auth.uid() and mine.role = 'admin' and theirs.user_id = p_user
  );
$function$;

-- ── 2. Invitaciones solo con correo verificado ──────────────────────────────────────────────────
-- Verdadero si la persona demostró que el correo es suyo: abrió el correo de confirmación, entró
-- con un código o enlace enviado por correo, o usa Google o Apple con ese mismo correo verificado.
-- Una cuenta confirmada automáticamente (sin envío de correo) no cuenta.
CREATE OR REPLACE FUNCTION public.my_email_verified()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null and (
      u.confirmation_sent_at is not null
      or exists (
        select 1 from auth.identities i
        where i.user_id = u.id and i.provider <> 'email'
          and lower(i.identity_data ->> 'email') = lower(u.email)
          and i.identity_data ->> 'email_verified' = 'true'
      )
      or exists (
        select 1
        from jsonb_array_elements(coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb -> 'amr', '[]'::jsonb)) a
        where a ->> 'method' in ('otp', 'magiclink', 'recovery', 'invite', 'email/signup')
      )
    )
  );
$function$;
REVOKE EXECUTE ON FUNCTION public.my_email_verified() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_email_verified() TO authenticated;

CREATE OR REPLACE FUNCTION public.accept_invitation(p_tenant uuid)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare
  r record;
  v_email text;
begin
  if auth.uid() is null or not public.my_email_verified() then return false; end if;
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

-- Cuenta nueva: al crearse todavía no demostró que el correo es suyo, así que nunca toma la
-- invitación aquí. Queda pendiente y la persona la acepta en el sitio después de confirmar.
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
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
  if exists (select 1 from public.tenants where id = v_tenant and active and open_signup) then
    insert into public.memberships (user_id, tenant_id) values (new.id, v_tenant) on conflict do nothing;
  end if;
  return new;
end;
$function$;

COMMIT;
