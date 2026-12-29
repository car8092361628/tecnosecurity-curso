-- Cursos en varios idiomas: textos y exámenes traducidos (el curso sigue siendo uno solo).
-- Ejecutar DESPUÉS de 03_invitaciones_y_permisos.sql. Se puede ejecutar más de una vez.
--
-- Cómo funciona:
-- * course_translations: un idioma de un curso y si ya está publicado.
-- * course_translation_items: cada texto traducido (ficha, sección, título de lección, contenido, examen, pregunta).
--   `source` guarda el original que se tradujo: si el original cambia después, la traducción queda desactualizada.
-- * El alumno solo recibe textos revisados de un idioma publicado, y con los mismos permisos que el original.
-- * Las preguntas del examen salen por una función, solo durante un intento abierto y solo si el original no cambió
--   (así el orden de las opciones siempre coincide con la respuesta correcta).

create table if not exists public.course_translations (
  course_id uuid not null references public.courses(id) on delete cascade,
  lang text not null check (lang ~ '^[a-z]{2}$'),
  published boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (course_id, lang)
);

create table if not exists public.course_translation_items (
  course_id uuid not null,
  lang text not null,
  kind text not null check (kind in ('course', 'section', 'lesson', 'content', 'exam', 'question')),
  item_id uuid not null,
  source jsonb not null check (jsonb_typeof(source) = 'object' and length(source::text) <= 200000),
  data jsonb not null check (jsonb_typeof(data) = 'object' and length(data::text) <= 200000),
  reviewed boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (course_id, lang, kind, item_id),
  foreign key (course_id, lang) references public.course_translations(course_id, lang) on delete cascade,
  constraint question_options_array check (kind <> 'question' or coalesce(jsonb_typeof(data->'options'), '') = 'array')
);

-- Cada texto debe ser de su curso; la fecha la pone la base.
create or replace function public.check_translation_item()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not (case new.kind
    when 'course' then new.item_id = new.course_id
    when 'section' then exists (select 1 from public.sections where id = new.item_id and course_id = new.course_id)
    when 'lesson' then exists (select 1 from public.lessons where id = new.item_id and course_id = new.course_id)
    when 'content' then exists (select 1 from public.lessons where id = new.item_id and course_id = new.course_id)
    when 'exam' then exists (select 1 from public.exams where id = new.item_id and course_id = new.course_id)
    when 'question' then exists (
      select 1 from public.exam_questions q join public.exams e on e.id = q.exam_id
      where q.id = new.item_id and e.course_id = new.course_id)
    else false end) then
    raise exception 'El texto no pertenece a este curso';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists check_translation_item on public.course_translation_items;
create trigger check_translation_item before insert or update on public.course_translation_items
  for each row execute function public.check_translation_item();
revoke execute on function public.check_translation_item() from public, anon, authenticated;

-- Seguridad por filas ------------------------------------------------------------------------------

-- Los "exists" sobre courses, lessons y exams aplican también los permisos del visitante en esas tablas:
-- una traducción se ve solo si se puede ver el original, aunque esas reglas cambien en otro SQL.
alter table public.course_translations enable row level security;
alter table public.course_translation_items enable row level security;

drop policy if exists "ver idiomas publicados" on public.course_translations;
create policy "ver idiomas publicados" on public.course_translations
  for select using (
    (published and exists (select 1 from public.courses c where c.id = course_translations.course_id and c.published))
    or public.can_edit_course(course_id)
  );
drop policy if exists "editar idiomas" on public.course_translations;
create policy "editar idiomas" on public.course_translations
  for all to authenticated using (public.can_edit_course(course_id)) with check (public.can_edit_course(course_id));

drop policy if exists "ver textos traducidos" on public.course_translation_items;
create policy "ver textos traducidos" on public.course_translation_items
  for select using (
    reviewed
    and kind <> 'question'
    and exists (
      select 1 from public.course_translations t
      where t.course_id = course_translation_items.course_id and t.lang = course_translation_items.lang and t.published
    )
    and (
      (kind in ('course', 'section', 'lesson')
        and exists (select 1 from public.courses c where c.id = course_translation_items.course_id and c.published))
      or (kind = 'content' and exists (select 1 from public.lessons l where l.id = item_id))
      or (kind = 'exam' and exists (select 1 from public.exams e where e.id = item_id))
    )
  );
drop policy if exists "editar textos traducidos" on public.course_translation_items;
create policy "editar textos traducidos" on public.course_translation_items
  for all to authenticated using (public.can_edit_course(course_id)) with check (public.can_edit_course(course_id));

revoke all on public.course_translations, public.course_translation_items from anon, authenticated;
grant select on public.course_translations, public.course_translation_items to anon;
grant select, insert, update, delete on public.course_translations, public.course_translation_items to authenticated;

-- Preguntas traducidas de un intento abierto, SIN la respuesta correcta --------------------------------

create or replace function public.exam_attempt_translations(p_attempt uuid, p_lang text)
returns table (id uuid, prompt text, options jsonb)
language sql stable security definer set search_path = public as $$
  select q.id, i.data->>'prompt', i.data->'options'
  from public.exam_attempts a
  join public.exams e on e.id = a.exam_id
  join public.exam_questions q on q.exam_id = a.exam_id
  join public.course_translations t on t.course_id = e.course_id and t.lang = p_lang and t.published
  join public.course_translation_items i
    on i.course_id = e.course_id and i.lang = p_lang and i.kind = 'question' and i.item_id = q.id and i.reviewed
  where a.id = p_attempt and a.user_id = auth.uid() and a.submitted_at is null
    and e.published and public.is_enrolled(e.course_id)
    and (a.question_ids is null or q.id = any(a.question_ids))
    and i.source->>'prompt' = q.prompt and i.source->'options' = q.options
    and case when jsonb_typeof(i.data->'options') = 'array'
             then jsonb_array_length(i.data->'options') = jsonb_array_length(q.options) else false end;
$$;
revoke execute on function public.exam_attempt_translations(uuid, text) from public, anon;
grant execute on function public.exam_attempt_translations(uuid, text) to authenticated;

-- Límite diario de traducción con IA por persona (cada texto traducido cuesta dinero) --------------------

create table if not exists public.ai_translation_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id uuid references public.courses(id) on delete set null,
  lang text not null,
  chars int not null check (chars > 0),
  created_at timestamptz not null default now()
);
create index if not exists ai_translation_usage_user_idx on public.ai_translation_usage (user_id, created_at);
alter table public.ai_translation_usage enable row level security;
drop policy if exists "ver uso de traduccion" on public.ai_translation_usage;
create policy "ver uso de traduccion" on public.ai_translation_usage
  for select to authenticated using (user_id = (select auth.uid()) or public.is_super_admin());
revoke all on public.ai_translation_usage from anon, authenticated;
grant select on public.ai_translation_usage to authenticated;

-- Reserva letras del límite (300.000 en 24 horas; el superadministrador no tiene límite). Falso si no alcanza.
create or replace function public.reserve_ai_translation(p_course uuid, p_lang text, p_chars int)
returns boolean language plpgsql volatile security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_used bigint;
begin
  if v_user is null or p_chars is null or p_chars <= 0 or not public.can_edit_course(p_course) then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_translation:' || v_user::text, 0));
  select coalesce(sum(chars), 0) into v_used from public.ai_translation_usage
  where user_id = v_user and created_at > now() - interval '24 hours';
  if not public.is_super_admin() and v_used + p_chars > 300000 then return false; end if;
  insert into public.ai_translation_usage (user_id, course_id, lang, chars) values (v_user, p_course, left(p_lang, 2), p_chars);
  return true;
end;
$$;
revoke execute on function public.reserve_ai_translation(uuid, text, int) from public, anon;
grant execute on function public.reserve_ai_translation(uuid, text, int) to authenticated;
