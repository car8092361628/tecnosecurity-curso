-- Registro y validación de empresas e instructores independientes.
-- Un solo proceso: la persona llena su solicitud, adjunta documentos y la envía; el administrador general
-- la revisa, la aprueba, la rechaza o pide correcciones. Al aprobar una empresa se crea su espacio.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de contacto.sql (y antes de mejoras.sql).
-- Se puede ejecutar más de una vez sin perder datos.

-- 1. Tablas -------------------------------------------------------------------------------------------

create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('company', 'instructor')),
  status text not null default 'draft'
    check (status in ('draft', 'submitted', 'in_review', 'approved', 'rejected', 'needs_changes', 'suspended')),
  -- Identificación única: país + tipo + número (el número se guarda sin puntos, guiones ni espacios).
  country text not null default 'BO' check (country ~ '^[A-Z]{2}$'),
  id_type text not null default 'NIT' check (id_type in ('RNC', 'NIT', 'CI', 'RUC', 'RUT', 'CUIT', 'RFC', 'NIF', 'OTRO')),
  id_number text not null default '' check (id_number ~ '^[A-Z0-9]{0,20}$'),
  -- Datos de la empresa
  legal_name text not null default '' check (char_length(legal_name) <= 160),
  trade_name text not null default '' check (char_length(trade_name) <= 80),
  desired_slug text not null default '' check (desired_slug ~ '^[a-z0-9-]{0,40}$'),
  registration_number text not null default '' check (char_length(registration_number) <= 40),
  legal_rep_name text not null default '' check (char_length(legal_rep_name) <= 120),
  legal_rep_id text not null default '' check (char_length(legal_rep_id) <= 30),
  billing_address text not null default '' check (char_length(billing_address) <= 240),
  -- Datos de la persona (instructor independiente) y de contacto
  display_name text not null default '' check (char_length(display_name) <= 80),
  specialty text not null default '' check (char_length(specialty) <= 120),
  bio text not null default '' check (char_length(bio) <= 4000),
  paypal_email text not null default '' check (char_length(paypal_email) <= 160),
  contact_email text not null default '' check (char_length(contact_email) <= 160),
  phone text not null default '' check (char_length(phone) <= 30),
  terms_accepted boolean not null default false,
  copyright_accepted boolean not null default false,
  -- Revisión del administrador general
  check_identity boolean not null default false,
  check_documents boolean not null default false,
  check_academic boolean not null default false,
  decision_note text not null default '' check (char_length(decision_note) <= 1000),
  -- Sitio donde se postula el instructor, o empresa creada al aprobar la solicitud de una empresa.
  tenant_id uuid references public.tenants(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null
);
create index if not exists applications_user_idx on public.applications (user_id);
create index if not exists applications_status_idx on public.applications (status, kind);
create index if not exists applications_tenant_idx on public.applications (tenant_id);
create index if not exists applications_reviewed_by_idx on public.applications (reviewed_by);
-- Una misma identificación no puede estar en dos solicitudes vivas del mismo tipo.
create unique index if not exists applications_identity_key on public.applications (kind, country, id_type, id_number)
  where status not in ('draft', 'rejected') and id_number <> '';
-- Una persona tiene a lo sumo una solicitud abierta de cada tipo.
create unique index if not exists applications_open_key on public.applications (user_id, kind)
  where status <> 'rejected';

create table if not exists public.application_files (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  kind text not null check (kind in ('id_document', 'registration', 'selfie', 'authorization_letter', 'sample_lesson', 'other')),
  path text not null check (char_length(path) <= 400),
  name text not null default '' check (char_length(name) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists application_files_app_idx on public.application_files (application_id);

create table if not exists public.application_events (
  id bigint generated always as identity primary key,
  application_id uuid not null references public.applications(id) on delete cascade,
  actor uuid references auth.users(id) on delete set null,
  action text not null,
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists application_events_app_idx on public.application_events (application_id, created_at);
create index if not exists application_events_actor_idx on public.application_events (actor);

-- 2. Reglas de validación ------------------------------------------------------------------------------

-- Deja solo letras y números en mayúsculas: "1.234.567-LP" -> "1234567LP".
create or replace function public.normalize_id(p text)
returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g'));
$$;

-- Tipos de identificación aceptados (se actualiza también en bases ya creadas).
alter table public.applications drop constraint if exists applications_id_type_check;
alter table public.applications add constraint applications_id_type_check
  check (id_type in ('RNC', 'NIT', 'CI', 'RUC', 'RUT', 'CUIT', 'RFC', 'NIF', 'OTRO'));

-- Formato del número según país y tipo. Lo que no se conoce se acepta con un formato general
-- y lo confirma el administrador general con el documento.
create or replace function public.valid_id_format(p_country text, p_type text, p_number text)
returns boolean language sql immutable as $$
  select case
    when coalesce(p_number, '') !~ '^[A-Z0-9]{4,20}$' then false
    when p_type = 'RNC' then p_country = 'DO' and p_number ~ '^[0-9]{9}$'
    when p_country = 'DO' and p_type = 'CI' then p_number ~ '^[0-9]{11}$'
    when p_country = 'BO' and p_type = 'NIT' then p_number ~ '^[0-9]{7,12}$'
    when p_country = 'BO' and p_type = 'CI' then p_number ~ '^[0-9]{5,10}[A-Z0-9]{0,4}$'
    when p_type = 'RUC' and p_country = 'PE' then p_number ~ '^(10|15|17|20)[0-9]{9}$'
    when p_type = 'RUC' and p_country = 'EC' then p_number ~ '^[0-9]{13}$'
    when p_type = 'RUC' and p_country = 'PY' then p_number ~ '^[0-9]{6,9}$'
    when p_type = 'RUT' and p_country = 'CL' then p_number ~ '^[0-9]{7,8}[0-9K]$'
    when p_type = 'RUT' and p_country = 'UY' then p_number ~ '^[0-9]{12}$'
    when p_type = 'CUIT' then p_number ~ '^(20|23|24|27|30|33|34)[0-9]{9}$'
    when p_type = 'RFC' then p_number ~ '^[A-Z]{3,4}[0-9]{6}[A-Z0-9]{3}$'
    when p_type = 'NIF' then p_number ~ '^([0-9]{8}[A-Z]|[XYZ][0-9]{7}[A-Z]|[A-HJNPQRSUVW][0-9]{7}[0-9A-J])$'
    when p_type = 'NIT' and p_country = 'CO' then p_number ~ '^[0-9]{8,10}$'
    when p_type = 'CI' then p_number ~ '^[0-9]{5,12}[A-Z0-9]{0,3}$'
    else true
  end;
$$;

-- Correos gratuitos: una empresa que usa uno debe adjuntar una carta de autorización.
create or replace function public.is_free_email(p_email text)
returns boolean language sql immutable as $$
  select lower(split_part(coalesce(p_email, ''), '@', 2)) = any (array[
    'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.es', 'outlook.com', 'outlook.es', 'live.com', 'msn.com',
    'yahoo.com', 'yahoo.es', 'ymail.com', 'icloud.com', 'me.com', 'aol.com', 'gmx.com', 'proton.me', 'protonmail.com',
    'zoho.com', 'mail.com', 'yandex.com'
  ]);
$$;

create or replace function public.valid_email(p text)
returns boolean language sql immutable as $$
  select coalesce(p, '') ~* '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$';
$$;

-- Dirección interna (subdominio) disponible para una empresa nueva.
create or replace function public.slug_available(p_slug text, p_application uuid default null)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_slug, '') ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'
    and p_slug <> all (array['www', 'admin', 'api', 'app', 'mail', 'soporte', 'ayuda', 'blog', 'cursos', 'static', 'cdn'])
    and not exists (select 1 from public.tenants where slug = p_slug)
    and not exists (
      select 1 from public.applications a
      where a.kind = 'company' and a.desired_slug = p_slug and a.status not in ('draft', 'rejected')
        and a.id is distinct from p_application
    );
$$;

-- 3. Permisos auxiliares --------------------------------------------------------------------------------

create or replace function public.application_owner(p_application uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select user_id from public.applications where id = p_application;
$$;

-- El solicitante puede cambiar su solicitud solo mientras es borrador o le pidieron corregirla.
create or replace function public.can_edit_application(p_application uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin() or exists (
    select 1 from public.applications
    where id = p_application and user_id = auth.uid() and status in ('draft', 'needs_changes')
  );
$$;

create or replace function public.can_view_application(p_application uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin() or public.application_owner(p_application) = auth.uid();
$$;

-- 4. Reglas que el solicitante no puede saltarse ---------------------------------------------------------

create or replace function public.protect_application()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.id_number := public.normalize_id(new.id_number);
  new.desired_slug := lower(trim(new.desired_slug));
  new.updated_at := now();
  if auth.uid() is null or public.is_super_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    new.status := 'draft';
    new.submitted_at := null;
    new.check_identity := false;
    new.check_documents := false;
    new.check_academic := false;
    new.decision_note := '';
    new.reviewed_at := null;
    new.reviewed_by := null;
    if new.kind = 'company' then new.tenant_id := null; end if;
    return new;
  end if;
  -- El envío (submit_application) es el único cambio de estado que puede hacer el solicitante.
  if current_setting('app.submitting_application', true) = old.id::text then
    return new;
  end if;
  if old.status not in ('draft', 'needs_changes') then
    raise exception 'La solicitud ya fue enviada: espera la respuesta del administrador';
  end if;
  new.user_id := old.user_id;
  new.kind := old.kind;
  new.status := old.status;
  new.tenant_id := old.tenant_id;
  new.submitted_at := old.submitted_at;
  new.created_at := old.created_at;
  new.check_identity := old.check_identity;
  new.check_documents := old.check_documents;
  new.check_academic := old.check_academic;
  new.decision_note := old.decision_note;
  new.reviewed_at := old.reviewed_at;
  new.reviewed_by := old.reviewed_by;
  return new;
end;
$$;
drop trigger if exists protect_application on public.applications;
create trigger protect_application before insert or update on public.applications
  for each row execute function public.protect_application();

-- Historial: cada cambio de estado queda registrado con quién lo hizo.
create or replace function public.log_application_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.application_events (application_id, actor, action) values (new.id, auth.uid(), 'created');
  elsif new.status <> old.status then
    insert into public.application_events (application_id, actor, action, note)
    values (new.id, auth.uid(), new.status,
            case when new.status in ('rejected', 'needs_changes', 'suspended', 'approved') then new.decision_note else '' end);
  end if;
  return null;
end;
$$;
drop trigger if exists log_application_event on public.applications;
create trigger log_application_event after insert or update on public.applications
  for each row execute function public.log_application_event();

-- 5. Lo que le falta a una solicitud para poder enviarse -------------------------------------------------

create or replace function public.application_problems(p_application uuid)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare
  a public.applications;
  v text[] := '{}';
  v_files text[];
begin
  select * into a from public.applications where id = p_application;
  if not found or not public.can_view_application(p_application) then return array['La solicitud no existe.']; end if;
  select coalesce(array_agg(distinct kind), '{}') into v_files from public.application_files where application_id = a.id;

  if a.id_number = '' then
    v := v || 'Escribe el número de identificación.'::text;
  elsif not public.valid_id_format(a.country, a.id_type, a.id_number) then
    v := v || ('El número ' || a.id_number || ' no tiene un formato válido de ' || a.id_type || ' para el país elegido.');
  elsif exists (
    select 1 from public.applications o
    where o.id <> a.id and o.kind = a.kind and o.country = a.country and o.id_type = a.id_type
      and o.id_number = a.id_number and o.status not in ('draft', 'rejected')
  ) then
    v := v || (case when a.kind = 'company' then 'Ya hay una empresa registrada' else 'Ya hay un instructor registrado' end
               || ' con esa identificación. Si es tuya, escríbenos.');
  end if;
  if not public.valid_email(a.contact_email) then v := v || 'Escribe un correo de contacto válido.'::text; end if;
  if char_length(regexp_replace(a.phone, '[^0-9]', '', 'g')) < 7 then v := v || 'Escribe un teléfono de contacto.'::text; end if;
  if not ('id_document' = any (v_files)) then v := v || 'Adjunta el documento de identificación.'::text; end if;
  if not ('selfie' = any (v_files)) then v := v || 'Adjunta una foto sosteniendo la cédula.'::text; end if;

  if a.kind = 'company' then
    if char_length(a.legal_name) < 3 then v := v || 'Escribe la razón social.'::text; end if;
    if char_length(a.trade_name) < 2 then v := v || 'Escribe el nombre comercial.'::text; end if;
    if char_length(a.legal_rep_name) < 5 then v := v || 'Escribe el nombre del representante legal.'::text; end if;
    if char_length(public.normalize_id(a.legal_rep_id)) < 5 then v := v || 'Escribe la cédula del representante legal.'::text; end if;
    if char_length(a.billing_address) < 8 then v := v || 'Escribe la dirección fiscal para la facturación.'::text; end if;
    if not public.slug_available(a.desired_slug, a.id) then
      v := v || 'Elige otra dirección corta: esa no está disponible o no es válida (letras, números y guiones, de 3 a 40).'::text;
    end if;
    if not ('registration' = any (v_files)) then v := v || 'Adjunta la matrícula de comercio o el registro de la empresa.'::text; end if;
    if public.is_free_email(a.contact_email) and not ('authorization_letter' = any (v_files)) then
      v := v || 'Usas un correo gratuito: adjunta una carta de autorización firmada por el representante legal, o usa un correo con el dominio de la empresa.'::text;
    end if;
  else
    if char_length(a.display_name) < 5 then v := v || 'Escribe tu nombre completo.'::text; end if;
    if char_length(a.specialty) < 3 then v := v || 'Escribe tu especialidad.'::text; end if;
    if char_length(a.bio) < 50 then v := v || 'Cuéntanos sobre ti (al menos 50 caracteres).'::text; end if;
    if not public.valid_email(a.paypal_email) then v := v || 'Escribe el correo de tu cuenta PayPal para cobrar tus ventas.'::text; end if;
    if not ('sample_lesson' = any (v_files)) then v := v || 'Adjunta una lección de muestra (video de hasta 2 minutos).'::text; end if;
    if not a.copyright_accepted then v := v || 'Acepta la declaración de derechos de autor.'::text; end if;
  end if;
  if not a.terms_accepted then v := v || 'Acepta los términos y condiciones.'::text; end if;
  -- Formación académica (academico.sql). Si ese archivo aún no se ejecutó, esta revisión se omite.
  if to_regprocedure('public.application_problems_academic(uuid)') is not null then
    execute 'select public.application_problems_academic($1)' into v_files using a.id;
    v := v || coalesce(v_files, '{}');
  end if;
  -- Validaciones extra (validaciones.sql). Si ese archivo aún no se ejecutó, esta revisión se omite.
  if to_regprocedure('public.application_problems_extra(uuid)') is not null then
    execute 'select public.application_problems_extra($1)' into v_files using a.id;
    v := v || coalesce(v_files, '{}');
  end if;
  return v;
end;
$$;

-- Enviar la solicitud: devuelve 'ok' o la lista de lo que falta (una línea por problema).
create or replace function public.submit_application(p_application uuid)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  v_problems text[];
begin
  if not exists (
    select 1 from public.applications
    where id = p_application and user_id = auth.uid() and status in ('draft', 'needs_changes')
  ) then
    return 'Esta solicitud no se puede enviar.';
  end if;
  v_problems := public.application_problems(p_application);
  if coalesce(array_length(v_problems, 1), 0) > 0 then
    return array_to_string(v_problems, E'\n');
  end if;
  perform set_config('app.submitting_application', p_application::text, true);
  update public.applications set status = 'submitted', submitted_at = now(), decision_note = ''
  where id = p_application;
  perform set_config('app.submitting_application', '', true);
  return 'ok';
exception when unique_violation then
  return 'Ya hay otra solicitud con esa identificación.';
end;
$$;

-- 6. Decisión del administrador general ----------------------------------------------------------------

create or replace function public.review_application(p_application uuid, p_action text, p_note text default '')
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  a public.applications;
  v_note text := left(trim(coalesce(p_note, '')), 1000);
  v_problems text[];
  v_tenant uuid;
  v_slug text;
begin
  if not public.is_super_admin() then raise exception 'Sin permiso'; end if;
  select * into a from public.applications where id = p_application for update;
  if not found then return 'La solicitud no existe.'; end if;
  if p_action in ('reject', 'request_changes', 'suspend') and char_length(v_note) < 5 then
    return 'Escribe el motivo: el solicitante lo verá en su cuenta.';
  end if;

  if p_action = 'start_review' then
    if a.status <> 'submitted' then return 'Solo se puede revisar una solicitud enviada.'; end if;
    update public.applications set status = 'in_review', reviewed_by = auth.uid(), reviewed_at = now() where id = a.id;

  elsif p_action = 'request_changes' then
    if a.status not in ('submitted', 'in_review') then return 'Esta solicitud no está en revisión.'; end if;
    update public.applications set status = 'needs_changes', decision_note = v_note, reviewed_by = auth.uid(), reviewed_at = now() where id = a.id;

  elsif p_action = 'reject' then
    if a.status not in ('submitted', 'in_review', 'needs_changes') then return 'Esta solicitud no se puede rechazar.'; end if;
    update public.applications set status = 'rejected', decision_note = v_note, reviewed_by = auth.uid(), reviewed_at = now() where id = a.id;

  elsif p_action = 'approve' then
    if a.status not in ('submitted', 'in_review') then return 'Solo se puede aprobar una solicitud enviada o en revisión.'; end if;
    v_problems := public.application_problems(a.id);
    if coalesce(array_length(v_problems, 1), 0) > 0 then
      return 'Le faltan datos: ' || array_to_string(v_problems, ' ');
    end if;
    if not (a.check_identity and a.check_documents) then
      return 'Marca primero en la lista de control que revisaste la identificación y los documentos.';
    end if;
    if a.kind = 'company' then
      insert into public.tenants (name, slug, hero_title)
      values (a.trade_name, a.desired_slug, 'Cursos de ' || a.trade_name)
      returning id into v_tenant;
      insert into public.memberships (user_id, tenant_id, role) values (a.user_id, v_tenant, 'admin')
      on conflict (user_id, tenant_id) do update set role = 'admin';
    else
      v_tenant := a.tenant_id;
      if v_tenant is null then return 'La solicitud no indica en qué sitio enseñará.'; end if;
      insert into public.memberships (user_id, tenant_id) values (a.user_id, v_tenant) on conflict do nothing;
      v_slug := coalesce(nullif(trim(both '-' from regexp_replace(lower(translate(a.display_name,
        'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun')), '[^a-z0-9]+', '-', 'g')), ''), 'instructor');
      v_slug := left(v_slug, 60) || '-' || left(replace(a.id::text, '-', ''), 4);
      if char_length(v_slug) < 3 then v_slug := 'instructor-' || left(replace(a.id::text, '-', ''), 4); end if;
      insert into public.instructors (user_id, tenant_id, slug, display_name, specialty, bio, status, review_note)
      values (a.user_id, v_tenant, v_slug, left(a.display_name, 80), a.specialty, a.bio, 'approved', '')
      on conflict (user_id, tenant_id) do update
        set status = 'approved', review_note = '', display_name = excluded.display_name,
            specialty = excluded.specialty, bio = excluded.bio;
    end if;
    update public.applications set status = 'approved', tenant_id = v_tenant, decision_note = v_note,
      reviewed_by = auth.uid(), reviewed_at = now() where id = a.id;

  elsif p_action = 'suspend' then
    if a.status <> 'approved' then return 'Solo se puede suspender una solicitud aprobada.'; end if;
    if a.kind = 'company' then
      update public.tenants set active = false where id = a.tenant_id;
    else
      update public.instructors set status = 'rejected', review_note = left('Suspendido: ' || v_note, 1000)
      where user_id = a.user_id and tenant_id = a.tenant_id;
    end if;
    update public.applications set status = 'suspended', decision_note = v_note, reviewed_by = auth.uid(), reviewed_at = now() where id = a.id;

  elsif p_action = 'reactivate' then
    if a.status <> 'suspended' then return 'Solo se puede reactivar una solicitud suspendida.'; end if;
    if a.kind = 'company' then
      update public.tenants set active = true where id = a.tenant_id;
    else
      update public.instructors set status = 'approved', review_note = ''
      where user_id = a.user_id and tenant_id = a.tenant_id;
    end if;
    update public.applications set status = 'approved', decision_note = '', reviewed_by = auth.uid(), reviewed_at = now() where id = a.id;

  else
    return 'Acción desconocida.';
  end if;
  return 'ok';
exception when unique_violation then
  return 'Esa dirección corta ya la usa otra empresa: pide una corrección al solicitante.';
end;
$$;

-- 7. Seguridad por filas ---------------------------------------------------------------------------------

alter table public.applications enable row level security;
alter table public.application_files enable row level security;
alter table public.application_events enable row level security;

drop policy if exists "ver solicitudes" on public.applications;
create policy "ver solicitudes" on public.applications
  for select using (user_id = (select auth.uid()) or public.is_super_admin());
drop policy if exists "crear solicitud" on public.applications;
create policy "crear solicitud" on public.applications
  for insert with check (user_id = (select auth.uid()));
drop policy if exists "editar solicitud" on public.applications;
create policy "editar solicitud" on public.applications
  for update using (user_id = (select auth.uid()) or public.is_super_admin())
  with check (user_id = (select auth.uid()) or public.is_super_admin());
drop policy if exists "borrar solicitud" on public.applications;
create policy "borrar solicitud" on public.applications
  for delete using ((user_id = (select auth.uid()) and status = 'draft') or public.is_super_admin());

drop policy if exists "ver archivos de solicitud" on public.application_files;
create policy "ver archivos de solicitud" on public.application_files
  for select using (public.can_view_application(application_id));
drop policy if exists "agregar archivos de solicitud" on public.application_files;
create policy "agregar archivos de solicitud" on public.application_files
  for insert with check (public.can_edit_application(application_id) and path like application_id::text || '/%');
drop policy if exists "quitar archivos de solicitud" on public.application_files;
create policy "quitar archivos de solicitud" on public.application_files
  for delete using (public.can_edit_application(application_id));

drop policy if exists "ver historial de solicitud" on public.application_events;
create policy "ver historial de solicitud" on public.application_events
  for select using (public.can_view_application(application_id));

grant select, insert, update, delete on public.applications, public.application_files to authenticated;
revoke insert, update, delete on public.application_events from authenticated;
grant select on public.application_events to authenticated;
revoke execute on function public.submit_application(uuid), public.review_application(uuid, text, text),
  public.application_problems(uuid), public.slug_available(text, uuid) from public, anon;
grant execute on function public.submit_application(uuid), public.review_application(uuid, text, text),
  public.application_problems(uuid), public.slug_available(text, uuid), public.valid_id_format(text, text, text),
  public.normalize_id(text), public.is_free_email(text), public.valid_email(text),
  public.can_edit_application(uuid), public.can_view_application(uuid), public.application_owner(uuid)
  to authenticated;

-- 8. Documentos (bucket privado) ---------------------------------------------------------------------------
-- Ruta de cada archivo: <id de la solicitud>/<carpeta aleatoria>/<nombre>. Los documentos se limitan a 5 MB
-- en la pantalla; el límite del bucket es 50 MB por la lección de muestra en video.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('application-files', 'application-files', false, 52428800, array[
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/webm'
])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "subir documentos de solicitud" on storage.objects;
create policy "subir documentos de solicitud" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'application-files' and public.can_edit_application(public.try_uuid((storage.foldername(name))[1])));
drop policy if exists "leer documentos de solicitud" on storage.objects;
create policy "leer documentos de solicitud" on storage.objects
  for select to authenticated
  using (bucket_id = 'application-files' and public.can_view_application(public.try_uuid((storage.foldername(name))[1])));
drop policy if exists "borrar documentos de solicitud" on storage.objects;
create policy "borrar documentos de solicitud" on storage.objects
  for delete to authenticated
  using (bucket_id = 'application-files' and public.can_edit_application(public.try_uuid((storage.foldername(name))[1])));
