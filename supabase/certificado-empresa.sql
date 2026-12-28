-- Identificación de la empresa en los certificados (razón social + tipo y número de documento).
-- Ejecutar después de 03_invitaciones_y_permisos.sql. Se puede re-ejecutar sin problema.
-- Solo el superadministrador cambia estos datos; al aprobar la solicitud de una empresa se copian solos.

ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS legal_name text NOT NULL DEFAULT ''
  CHECK (char_length(legal_name) <= 160);
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS id_type text NOT NULL DEFAULT ''
  CHECK (id_type IN ('', 'RNC', 'NIT', 'CI', 'RUC', 'RUT', 'CUIT', 'RFC', 'NIF', 'OTRO'));
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS id_number text NOT NULL DEFAULT ''
  CHECK (id_number ~ '^[A-Z0-9-]{0,24}$');

-- El administrador de la empresa puede editar su marca, pero no su identificación legal.
CREATE OR REPLACE FUNCTION public.protect_tenant_identity()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is not null and not public.is_super_admin()
     and (new.legal_name <> old.legal_name or new.id_type <> old.id_type or new.id_number <> old.id_number) then
    raise exception 'Solo el superadministrador puede cambiar la razón social o la identificación de la empresa';
  end if;
  return new;
end;
$function$;
DROP TRIGGER IF EXISTS protect_tenant_identity ON public.tenants;
CREATE TRIGGER protect_tenant_identity BEFORE UPDATE ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.protect_tenant_identity();

-- Al aprobar la solicitud de una empresa, su razón social y documento pasan a la empresa.
CREATE OR REPLACE FUNCTION public.copy_application_identity()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
begin
  if new.kind = 'company' and new.status = 'approved' and new.tenant_id is not null and new.id_number <> '' then
    update public.tenants
       set legal_name = left(coalesce(nullif(new.legal_name, ''), legal_name), 160),
           id_type = new.id_type,
           id_number = new.id_number
     where id = new.tenant_id;
  end if;
  return new;
end;
$function$;
REVOKE EXECUTE ON FUNCTION public.copy_application_identity() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.protect_tenant_identity() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS copy_application_identity ON public.applications;
CREATE TRIGGER copy_application_identity AFTER INSERT OR UPDATE OF status, tenant_id ON public.applications
  FOR EACH ROW EXECUTE FUNCTION public.copy_application_identity();

-- Empresas ya aprobadas: copiar los datos de su solicitud.
UPDATE public.tenants t
   SET legal_name = left(coalesce(nullif(a.legal_name, ''), t.legal_name), 160), id_type = a.id_type, id_number = a.id_number
  FROM public.applications a
 WHERE a.tenant_id = t.id AND a.kind = 'company' AND a.status = 'approved' AND a.id_number <> '' AND t.id_number = '';
