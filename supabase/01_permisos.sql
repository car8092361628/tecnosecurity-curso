-- TecnoSecurity: endurecimiento SQL fase 1A (permisos mínimos).
-- Aplicar DESPUÉS de mejoras.sql. PostgreSQL 16/17. Probar primero en una base aislada.
-- No altera filas ni revoca DML/SELECT; deja intacto service_role.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $hardening$
DECLARE r record;
BEGIN
  FOR r IN SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p') LOOP
    EXECUTE format('REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE %I.%I FROM PUBLIC, anon, authenticated',r.nspname,r.relname);
    IF current_setting('server_version_num')::int >= 170000 THEN
      EXECUTE format('REVOKE MAINTAIN ON TABLE %I.%I FROM PUBLIC, anon, authenticated',r.nspname,r.relname);
    END IF;
  END LOOP;
  FOR r IN SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prorettype='trigger'::regtype LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %I.%I(%s) FROM PUBLIC, anon, authenticated',r.nspname,r.proname,r.args);
  END LOOP;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM PUBLIC, anon, authenticated;
  IF current_setting('server_version_num')::int >= 170000 THEN
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE MAINTAIN ON TABLES FROM PUBLIC, anon, authenticated';
  END IF;
END
$hardening$;
ALTER FUNCTION public.is_free_email(text) SET search_path = pg_catalog, pg_temp;
ALTER FUNCTION public.normalize_id(text) SET search_path = pg_catalog, pg_temp;
ALTER FUNCTION public.try_uuid(text) SET search_path = pg_catalog, pg_temp;
ALTER FUNCTION public.valid_email(text) SET search_path = pg_catalog, pg_temp;
ALTER FUNCTION public.valid_id_format(text,text,text) SET search_path = pg_catalog, pg_temp;
COMMIT;
