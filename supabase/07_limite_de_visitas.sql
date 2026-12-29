-- TecnoSecurity: endurecimiento fase 6 (límite del registro de visitas).
-- Aplicar DESPUÉS de 06_revision_auditoria_y_archivos.sql. Es re-ejecutable.
-- Si vuelves a ejecutar panel.sql, ejecuta este archivo al final.
-- El navegador registra las visitas directamente en Supabase, así que el firewall de Vercel no las ve.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.track_view(p_tenant uuid, p_path text, p_referrer text, p_device text, p_visitor text)
 RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
declare
  v_visitor text := nullif(left(p_visitor, 40), '');
begin
  if p_path is null or p_path !~ '^/' then return; end if;
  -- Como máximo 600 visitas por minuto en toda la plataforma y 60 por visitante. Lo que pase de ahí no se cuenta.
  if (select count(*) >= 600 or count(*) filter (where visitor = v_visitor) >= 60
        from public.page_views where created_at > now() - interval '1 minute') then
    return;
  end if;
  insert into public.page_views (tenant_id, path, referrer, device, visitor, user_id)
  values (
    (select id from public.tenants where id = p_tenant),
    left(split_part(split_part(p_path, '?', 1), '#', 1), 300),
    nullif(left(p_referrer, 200), ''),
    case when p_device in ('movil', 'tableta') then p_device else 'escritorio' end,
    v_visitor,
    auth.uid()
  );
end;
$function$;
REVOKE EXECUTE ON FUNCTION public.track_view(uuid, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.track_view(uuid, text, text, text, text) TO anon, authenticated;
COMMIT;
