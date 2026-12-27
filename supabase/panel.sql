-- Panel de administración general: registro de visitas, registro de errores y resúmenes para el superadministrador.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de empresas.sql. Se puede ejecutar más de una vez.

-- 1. Visitas -------------------------------------------------------------------------------------------

create table if not exists public.page_views (
  id bigint generated always as identity primary key,
  tenant_id uuid references public.tenants(id) on delete cascade,
  path text not null,
  referrer text,
  device text not null default 'escritorio',
  visitor text,
  user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists page_views_created_idx on public.page_views (created_at desc);
create index if not exists page_views_tenant_idx on public.page_views (tenant_id, created_at desc);

-- La llama el navegador en cada página. Solo guarda la ruta (sin parámetros), el sitio de origen, el tipo de
-- dispositivo y un identificador anónimo del navegador; nunca correos ni datos personales.
create or replace function public.track_view(p_tenant uuid, p_path text, p_referrer text, p_device text, p_visitor text)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if p_path is null or p_path !~ '^/' then return; end if;
  insert into public.page_views (tenant_id, path, referrer, device, visitor, user_id)
  values (
    (select id from public.tenants where id = p_tenant),
    left(split_part(split_part(p_path, '?', 1), '#', 1), 300),
    nullif(left(p_referrer, 200), ''),
    case when p_device in ('movil', 'tableta') then p_device else 'escritorio' end,
    nullif(left(p_visitor, 40), ''),
    auth.uid()
  );
end;
$$;

-- 2. Errores -------------------------------------------------------------------------------------------

create table if not exists public.app_errors (
  id bigint generated always as identity primary key,
  tenant_id uuid references public.tenants(id) on delete cascade,
  source text not null check (source in ('navegador', 'servidor')),
  message text not null,
  digest text,
  path text,
  stack text,
  user_agent text,
  user_id uuid references auth.users(id) on delete set null,
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists app_errors_created_idx on public.app_errors (created_at desc);

-- La llaman la página de error del sitio y el servidor. Limita el tamaño y la cantidad para que nadie llene la tabla.
create or replace function public.log_error(p_tenant uuid, p_source text, p_message text, p_digest text, p_path text, p_stack text, p_user_agent text)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if p_message is null or length(trim(p_message)) = 0 then return; end if;
  -- Como máximo 300 errores por minuto en toda la plataforma.
  if (select count(*) from public.app_errors where created_at > now() - interval '1 minute') >= 300 then return; end if;
  insert into public.app_errors (tenant_id, source, message, digest, path, stack, user_agent, user_id)
  values (
    (select id from public.tenants where id = p_tenant),
    case when p_source = 'servidor' then 'servidor' else 'navegador' end,
    left(p_message, 1000), left(p_digest, 100), left(split_part(p_path, '?', 1), 300), left(p_stack, 4000), left(p_user_agent, 300),
    auth.uid()
  );
end;
$$;

-- 3. Resúmenes para el superadministrador ----------------------------------------------------------------

create or replace function public.admin_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
begin
  if not public.is_super_admin() then raise exception 'Sin permiso'; end if;
  select jsonb_build_object(
    'users', (select count(*) from auth.users),
    'users_7d', (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'users_30d', (select count(*) from auth.users where created_at > now() - interval '30 days'),
    'active_7d', (select count(distinct user_id) from public.progress where completed_at > now() - interval '7 days'),
    'tenants', (select count(*) from public.tenants),
    'tenants_active', (select count(*) from public.tenants where active),
    'courses_published', (select count(*) from public.courses where published),
    'courses_draft', (select count(*) from public.courses where not published and review_status <> 'review'),
    'courses_review', (select count(*) from public.courses where review_status = 'review'),
    'instructors_approved', (select count(*) from public.instructors where status = 'approved'),
    'instructors_pending', (select count(*) from public.instructors where status = 'pending'),
    'enrollments', (select count(*) from public.enrollments),
    'enrollments_30d', (select count(*) from public.enrollments where created_at > now() - interval '30 days'),
    'lessons_done_7d', (select count(*) from public.progress where completed_at > now() - interval '7 days'),
    'certificates', (select count(*) from public.certificates where not revoked),
    'certificates_30d', (select count(*) from public.certificates where not revoked and created_at > now() - interval '30 days'),
    'exam_attempts_30d', (select count(*) from public.exam_attempts where submitted_at > now() - interval '30 days'),
    'exam_passed_30d', (select count(*) from public.exam_attempts where submitted_at > now() - interval '30 days' and passed),
    'views_today', (select count(*) from public.page_views where created_at > date_trunc('day', now())),
    'views_7d', (select count(*) from public.page_views where created_at > now() - interval '7 days'),
    'visitors_7d', (select count(distinct visitor) from public.page_views where created_at > now() - interval '7 days'),
    'errors_24h', (select count(*) from public.app_errors where created_at > now() - interval '24 hours'),
    'errors_open', (select count(*) from public.app_errors where not resolved)
  ) into v;
  return v;
end;
$$;

-- Serie diaria de los últimos N días: visitas, visitantes, registros, inscripciones, lecciones completadas y errores.
create or replace function public.admin_daily(p_days int default 30)
returns table (day date, views int, visitors int, signups int, enrollments int, lessons_done int, errors int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin() then raise exception 'Sin permiso'; end if;
  return query
  with d as (select generate_series(current_date - (least(greatest(p_days, 1), 365) - 1), current_date, interval '1 day')::date as day)
  select d.day,
    (select count(*)::int from public.page_views v where v.created_at >= d.day and v.created_at < d.day + 1),
    (select count(distinct v.visitor)::int from public.page_views v where v.created_at >= d.day and v.created_at < d.day + 1),
    (select count(*)::int from auth.users u where u.created_at >= d.day and u.created_at < d.day + 1),
    (select count(*)::int from public.enrollments e where e.created_at >= d.day and e.created_at < d.day + 1),
    (select count(*)::int from public.progress p where p.completed_at >= d.day and p.completed_at < d.day + 1),
    (select count(*)::int from public.app_errors x where x.created_at >= d.day and x.created_at < d.day + 1)
  from d order by d.day;
end;
$$;

-- Lo más visto, de dónde llegan y con qué dispositivo, en los últimos N días (opcionalmente de una empresa).
create or replace function public.admin_traffic(p_days int default 7, p_tenant uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_since timestamptz := now() - make_interval(days => least(greatest(p_days, 1), 365));
begin
  if not public.is_super_admin() then raise exception 'Sin permiso'; end if;
  return jsonb_build_object(
    'pages', coalesce((select jsonb_agg(x) from (
      select path, count(*) as views, count(distinct visitor) as visitors from public.page_views
      where created_at > v_since and (p_tenant is null or tenant_id = p_tenant)
      group by path order by 2 desc limit 25) x), '[]'::jsonb),
    'referrers', coalesce((select jsonb_agg(x) from (
      select coalesce(referrer, 'Directo') as referrer, count(*) as views from public.page_views
      where created_at > v_since and (p_tenant is null or tenant_id = p_tenant)
      group by 1 order by 2 desc limit 15) x), '[]'::jsonb),
    'devices', coalesce((select jsonb_agg(x) from (
      select device, count(*) as views from public.page_views
      where created_at > v_since and (p_tenant is null or tenant_id = p_tenant)
      group by 1 order by 2 desc) x), '[]'::jsonb),
    'tenants', coalesce((select jsonb_agg(x) from (
      select coalesce(t.name, 'Sin empresa') as name, count(*) as views, count(distinct v.visitor) as visitors
      from public.page_views v left join public.tenants t on t.id = v.tenant_id
      where v.created_at > v_since group by 1 order by 2 desc) x), '[]'::jsonb),
    'courses', coalesce((select jsonb_agg(x) from (
      select c.title, t.name as tenant, count(e.*) as enrollments,
             count(e.*) filter (where e.created_at > v_since) as recent
      from public.courses c join public.tenants t on t.id = c.tenant_id
      left join public.enrollments e on e.course_id = c.id
      where c.published group by c.id, c.title, t.name order by 3 desc limit 10) x), '[]'::jsonb)
  );
end;
$$;

-- Todos los usuarios de la plataforma, con sus empresas y rol (búsqueda por correo o nombre).
create or replace function public.admin_users(p_search text default '', p_limit int default 200)
returns table (user_id uuid, email text, first_name text, last_name text, created_at timestamptz, last_sign_in_at timestamptz,
               is_super_admin boolean, tenants text, enrollments int, certificates int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin() then raise exception 'Sin permiso'; end if;
  return query
  select u.id, u.email::text, p.first_name, p.last_name, u.created_at, u.last_sign_in_at, coalesce(p.is_super_admin, false),
    (select string_agg(t.name || case when m.role = 'admin' then ' (admin)' else '' end, ', ' order by t.name)
       from public.memberships m join public.tenants t on t.id = m.tenant_id where m.user_id = u.id),
    (select count(*)::int from public.enrollments e where e.user_id = u.id),
    (select count(*)::int from public.certificates c where c.user_id = u.id and not c.revoked)
  from auth.users u left join public.profiles p on p.id = u.id
  where coalesce(p_search, '') = ''
     or u.email ilike '%' || p_search || '%'
     or (coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')) ilike '%' || p_search || '%'
  order by u.created_at desc
  limit least(greatest(p_limit, 1), 1000);
end;
$$;

-- Limpieza: quita visitas de más de 180 días y errores resueltos de más de 30 días.
create or replace function public.admin_purge_old()
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_views int;
  v_errors int;
begin
  if not public.is_super_admin() then raise exception 'Sin permiso'; end if;
  delete from public.page_views where created_at < now() - interval '180 days';
  get diagnostics v_views = row_count;
  delete from public.app_errors where resolved and created_at < now() - interval '30 days';
  get diagnostics v_errors = row_count;
  return jsonb_build_object('views', v_views, 'errors', v_errors);
end;
$$;

-- 4. Seguridad ------------------------------------------------------------------------------------------

alter table public.page_views enable row level security;
alter table public.app_errors enable row level security;
drop policy if exists "superadmin visitas" on public.page_views;
create policy "superadmin visitas" on public.page_views for select using (public.is_super_admin());
drop policy if exists "superadmin errores" on public.app_errors;
create policy "superadmin errores" on public.app_errors for select using (public.is_super_admin());
drop policy if exists "superadmin resuelve errores" on public.app_errors;
create policy "superadmin resuelve errores" on public.app_errors for update using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "superadmin borra errores" on public.app_errors;
create policy "superadmin borra errores" on public.app_errors for delete using (public.is_super_admin());

revoke all on public.page_views, public.app_errors from anon, authenticated;
grant select on public.page_views to authenticated;
grant select, update, delete on public.app_errors to authenticated;
grant execute on function public.track_view(uuid, text, text, text, text), public.log_error(uuid, text, text, text, text, text, text) to anon, authenticated;
revoke execute on function public.admin_overview(), public.admin_daily(int), public.admin_traffic(int, uuid), public.admin_users(text, int), public.admin_purge_old() from public, anon;
grant execute on function public.admin_overview(), public.admin_daily(int), public.admin_traffic(int, uuid), public.admin_users(text, int), public.admin_purge_old() to authenticated;
