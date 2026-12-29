-- Cupones de descuento por empresa. Ejecutar después de cobros.sql (y de mejoras.sql). Se puede re-ejecutar.
-- Los crea el administrador de la empresa. El alumno no puede leer la tabla: el servidor valida el código.

create table if not exists public.coupons (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  code text not null check (code ~ '^[A-Z0-9_-]{3,30}$'),
  -- Curso al que aplica; vacío = todos los cursos pagados de la empresa
  course_id uuid references public.courses(id) on delete cascade,
  percent_off int check (percent_off between 1 and 100),
  amount_off_cents int check (amount_off_cents > 0),
  max_uses int check (max_uses is null or max_uses > 0),
  uses int not null default 0 check (uses >= 0),
  expires_at timestamptz,
  active boolean not null default true,
  note text not null default '' check (char_length(note) <= 200),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint coupons_one_discount check ((percent_off is null) <> (amount_off_cents is null))
);
create unique index if not exists coupons_tenant_code_key on public.coupons (tenant_id, code);

alter table public.payments add column if not exists coupon_id uuid references public.coupons(id) on delete set null;
alter table public.payments add column if not exists list_price_cents int;
alter table public.payments add column if not exists discount_cents int not null default 0;

alter table public.coupons enable row level security;
drop policy if exists "admin ve cupones" on public.coupons;
create policy "admin ve cupones" on public.coupons for select using (public.is_tenant_admin(tenant_id));
drop policy if exists "admin crea cupones" on public.coupons;
create policy "admin crea cupones" on public.coupons for insert with check (
  public.is_tenant_admin(tenant_id)
  and (course_id is null or exists (select 1 from public.courses c where c.id = course_id and c.tenant_id = coupons.tenant_id))
);
drop policy if exists "admin edita cupones" on public.coupons;
create policy "admin edita cupones" on public.coupons for update using (public.is_tenant_admin(tenant_id)) with check (public.is_tenant_admin(tenant_id));
drop policy if exists "admin borra cupones" on public.coupons;
create policy "admin borra cupones" on public.coupons for delete using (public.is_tenant_admin(tenant_id));
revoke all on public.coupons from anon;
grant select, insert, update, delete on public.coupons to authenticated;
-- El servidor valida el código (service_role).
grant select on public.coupons to service_role;

-- El contador de usos no lo cambia el administrador a mano (solo el servidor al confirmar una compra).
create or replace function public.protect_coupon_uses()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then new.uses := 0;
    else new.uses := old.uses; new.tenant_id := old.tenant_id;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists protect_coupon_uses on public.coupons;
create trigger protect_coupon_uses before insert or update on public.coupons
  for each row execute function public.protect_coupon_uses();

-- Suma un uso si quedan disponibles. Solo la llama el servidor (service_role).
create or replace function public.redeem_coupon(p_coupon uuid)
returns boolean language sql volatile security definer set search_path = public as $$
  with u as (
    update public.coupons set uses = uses + 1
     where id = p_coupon and (max_uses is null or uses < max_uses)
    returning 1
  )
  select exists (select 1 from u);
$$;
revoke execute on function public.redeem_coupon(uuid) from public, anon, authenticated;
grant execute on function public.redeem_coupon(uuid) to service_role;
