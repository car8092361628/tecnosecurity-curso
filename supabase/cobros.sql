-- Cobros: precio de los cursos, pagos con PayPal (o tarjeta vía PayPal), comisión del instructor y liquidaciones.
-- Ejecútalo en el editor SQL de Supabase DESPUÉS de creador.sql. Se puede ejecutar más de una vez.
-- Los pagos los registra solo el servidor (con la clave service_role); ningún alumno puede escribirlos.

-- 1. Precio del curso y porcentaje del instructor -----------------------------------------------------

alter table public.courses add column if not exists price_cents int not null default 0;
alter table public.courses add column if not exists currency text not null default 'USD';
alter table public.tenants add column if not exists instructor_share int not null default 70;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'courses_price_check') then
    alter table public.courses add constraint courses_price_check check (price_cents = 0 or price_cents between 100 and 1000000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'courses_currency_check') then
    alter table public.courses add constraint courses_currency_check check (currency = 'USD');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'tenants_instructor_share_check') then
    alter table public.tenants add constraint tenants_instructor_share_check check (instructor_share between 0 and 100);
  end if;
end $$;

create or replace function public.course_price(p_course uuid)
returns int language sql stable security definer set search_path = public as $$
  select coalesce((select price_cents from public.courses where id = p_course), 0);
$$;

-- 2. Pagos y liquidaciones ----------------------------------------------------------------------------

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  course_id uuid references public.courses(id) on delete set null,
  course_title text not null default '',
  user_id uuid references auth.users(id) on delete set null,
  instructor_id uuid references auth.users(id) on delete set null,
  provider text not null default 'paypal',
  provider_order_id text not null unique,
  provider_capture_id text unique,
  status text not null default 'created' check (status in ('created', 'completed', 'refunded', 'failed')),
  amount_cents int not null check (amount_cents >= 0),
  currency text not null default 'USD',
  instructor_share int not null default 0,
  instructor_cents int not null default 0,
  platform_cents int not null default 0,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  refunded_at timestamptz
);
create index if not exists payments_tenant_idx on public.payments (tenant_id, created_at desc);
create index if not exists payments_instructor_idx on public.payments (instructor_id, created_at desc);
create index if not exists payments_user_idx on public.payments (user_id);

create table if not exists public.payouts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  instructor_id uuid not null references auth.users(id) on delete cascade,
  amount_cents int not null check (amount_cents > 0),
  currency text not null default 'USD',
  note text not null default '' check (char_length(note) <= 500),
  paid_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id) on delete set null
);
create index if not exists payouts_instructor_idx on public.payouts (tenant_id, instructor_id);

-- Correo de PayPal donde el instructor quiere recibir sus pagos.
alter table public.instructors add column if not exists payout_email text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'instructors_payout_email_check') then
    alter table public.instructors add constraint instructors_payout_email_check
      check (payout_email is null or payout_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
  end if;
end $$;

-- Saldo de cada instructor: lo ganado en pagos completados menos lo ya liquidado.
create or replace function public.instructor_balances(p_tenant uuid)
returns table (instructor_id uuid, display_name text, payout_email text, earned_cents bigint, paid_cents bigint, sales int)
language sql stable security definer set search_path = public as $$
  select i.user_id, i.display_name, i.payout_email,
         coalesce((select sum(p.instructor_cents) from public.payments p where p.tenant_id = i.tenant_id and p.instructor_id = i.user_id and p.status = 'completed'), 0),
         coalesce((select sum(o.amount_cents) from public.payouts o where o.tenant_id = i.tenant_id and o.instructor_id = i.user_id), 0),
         (select count(*)::int from public.payments p where p.tenant_id = i.tenant_id and p.instructor_id = i.user_id and p.status = 'completed')
  from public.instructors i
  where i.tenant_id = p_tenant
    and (public.is_tenant_admin(p_tenant) or i.user_id = auth.uid());
$$;

-- 3. El contenido de las lecciones solo lo ven inscritos (o vista previa); el temario es público -------

drop policy if exists "lecciones de cursos publicados" on public.lessons;
create policy "lecciones de cursos publicados" on public.lessons
  for select using (
    public.can_edit_course(course_id)
    or (public.course_published(course_id) and (is_preview or public.is_enrolled(course_id)))
  );

-- Temario sin el contenido: títulos, tipo, duración y vista previa, para la página de venta.
create or replace function public.course_syllabus(p_course uuid)
returns table (id uuid, title text, "position" int, section_id uuid, kind text, duration_minutes int, is_preview boolean)
language sql stable security definer set search_path = public as $$
  select l.id, l.title, l.position, l.section_id, l.kind, l.duration_minutes, l.is_preview
  from public.lessons l
  where l.course_id = p_course
    and (public.course_published(p_course) or public.can_edit_course(p_course));
$$;

-- Inscribirse por cuenta propia: gratis si el curso no tiene precio o si la empresa del alumno lo tiene con
-- licencia (la empresa ya pagó). Los cursos pagados de la empresa dueña los inscribe el servidor tras el pago.
-- Conserva la condición de empresas.sql: hay que ser miembro de la empresa de la inscripción.
drop policy if exists "inscribirse" on public.enrollments;
create policy "inscribirse" on public.enrollments
  for insert with check (
    user_id = (select auth.uid())
    and public.course_published(course_id)
    and exists (select 1 from public.memberships m where m.user_id = (select auth.uid()) and m.tenant_id = enrollments.tenant_id)
    and (public.course_price(course_id) = 0 or enrollments.tenant_id is distinct from public.course_tenant(course_id))
  );

-- 4. Seguridad por filas de pagos y liquidaciones -----------------------------------------------------

alter table public.payments enable row level security;
alter table public.payouts enable row level security;

drop policy if exists "ver pagos" on public.payments;
create policy "ver pagos" on public.payments
  for select using (user_id = auth.uid() or instructor_id = auth.uid() or public.is_tenant_admin(tenant_id));
-- Sin políticas de escritura: solo el servidor (service_role) crea y actualiza pagos.

drop policy if exists "ver liquidaciones" on public.payouts;
create policy "ver liquidaciones" on public.payouts
  for select using (instructor_id = auth.uid() or public.is_tenant_admin(tenant_id));
drop policy if exists "admin registra liquidaciones" on public.payouts;
create policy "admin registra liquidaciones" on public.payouts
  for insert with check (public.is_tenant_admin(tenant_id));
drop policy if exists "admin borra liquidaciones" on public.payouts;
create policy "admin borra liquidaciones" on public.payouts
  for delete using (public.is_tenant_admin(tenant_id));

-- 5. Permisos para la API de Supabase ----------------------------------------------------------------

grant select on public.payments to authenticated;
grant select, insert, delete on public.payouts to authenticated;
grant all on public.payments, public.payouts, public.enrollments to service_role;
grant execute on function public.course_price(uuid), public.course_syllabus(uuid) to anon, authenticated;
grant execute on function public.instructor_balances(uuid) to authenticated;
