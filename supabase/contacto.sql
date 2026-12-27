-- Solicitudes de contacto de empresas interesadas (página /empresas).
-- Ejecútalo después de los demás SQL. Se puede ejecutar más de una vez.
-- Cualquiera puede enviar una solicitud (con límites para frenar el spam); solo el superadministrador las ve.

create table if not exists public.sales_leads (
  id bigint generated always as identity primary key,
  tenant_id uuid references public.tenants(id) on delete set null,
  name text not null check (char_length(name) between 2 and 100),
  company text not null check (char_length(company) between 2 and 120),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 200),
  phone text not null default '' check (char_length(phone) <= 40),
  country text not null default '' check (char_length(country) <= 60),
  employees text not null default '' check (employees in ('', '1-20', '21-100', '101-500', '500+')),
  message text not null default '' check (char_length(message) <= 2000),
  status text not null default 'nuevo' check (status in ('nuevo', 'contactado', 'cerrado')),
  notes text not null default '' check (char_length(notes) <= 2000),
  created_at timestamptz not null default now()
);
create index if not exists sales_leads_created_idx on public.sales_leads (created_at desc);
create index if not exists sales_leads_email_idx on public.sales_leads (lower(email), created_at desc);
create index if not exists sales_leads_tenant_idx on public.sales_leads (tenant_id);

alter table public.sales_leads enable row level security;
drop policy if exists "superadmin ve solicitudes" on public.sales_leads;
create policy "superadmin ve solicitudes" on public.sales_leads for select using (public.is_super_admin());
drop policy if exists "superadmin actualiza solicitudes" on public.sales_leads;
create policy "superadmin actualiza solicitudes" on public.sales_leads for update using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "superadmin borra solicitudes" on public.sales_leads;
create policy "superadmin borra solicitudes" on public.sales_leads for delete using (public.is_super_admin());

-- Envío público: valida, limita (3 por correo al día y 30 por hora en total) y guarda.
create or replace function public.submit_sales_lead(
  p_tenant uuid, p_name text, p_company text, p_email text,
  p_phone text default '', p_country text default '', p_employees text default '', p_message text default ''
) returns void language plpgsql volatile security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if (select count(*) from public.sales_leads where lower(email) = v_email and created_at > now() - interval '1 day') >= 3 then
    raise exception 'Ya recibimos tu solicitud. Te escribiremos pronto.';
  end if;
  if (select count(*) from public.sales_leads where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Recibimos muchas solicitudes en este momento. Intenta de nuevo en un rato.';
  end if;
  insert into public.sales_leads (tenant_id, name, company, email, phone, country, employees, message)
  values (
    (select id from public.tenants where id = p_tenant),
    trim(coalesce(p_name, '')), trim(coalesce(p_company, '')), v_email,
    left(trim(coalesce(p_phone, '')), 40), left(trim(coalesce(p_country, '')), 60),
    coalesce(p_employees, ''), left(trim(coalesce(p_message, '')), 2000)
  );
end;
$$;

revoke all on public.sales_leads from anon, authenticated;
grant select, update, delete on public.sales_leads to authenticated;
revoke execute on function public.submit_sales_lead(uuid, text, text, text, text, text, text, text) from public;
grant execute on function public.submit_sales_lead(uuid, text, text, text, text, text, text, text) to anon, authenticated;
