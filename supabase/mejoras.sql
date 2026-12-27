-- Mejoras de la auditoría: índices, reglas de seguridad más rápidas, permisos y totales calculados en la base.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de todos los demás (último: panel.sql). No cambia datos.
-- Se puede ejecutar más de una vez, y conviene volver a ejecutarlo después de cada SQL nuevo.

-- 1. Índices en las claves foráneas que se usan para buscar -------------------------------------------

create index if not exists lessons_course_idx on public.lessons (course_id);
create index if not exists progress_lesson_idx on public.progress (lesson_id);
create index if not exists certificates_user_idx on public.certificates (user_id);
create index if not exists certificates_course_idx on public.certificates (course_id);
create index if not exists exam_attempts_exam_idx on public.exam_attempts (exam_id);
create index if not exists lesson_questions_course_idx on public.lesson_questions (course_id);
create index if not exists lesson_questions_user_idx on public.lesson_questions (user_id);
create index if not exists lesson_answers_user_idx on public.lesson_answers (user_id);
create index if not exists group_members_user_idx on public.group_members (user_id);
create index if not exists group_courses_course_idx on public.group_courses (course_id);
create index if not exists invitations_group_idx on public.invitations (group_id);
create index if not exists tenant_domains_tenant_idx on public.tenant_domains (tenant_id);
create index if not exists assignment_submissions_user_idx on public.assignment_submissions (user_id);
create index if not exists assignment_submissions_graded_by_idx on public.assignment_submissions (graded_by);
create index if not exists app_errors_tenant_idx on public.app_errors (tenant_id);
create index if not exists app_errors_user_idx on public.app_errors (user_id);
create index if not exists page_views_user_idx on public.page_views (user_id);

-- 2. Reglas de seguridad: calcular el usuario una vez por consulta y no una vez por fila -----------------
-- Cambia auth.uid() por (select auth.uid()) en las políticas actuales de las tablas públicas, como recomienda
-- Supabase. Lee las políticas tal como están ahora, así que sirve también después de otros SQL.

do $$
declare
  r record;
  v_using text;
  v_check text;
  v_sql text;
begin
  for r in
    select tablename, policyname, qual, with_check from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') ~ '(?<!SELECT )auth\.uid\(\)' or coalesce(with_check, '') ~ '(?<!SELECT )auth\.uid\(\)')
  loop
    v_using := regexp_replace(r.qual, '(?<!SELECT )auth\.uid\(\)', '(select auth.uid())', 'g');
    v_check := regexp_replace(r.with_check, '(?<!SELECT )auth\.uid\(\)', '(select auth.uid())', 'g');
    v_sql := format('alter policy %I on public.%I', r.policyname, r.tablename);
    if v_using is not null then v_sql := v_sql || format(' using (%s)', v_using); end if;
    if v_check is not null then v_sql := v_sql || format(' with check (%s)', v_check); end if;
    begin
      execute v_sql;
    exception when others then
      raise notice 'No se pudo optimizar la política % de %: %', r.policyname, r.tablename, sqlerrm;
    end;
  end loop;
end;
$$;

-- 3. Permisos: esta función solo la usan otras funciones internas -------------------------------------

revoke execute on function public.profile_display_name(uuid) from public, anon, authenticated;

-- 4. Totales calculados en la base (las listas largas se cortaban a las 1000 filas) -------------------

-- Alumnos que completaron todas las lecciones de un curso de la empresa y todavía no tienen certificado.
create or replace function public.pending_certificates(p_tenant uuid)
returns table (user_id uuid, first_name text, last_name text, course_id uuid, course_title text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_tenant_admin(p_tenant) then raise exception 'Sin permiso'; end if;
  return query
  with totals as (
    select l.course_id, count(*) as n from public.lessons l
    join public.courses c on c.id = l.course_id
    where c.tenant_id = p_tenant group by l.course_id
  ), done as (
    select p.user_id, l.course_id, count(*) as n from public.progress p
    join public.lessons l on l.id = p.lesson_id
    join totals t on t.course_id = l.course_id
    group by p.user_id, l.course_id
  )
  select d.user_id, coalesce(pr.first_name, ''), coalesce(pr.last_name, ''), d.course_id, c.title
  from done d
  join totals t on t.course_id = d.course_id and d.n >= t.n
  join public.courses c on c.id = d.course_id
  left join public.profiles pr on pr.id = d.user_id
  where not exists (
    select 1 from public.certificates ce
    where ce.user_id = d.user_id and ce.course_id = d.course_id
  )
  order by c.title, pr.last_name, pr.first_name
  limit 500;
end;
$$;

-- Cupos usados por una empresa en cada curso (inscripciones de sus alumnos).
create or replace function public.license_usage(p_tenant uuid)
returns table (course_id uuid, used int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin() and not public.is_tenant_admin(p_tenant) then raise exception 'Sin permiso'; end if;
  return query
  select e.course_id, count(*)::int from public.enrollments e where e.tenant_id = p_tenant group by e.course_id;
end;
$$;

revoke execute on function public.pending_certificates(uuid), public.license_usage(uuid) from public, anon;
grant execute on function public.pending_certificates(uuid), public.license_usage(uuid) to authenticated;

