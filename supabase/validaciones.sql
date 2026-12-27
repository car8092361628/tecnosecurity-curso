-- Validaciones adicionales del registro: verificación del correo con un código, revalidación anual,
-- denuncias de alumnos y señales de calidad de los instructores.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de roles-marca.sql (y antes de mejoras.sql).
-- Se puede ejecutar más de una vez sin perder datos.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- 1. Ajustes de la plataforma (solo el administrador general) -------------------------------------------------

create table if not exists public.platform_settings (
  key text primary key check (key ~ '^[a-z_]{3,60}$'),
  value jsonb not null default 'false',
  updated_at timestamptz not null default now()
);
alter table public.platform_settings enable row level security;
drop policy if exists "ajustes del superadmin" on public.platform_settings;
create policy "ajustes del superadmin" on public.platform_settings
  for all using (public.is_super_admin()) with check (public.is_super_admin());
grant select, insert, update, delete on public.platform_settings to authenticated;

create or replace function public.setting_bool(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true'::jsonb from public.platform_settings where key = p_key), false);
$$;
grant execute on function public.setting_bool(text) to anon, authenticated;

-- 2. Columnas nuevas de la solicitud ------------------------------------------------------------------------

alter table public.applications add column if not exists email_verified_at timestamptz;
alter table public.applications add column if not exists approved_at timestamptz;
alter table public.applications add column if not exists revalidate_by date;
alter table public.applications add column if not exists last_revalidated_at timestamptz;
create index if not exists applications_revalidate_idx on public.applications (revalidate_by) where status = 'approved';

-- Estas columnas solo las cambia el sistema. Si el solicitante cambia su correo, debe verificarlo otra vez.
create or replace function public.protect_application_extra()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    new.approved_at := coalesce(new.approved_at, now());
    if new.revalidate_by is null or new.revalidate_by < current_date then
      new.revalidate_by := current_date + 365;
    end if;
  end if;
  if auth.uid() is null or public.is_super_admin()
     or coalesce(current_setting('app.application_system_change', true), '') = new.id::text then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.email_verified_at := null;
    new.approved_at := null;
    new.revalidate_by := null;
    new.last_revalidated_at := null;
    return new;
  end if;
  new.approved_at := old.approved_at;
  new.revalidate_by := old.revalidate_by;
  new.last_revalidated_at := old.last_revalidated_at;
  new.email_verified_at := case when lower(new.contact_email) = lower(old.contact_email) then old.email_verified_at end;
  return new;
end;
$$;
drop trigger if exists protect_application_extra on public.applications;
create trigger protect_application_extra before insert or update on public.applications
  for each row execute function public.protect_application_extra();

-- 3. Código para verificar el correo de contacto -----------------------------------------------------------------
-- El servidor genera el código, lo guarda con la clave de servicio y lo envía por correo.
-- El solicitante nunca puede leer ni crear el código desde el navegador.

create table if not exists public.contact_codes (
  application_id uuid primary key references public.applications(id) on delete cascade,
  email text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  sent_count int not null default 1,
  sent_at timestamptz not null default now()
);
alter table public.contact_codes enable row level security;
revoke all on public.contact_codes from anon, authenticated;

-- Solo para la clave de servicio: guarda el código (ya convertido en hash) y limita los envíos.
create or replace function public.store_contact_code(p_application uuid, p_user uuid, p_hash text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  a public.applications;
  c public.contact_codes;
begin
  select * into a from public.applications where id = p_application and user_id = p_user;
  if not found then return 'La solicitud no existe.'; end if;
  -- También después de enviar, mientras se revisa: así puede verificar el correo al terminar.
  if a.status not in ('draft', 'needs_changes', 'submitted', 'in_review') then return 'Esta solicitud ya no admite códigos.'; end if;
  if not public.valid_email(a.contact_email) then return 'Guarda primero un correo de contacto válido.'; end if;
  select * into c from public.contact_codes where application_id = p_application;
  if found and c.sent_at > now() - interval '1 minute' then return 'Espera un minuto antes de pedir otro código.'; end if;
  if found and c.sent_at > now() - interval '1 day' and c.sent_count >= 5 then
    return 'Pediste demasiados códigos hoy. Intenta mañana.';
  end if;
  insert into public.contact_codes (application_id, email, code_hash, expires_at)
  values (p_application, lower(a.contact_email), p_hash, now() + interval '15 minutes')
  on conflict (application_id) do update set
    email = excluded.email, code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0,
    sent_count = case when contact_codes.sent_at > now() - interval '1 day' then contact_codes.sent_count + 1 else 1 end,
    sent_at = now();
  return 'ok:' || lower(a.contact_email);
end;
$$;
revoke execute on function public.store_contact_code(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.store_contact_code(uuid, uuid, text) to service_role;

-- El hash se calcula igual en el servidor: sha256("<código>:<id de la solicitud>").
create or replace function public.contact_code_hash(p_code text, p_application uuid)
returns text language sql immutable set search_path = public, extensions as $$
  select encode(digest(regexp_replace(coalesce(p_code, ''), '[^0-9]', '', 'g') || ':' || p_application::text, 'sha256'), 'hex');
$$;

-- El solicitante escribe el código que recibió.
create or replace function public.verify_contact_code(p_application uuid, p_code text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  c public.contact_codes;
  a public.applications;
begin
  select * into a from public.applications where id = p_application and user_id = auth.uid();
  if not found then return 'La solicitud no existe.'; end if;
  select * into c from public.contact_codes where application_id = p_application;
  if not found then return 'Pide primero un código.'; end if;
  if c.expires_at < now() then return 'El código venció. Pide uno nuevo.'; end if;
  if c.attempts >= 5 then return 'Demasiados intentos. Pide un código nuevo.'; end if;
  if c.email <> lower(a.contact_email) then return 'Cambiaste el correo: pide un código nuevo.'; end if;
  if c.code_hash <> public.contact_code_hash(p_code, p_application) then
    update public.contact_codes set attempts = attempts + 1 where application_id = p_application;
    return 'El código no es correcto.';
  end if;
  perform set_config('app.application_system_change', p_application::text, true);
  perform set_config('app.submitting_application', p_application::text, true);
  update public.applications set email_verified_at = now() where id = p_application;
  perform set_config('app.application_system_change', '', true);
  perform set_config('app.submitting_application', '', true);
  delete from public.contact_codes where application_id = p_application;
  return 'ok';
end;
$$;
revoke execute on function public.verify_contact_code(uuid, text) from public, anon;
grant execute on function public.verify_contact_code(uuid, text) to authenticated;

-- 4. Revalidación anual ----------------------------------------------------------------------------------------

-- El dueño confirma que sus datos siguen vigentes (desde 30 días antes del vencimiento).
create or replace function public.confirm_revalidation(p_application uuid)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  a public.applications;
begin
  select * into a from public.applications where id = p_application and user_id = auth.uid();
  if not found or a.status <> 'approved' then return 'Esta solicitud no se puede revalidar.'; end if;
  if a.revalidate_by is not null and a.revalidate_by > current_date + 30 then
    return 'Todavía no hace falta: podrás revalidar desde 30 días antes del vencimiento.';
  end if;
  perform set_config('app.application_system_change', p_application::text, true);
  perform set_config('app.submitting_application', p_application::text, true);
  update public.applications set last_revalidated_at = now(), revalidate_by = current_date + 365 where id = p_application;
  perform set_config('app.application_system_change', '', true);
  perform set_config('app.submitting_application', '', true);
  insert into public.application_events (application_id, actor, action) values (p_application, auth.uid(), 'revalidated');
  return 'ok';
end;
$$;
revoke execute on function public.confirm_revalidation(uuid) from public, anon;
grant execute on function public.confirm_revalidation(uuid) to authenticated;

-- Suspende las cuentas que no revalidaron dentro de los 30 días posteriores al vencimiento.
-- Se ejecuta al abrir la bandeja de registros (y se puede programar con pg_cron si está activo).
create or replace function public.enforce_revalidation()
returns int language plpgsql volatile security definer set search_path = public as $$
declare
  a public.applications;
  n int := 0;
begin
  if auth.uid() is not null and not public.is_super_admin() then raise exception 'Sin permiso'; end if;
  for a in select * from public.applications where status = 'approved' and revalidate_by < current_date - 30 loop
    if a.kind = 'company' then
      update public.tenants set active = false where id = a.tenant_id;
    else
      update public.instructors set status = 'rejected', review_note = 'Suspendido: no revalidó sus datos a tiempo.'
      where user_id = a.user_id and tenant_id = a.tenant_id;
    end if;
    update public.applications set status = 'suspended', decision_note = 'No se revalidaron los datos a tiempo.'
    where id = a.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function public.enforce_revalidation() from public, anon;
grant execute on function public.enforce_revalidation() to authenticated;

-- 5. Lo que falta para enviar (registro.sql lo suma si existe) ------------------------------------------------------

create or replace function public.application_problems_extra(p_application uuid)
returns text[] language sql stable security definer set search_path = public as $$
  select case
    when public.setting_bool('verify_contact_email') and a.email_verified_at is null
      then array['Verifica tu correo de contacto con el código que te enviamos.']
    else '{}'::text[]
  end
  from public.applications a where a.id = p_application;
$$;
grant execute on function public.application_problems_extra(uuid) to authenticated;

-- 6. Denuncias -------------------------------------------------------------------------------------------------

create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references auth.users(id) on delete set null,
  tenant_id uuid references public.tenants(id) on delete cascade,
  target_type text not null check (target_type in ('course', 'instructor')),
  target_id uuid not null,
  target_label text not null default '' check (char_length(target_label) <= 200),
  reason text not null check (reason in ('inapropiado', 'copiado', 'fraude', 'enganoso', 'otro')),
  details text not null default '' check (char_length(details) <= 2000),
  status text not null default 'open' check (status in ('open', 'reviewed', 'dismissed')),
  admin_note text not null default '' check (char_length(admin_note) <= 1000),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index if not exists content_reports_status_idx on public.content_reports (status, created_at desc);
create index if not exists content_reports_reporter_idx on public.content_reports (reporter_id);
create index if not exists content_reports_tenant_idx on public.content_reports (tenant_id);

create or replace function public.submit_report(p_tenant uuid, p_type text, p_target uuid, p_reason text, p_details text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  v_label text;
begin
  if auth.uid() is null then return 'Inicia sesión para denunciar.'; end if;
  if p_type not in ('course', 'instructor') or p_reason not in ('inapropiado', 'copiado', 'fraude', 'enganoso', 'otro') then
    return 'Datos inválidos.';
  end if;
  if p_type = 'course' then
    select title into v_label from public.courses where id = p_target and tenant_id = p_tenant;
  else
    select display_name into v_label from public.instructors where user_id = p_target and tenant_id = p_tenant;
  end if;
  if v_label is null then return 'No encontramos lo que quieres denunciar.'; end if;
  if (select count(*) from public.content_reports
      where reporter_id = auth.uid() and created_at > now() - interval '1 day') >= 5 then
    return 'Ya enviaste varias denuncias hoy. Intenta mañana.';
  end if;
  if exists (select 1 from public.content_reports where reporter_id = auth.uid() and target_type = p_type
             and target_id = p_target and status = 'open') then
    return 'Ya denunciaste esto. Lo estamos revisando.';
  end if;
  insert into public.content_reports (reporter_id, tenant_id, target_type, target_id, target_label, reason, details)
  values (auth.uid(), p_tenant, p_type, p_target, left(v_label, 200), p_reason, left(trim(coalesce(p_details, '')), 2000));
  return 'ok';
end;
$$;
revoke execute on function public.submit_report(uuid, text, uuid, text, text) from public, anon;
grant execute on function public.submit_report(uuid, text, uuid, text, text) to authenticated;

alter table public.content_reports enable row level security;
drop policy if exists "ver denuncias" on public.content_reports;
create policy "ver denuncias" on public.content_reports
  for select using (public.is_super_admin() or reporter_id = (select auth.uid()));
drop policy if exists "revisar denuncias" on public.content_reports;
create policy "revisar denuncias" on public.content_reports
  for update using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "borrar denuncias" on public.content_reports;
create policy "borrar denuncias" on public.content_reports
  for delete using (public.is_super_admin());
revoke insert on public.content_reports from anon, authenticated;
grant select, update, delete on public.content_reports to authenticated;

-- 7. Calidad de los instructores -------------------------------------------------------------------------------
-- Revisión automática: calificación promedio menor a 3 (con 10 reseñas o más) o más del 10% de reembolsos
-- (con 10 ventas o más).

create or replace function public.instructor_quality()
returns table (
  user_id uuid, tenant_id uuid, tenant_name text, display_name text, slug text,
  reviews int, rating_avg numeric, sales int, refunds int, refund_rate numeric, flagged boolean
) language sql stable security definer set search_path = public as $$
  with r as (
    select c.instructor_id, c.tenant_id, count(*)::int as n, round(avg(rv.rating)::numeric, 2) as avg
    from public.reviews rv join public.courses c on c.id = rv.course_id
    where c.instructor_id is not null group by c.instructor_id, c.tenant_id
  ), p as (
    select instructor_id, tenant_id,
      count(*) filter (where status in ('completed', 'refunded'))::int as sales,
      count(*) filter (where status = 'refunded')::int as refunds
    from public.payments where instructor_id is not null group by instructor_id, tenant_id
  ), q as (
    select i.user_id, i.tenant_id, t.name as tenant_name, i.display_name, i.slug,
      coalesce(r.n, 0) as reviews, r.avg as rating_avg, coalesce(p.sales, 0) as sales, coalesce(p.refunds, 0) as refunds,
      case when coalesce(p.sales, 0) > 0 then round(p.refunds::numeric / p.sales, 3) end as refund_rate
    from public.instructors i
    join public.tenants t on t.id = i.tenant_id
    left join r on r.instructor_id = i.user_id and r.tenant_id = i.tenant_id
    left join p on p.instructor_id = i.user_id and p.tenant_id = i.tenant_id
    where i.status = 'approved' and public.is_super_admin()
  )
  select q.*, ((q.reviews >= 10 and q.rating_avg < 3) or (q.sales >= 10 and q.refund_rate > 0.10)) as flagged
  from q
  order by flagged desc, rating_avg asc nulls last, display_name;
$$;
revoke execute on function public.instructor_quality() from public, anon;
grant execute on function public.instructor_quality() to authenticated;
