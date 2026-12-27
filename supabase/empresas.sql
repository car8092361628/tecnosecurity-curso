-- Empresas: cursos del catálogo para empresas, grupos, importación de alumnos por CSV e informe de avance.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de creador.sql. Se puede ejecutar más de una vez.

-- 1. Licencias: el superadministrador habilita cursos del catálogo en otras empresas ------------------

create table if not exists public.course_licenses (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  seats int check (seats is null or seats > 0),
  created_at timestamptz not null default now(),
  primary key (tenant_id, course_id)
);
create index if not exists course_licenses_course_idx on public.course_licenses (course_id);

create or replace function public.check_license()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.course_tenant(new.course_id) = new.tenant_id then
    raise exception 'El curso ya es de esta empresa';
  end if;
  return new;
end;
$$;
drop trigger if exists check_license on public.course_licenses;
create trigger check_license before insert or update on public.course_licenses
  for each row execute function public.check_license();

-- ¿El curso se puede usar en esta empresa? (propio o con licencia)
create or replace function public.course_in_tenant(p_course uuid, p_tenant uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.courses where id = p_course and tenant_id = p_tenant)
      or exists (select 1 from public.course_licenses where course_id = p_course and tenant_id = p_tenant);
$$;

-- Cursos que ofrece una empresa: los suyos y los del catálogo que tiene habilitados.
drop function if exists public.tenant_course_ids(uuid);
create function public.tenant_course_ids(p_tenant uuid)
returns table (course_id uuid, licensed boolean) language sql stable security definer set search_path = public as $$
  select id, false from public.courses where tenant_id = p_tenant
  union all
  select l.course_id, true from public.course_licenses l where l.tenant_id = p_tenant;
$$;

-- ¿El usuario actual es miembro de una empresa donde se ofrece el curso?
create or replace function public.can_access_course(p_course uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m
    where m.user_id = auth.uid() and public.course_in_tenant(p_course, m.tenant_id)
  );
$$;

alter table public.course_licenses enable row level security;
drop policy if exists "ver licencias" on public.course_licenses;
create policy "ver licencias" on public.course_licenses
  for select using (public.is_super_admin() or public.is_tenant_admin(tenant_id));
drop policy if exists "superadmin licencias" on public.course_licenses;
create policy "superadmin licencias" on public.course_licenses
  for all using (public.is_super_admin()) with check (public.is_super_admin());

-- 2. Inscripciones con empresa (para cupos e informes) ------------------------------------------------

alter table public.enrollments add column if not exists tenant_id uuid references public.tenants(id) on delete cascade;
update public.enrollments e set tenant_id = c.tenant_id from public.courses c where c.id = e.course_id and e.tenant_id is null;
create index if not exists enrollments_tenant_idx on public.enrollments (tenant_id, course_id);

-- Completa la empresa, valida que ofrezca el curso y respeta los cupos de la licencia.
create or replace function public.check_enrollment()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_seats int;
  v_used int;
begin
  -- Si ya está inscrito, se deja que la restricción única decida (así "on conflict do nothing" no choca con los cupos).
  if exists (select 1 from public.enrollments where user_id = new.user_id and course_id = new.course_id) then
    return new;
  end if;
  if new.tenant_id is null then
    -- Por defecto, la empresa del curso; si el alumno no es miembro de ella, la primera empresa suya que lo ofrece.
    select coalesce(
      (select c.tenant_id from public.courses c join public.memberships m on m.tenant_id = c.tenant_id and m.user_id = new.user_id where c.id = new.course_id),
      (select l.tenant_id from public.course_licenses l join public.memberships m on m.tenant_id = l.tenant_id and m.user_id = new.user_id where l.course_id = new.course_id order by l.created_at limit 1),
      public.course_tenant(new.course_id)
    ) into new.tenant_id;
  end if;
  if not public.course_in_tenant(new.course_id, new.tenant_id) then
    raise exception 'Este curso no está disponible en esta empresa';
  end if;
  select seats into v_seats from public.course_licenses where tenant_id = new.tenant_id and course_id = new.course_id;
  if v_seats is not null then
    select count(*) into v_used from public.enrollments where tenant_id = new.tenant_id and course_id = new.course_id;
    if v_used >= v_seats then raise exception 'No quedan cupos para este curso en la empresa'; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists check_enrollment on public.enrollments;
create trigger check_enrollment before insert on public.enrollments
  for each row execute function public.check_enrollment();

drop policy if exists "inscripciones propias" on public.enrollments;
create policy "inscripciones propias" on public.enrollments
  for select using (
    user_id = auth.uid()
    or public.is_tenant_admin(public.course_tenant(course_id))
    or public.is_tenant_admin(tenant_id)
    or public.owns_course(course_id)
  );
drop policy if exists "inscribirse" on public.enrollments;
create policy "inscribirse" on public.enrollments
  for insert with check (
    user_id = auth.uid()
    and public.course_published(course_id)
    and exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = enrollments.tenant_id)
  );
-- El administrador de la empresa inscribe a sus miembros.
drop policy if exists "admin inscribe" on public.enrollments;
create policy "admin inscribe" on public.enrollments
  for insert with check (
    tenant_id is not null
    and public.is_tenant_admin(tenant_id)
    and public.course_published(course_id)
    and exists (select 1 from public.memberships m where m.user_id = enrollments.user_id and m.tenant_id = enrollments.tenant_id)
  );
drop policy if exists "admin borra inscripciones" on public.enrollments;
create policy "admin borra inscripciones" on public.enrollments
  for delete using (public.is_tenant_admin(public.course_tenant(course_id)) or public.is_tenant_admin(tenant_id));

-- El examen también lo pueden rendir alumnos de empresas con licencia.
create or replace function public.start_exam_attempt(p_exam uuid)
returns uuid language plpgsql volatile security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_exam public.exams;
  v_course public.courses;
  v_attempt uuid;
  v_used int;
  v_total int;
  v_done int;
begin
  if v_user is null then raise exception 'Debes iniciar sesión'; end if;
  select * into v_exam from public.exams where id = p_exam;
  if v_exam.id is null then raise exception 'Examen no encontrado'; end if;
  select * into v_course from public.courses where id = v_exam.course_id;
  if not (v_exam.published and v_course.published) then raise exception 'Este examen no está disponible'; end if;
  if not public.can_access_course(v_course.id) then
    raise exception 'No estás inscrito en esta empresa';
  end if;
  if not exists (select 1 from public.exam_questions where exam_id = p_exam) then
    raise exception 'El examen todavía no tiene preguntas';
  end if;
  if exists (select 1 from public.exam_attempts where exam_id = p_exam and user_id = v_user and passed) then
    raise exception 'Ya aprobaste este examen';
  end if;

  -- Si hay un intento abierto y con tiempo, se continúa ese
  select id into v_attempt from public.exam_attempts
  where exam_id = p_exam and user_id = v_user and submitted_at is null and deadline > now()
  order by started_at desc limit 1;
  if v_attempt is not null then return v_attempt; end if;

  if v_exam.requires_lessons then
    select count(*) into v_total from public.lessons where course_id = v_course.id;
    select count(*) into v_done from public.progress p join public.lessons l on l.id = p.lesson_id
      where p.user_id = v_user and l.course_id = v_course.id;
    if v_done < v_total then raise exception 'Primero completa todas las lecciones del curso'; end if;
  end if;

  select count(*) into v_used from public.exam_attempts where exam_id = p_exam and user_id = v_user;
  if v_used >= v_exam.max_attempts then raise exception 'Ya usaste todos tus intentos'; end if;

  insert into public.exam_attempts (exam_id, user_id, deadline)
  values (p_exam, v_user, now() + make_interval(mins => v_exam.time_limit_minutes))
  returning id into v_attempt;
  return v_attempt;
end;
$$;

-- Estadísticas del catálogo de una empresa, incluidos los cursos con licencia.
create or replace function public.course_stats(p_tenant uuid)
returns table (course_id uuid, rating_avg numeric, rating_count int, students int)
language sql stable security definer set search_path = public as $$
  select c.id,
         (select round(avg(r.rating)::numeric, 1) from public.reviews r where r.course_id = c.id),
         (select count(*)::int from public.reviews r where r.course_id = c.id),
         (select count(*)::int from public.enrollments e where e.course_id = c.id)
  from public.courses c
  where c.published and c.id in (select t.course_id from public.tenant_course_ids(p_tenant) t);
$$;

-- 3. Grupos ----------------------------------------------------------------------------------------

create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (tenant_id, name)
);
create table if not exists public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create table if not exists public.group_courses (
  group_id uuid not null references public.groups(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (group_id, course_id)
);

create or replace function public.group_tenant(p_group uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select tenant_id from public.groups where id = p_group;
$$;

-- Inscribe a un usuario en un curso para una empresa; si no hay cupo o no aplica, lo salta sin fallar.
create or replace function public.try_enroll(p_user uuid, p_course uuid, p_tenant uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not public.course_published(p_course) then return false; end if;
  insert into public.enrollments (user_id, course_id, tenant_id) values (p_user, p_course, p_tenant) on conflict do nothing;
  return found;
exception when others then
  return false;
end;
$$;

-- Al entrar alguien a un grupo, queda inscrito en los cursos del grupo; al agregar un curso, se inscribe a todo el grupo.
create or replace function public.group_member_added()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := public.group_tenant(new.group_id);
  r record;
begin
  if not exists (select 1 from public.memberships where user_id = new.user_id and tenant_id = v_tenant) then
    raise exception 'Esa persona no es miembro de la empresa';
  end if;
  for r in select course_id from public.group_courses where group_id = new.group_id loop
    perform public.try_enroll(new.user_id, r.course_id, v_tenant);
  end loop;
  return new;
end;
$$;
drop trigger if exists group_member_added on public.group_members;
create trigger group_member_added after insert on public.group_members
  for each row execute function public.group_member_added();

create or replace function public.group_course_added()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := public.group_tenant(new.group_id);
  r record;
begin
  if not public.course_in_tenant(new.course_id, v_tenant) then
    raise exception 'Este curso no está disponible en esta empresa';
  end if;
  for r in select user_id from public.group_members where group_id = new.group_id loop
    perform public.try_enroll(r.user_id, new.course_id, v_tenant);
  end loop;
  return new;
end;
$$;
drop trigger if exists group_course_added on public.group_courses;
create trigger group_course_added after insert on public.group_courses
  for each row execute function public.group_course_added();

alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.group_courses enable row level security;
drop policy if exists "admin grupos" on public.groups;
create policy "admin grupos" on public.groups
  for all using (public.is_tenant_admin(tenant_id)) with check (public.is_tenant_admin(tenant_id));
drop policy if exists "admin miembros de grupo" on public.group_members;
create policy "admin miembros de grupo" on public.group_members
  for all using (public.is_tenant_admin(public.group_tenant(group_id))) with check (public.is_tenant_admin(public.group_tenant(group_id)));
drop policy if exists "admin cursos de grupo" on public.group_courses;
create policy "admin cursos de grupo" on public.group_courses
  for all using (public.is_tenant_admin(public.group_tenant(group_id))) with check (public.is_tenant_admin(public.group_tenant(group_id)));

-- 4. Importar alumnos por CSV e invitaciones ------------------------------------------------------------

create table if not exists public.invitations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  first_name text not null default '',
  last_name text not null default '',
  group_id uuid references public.groups(id) on delete set null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  unique (tenant_id, email)
);
alter table public.invitations enable row level security;
drop policy if exists "admin invitaciones" on public.invitations;
create policy "admin invitaciones" on public.invitations
  for all using (public.is_tenant_admin(tenant_id)) with check (public.is_tenant_admin(tenant_id));

-- Hace miembro a un usuario existente, completa su nombre si está vacío y lo agrega al grupo.
create or replace function public.add_member(p_user uuid, p_tenant uuid, p_first text, p_last text, p_group uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.memberships (user_id, tenant_id) values (p_user, p_tenant) on conflict do nothing;
  update public.profiles set
    first_name = case when coalesce(first_name, '') = '' then coalesce(p_first, '') else first_name end,
    last_name = case when coalesce(last_name, '') = '' then coalesce(p_last, '') else last_name end
  where id = p_user;
  if p_group is not null then
    insert into public.group_members (group_id, user_id) values (p_group, p_user) on conflict do nothing;
  end if;
end;
$$;

-- Aplica las invitaciones pendientes de un correo (al registrarse esa persona).
create or replace function public.apply_invitations(p_user uuid, p_email text)
returns void language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  for r in select * from public.invitations where email = lower(p_email) and claimed_at is null loop
    perform public.add_member(p_user, r.tenant_id, r.first_name, r.last_name, r.group_id);
    update public.invitations set claimed_at = now() where id = r.id;
  end loop;
end;
$$;

-- Importa filas {email, first_name, last_name, group}: si la persona ya tiene cuenta, entra de inmediato;
-- si no, queda invitada y entra sola al registrarse con ese correo.
create or replace function public.import_members(p_tenant uuid, p_rows jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  r jsonb;
  v_email text;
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
    v_group := null;
    v_group_name := left(trim(coalesce(r->>'group', '')), 80);
    if v_group_name <> '' then
      insert into public.groups (tenant_id, name) values (p_tenant, v_group_name) on conflict (tenant_id, name) do nothing;
      select id into v_group from public.groups where tenant_id = p_tenant and name = v_group_name;
    end if;
    select id into v_user from auth.users where lower(email) = v_email;
    if v_user is not null then
      perform public.add_member(v_user, p_tenant, left(trim(coalesce(r->>'first_name', '')), 80), left(trim(coalesce(r->>'last_name', '')), 80), v_group);
      v_added := v_added + 1;
    else
      insert into public.invitations (tenant_id, email, first_name, last_name, group_id)
      values (p_tenant, v_email, left(trim(coalesce(r->>'first_name', '')), 80), left(trim(coalesce(r->>'last_name', '')), 80), v_group)
      on conflict (tenant_id, email) do update set first_name = excluded.first_name, last_name = excluded.last_name,
        group_id = coalesce(excluded.group_id, invitations.group_id), claimed_at = null;
      v_invited := v_invited + 1;
    end if;
  end loop;
  return jsonb_build_object('added', v_added, 'invited', v_invited, 'errors', v_errors);
end;
$$;

-- Al registrarse alguien: perfil, empresa del sitio donde se registró e invitaciones pendientes.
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
  -- Invitaciones de empresas (importadas por CSV) para este correo.
  perform public.apply_invitations(new.id, new.email);
  return new;
end;
$$;

-- 5. Informe de avance de una empresa ------------------------------------------------------------------

create or replace function public.tenant_report(p_tenant uuid)
returns table (
  user_id uuid, email text, first_name text, last_name text, groups text,
  course_id uuid, course_title text, enrolled_at timestamptz,
  lessons_done int, lessons_total int, exam_passed boolean, best_score int, certificate_code text, last_activity timestamptz
)
language sql stable security definer set search_path = public as $$
  select e.user_id, u.email::text, p.first_name, p.last_name,
         (select string_agg(g.name, ', ' order by g.name) from public.group_members gm join public.groups g on g.id = gm.group_id
            where gm.user_id = e.user_id and g.tenant_id = p_tenant),
         c.id, c.title, e.created_at,
         (select count(*)::int from public.progress pr join public.lessons l on l.id = pr.lesson_id where pr.user_id = e.user_id and l.course_id = c.id),
         (select count(*)::int from public.lessons l where l.course_id = c.id),
         coalesce((select bool_or(a.passed) from public.exam_attempts a join public.exams x on x.id = a.exam_id where x.course_id = c.id and a.user_id = e.user_id), false),
         (select max(a.score) from public.exam_attempts a join public.exams x on x.id = a.exam_id where x.course_id = c.id and a.user_id = e.user_id),
         (select ce.code from public.certificates ce where ce.course_id = c.id and ce.user_id = e.user_id and not coalesce(ce.revoked, false) order by ce.issued_at desc limit 1),
         greatest(e.created_at, (select max(pr.completed_at) from public.progress pr join public.lessons l on l.id = pr.lesson_id where pr.user_id = e.user_id and l.course_id = c.id))
  from public.enrollments e
  join public.courses c on c.id = e.course_id
  join auth.users u on u.id = e.user_id
  left join public.profiles p on p.id = e.user_id
  where public.is_tenant_admin(p_tenant)
    and (e.tenant_id = p_tenant or (e.tenant_id is null and c.tenant_id = p_tenant))
  order by p.last_name nulls last, p.first_name, c.title;
$$;

-- 6. Permisos para la API de Supabase ----------------------------------------------------------------

grant select, insert, update, delete on public.course_licenses, public.groups, public.group_members, public.group_courses, public.invitations to authenticated;
grant execute on function public.course_in_tenant(uuid, uuid), public.tenant_course_ids(uuid), public.course_stats(uuid) to anon, authenticated;
grant execute on function public.can_access_course(uuid), public.group_tenant(uuid), public.import_members(uuid, jsonb), public.tenant_report(uuid) to authenticated;
revoke execute on function public.try_enroll(uuid, uuid, uuid), public.add_member(uuid, uuid, text, text, uuid), public.apply_invitations(uuid, text) from public, anon, authenticated;
