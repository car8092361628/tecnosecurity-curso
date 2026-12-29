-- Huella de la base: ejecútalo en Staging y en producción y compara. Solo lee; no muestra datos de nadie.
-- Las filas con distinto "huella" dicen qué parte difiere. Para ver el detalle, cambia la última línea por:
--   select * from piezas where parte = 'funciones' order by pieza;
with piezas as (
  select 'funciones' as parte, p.oid::regprocedure::text as pieza,
         md5(regexp_replace(pg_get_functiondef(p.oid), '\s+', ' ', 'g')) as contenido
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  union all
  select 'permisos de funciones', p.oid::regprocedure::text,
         concat_ws(' ', r.rolname, has_function_privilege(r.rolname, p.oid, 'EXECUTE'))
    from pg_proc p, (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
   where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  union all
  select 'columnas', table_name || '.' || column_name, concat_ws(' ', data_type, is_nullable, column_default)
    from information_schema.columns where table_schema = 'public'
  union all
  select 'permisos de tablas', c.relname || ' ' || r.rolname,
         concat_ws(',', has_table_privilege(r.rolname, c.oid, 'SELECT'), has_table_privilege(r.rolname, c.oid, 'INSERT'),
                   has_table_privilege(r.rolname, c.oid, 'UPDATE'), has_table_privilege(r.rolname, c.oid, 'DELETE'),
                   has_table_privilege(r.rolname, c.oid, 'TRUNCATE'), c.relrowsecurity)
    from pg_class c, (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v')
  union all
  select 'permisos de columnas', c.relname || '.' || a.attname || ' ' || r.rolname,
         concat_ws(',', has_column_privilege(r.rolname, c.oid, a.attnum, 'SELECT'), has_column_privilege(r.rolname, c.oid, a.attnum, 'UPDATE'))
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped,
         (values ('anon'), ('authenticated')) r(rolname)
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v')
  union all
  select 'politicas', schemaname || '.' || tablename || ' ' || policyname, md5(concat_ws('|', cmd, permissive, roles::text, qual, with_check))
    from pg_policies where schemaname in ('public', 'storage')
  union all
  select 'triggers', t.tgrelid::regclass || ' ' || t.tgname, md5(pg_get_triggerdef(t.oid) || t.tgenabled::text)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid
   where not t.tgisinternal and (c.relnamespace = 'public'::regnamespace or t.tgrelid = 'auth.users'::regclass)
  union all
  select 'restricciones', conrelid::regclass || ' ' || conname, pg_get_constraintdef(oid)
    from pg_constraint where connamespace = 'public'::regnamespace and contype <> 'n'
  union all
  select 'indices', indexname, md5(indexdef) from pg_indexes where schemaname = 'public'
  union all
  select 'almacenamiento', id, concat_ws(' ', public, file_size_limit, (select string_agg(m, ',' order by m) from unnest(allowed_mime_types) m))
    from storage.buckets
)
select parte, count(*) as piezas, md5(string_agg(pieza || '=' || coalesce(contenido, ''), E'\n' order by pieza collate "C", contenido collate "C")) as huella
from piezas group by parte order by parte;
