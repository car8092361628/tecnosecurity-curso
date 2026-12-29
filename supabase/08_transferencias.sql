-- TecnoSecurity: pago por transferencia coordinado por WhatsApp.
-- Aplicar DESPUÉS de 07_limite_de_visitas.sql. Probar primero en Supabase de pruebas. Es re-ejecutable.
-- Si vuelves a ejecutar 05 o 06, ejecuta este archivo al final.
-- El alumno pide pagar por transferencia: queda una fila en payments con estado 'pending' y un código (TR-XXXXXX).
-- Cuando el administrador ve el dinero en su banco, la confirma y el alumno queda inscrito.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. WhatsApp de cobros de cada empresa ───────────────────────────────────────────────────────
-- Solo cifras, con código de país. Vacío = la opción no se muestra. Lo ven los usuarios con sesión.
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS whatsapp text;
ALTER TABLE public.tenants DROP CONSTRAINT IF EXISTS tenants_whatsapp_check;
ALTER TABLE public.tenants ADD CONSTRAINT tenants_whatsapp_check CHECK (whatsapp ~ '^[1-9][0-9]{7,14}$');
GRANT SELECT (whatsapp) ON public.tenants TO authenticated;

-- ── 2. Transferencias en payments ───────────────────────────────────────────────────────────────
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_status_check
  CHECK (status IN ('created', 'pending', 'completed', 'refunded', 'failed', 'cancelled'));
-- reference: número de la transferencia en el banco. handled_by: administrador que la confirmó o la anuló.
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS reference text NOT NULL DEFAULT '';
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_reference_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_reference_check CHECK (char_length(reference) <= 100);
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS handled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
-- Una sola solicitud abierta por alumno y curso.
CREATE UNIQUE INDEX IF NOT EXISTS payments_one_pending_transfer ON public.payments (user_id, course_id) WHERE status = 'pending';

-- Las dos funciones reciben el código de la solicitud y actúan sobre todas sus filas (una por curso).
-- Las llama solo el servidor, después de comprobar que quien lo pide administra la empresa.

-- Confirma: registra la venta con su comisión, gasta el cupón e inscribe. Todo o nada, y repetirla no hace nada.
CREATE OR REPLACE FUNCTION public.confirm_transfer(p_order text, p_tenant uuid, p_reference text, p_actor uuid)
 RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
declare
  v public.payments;
  v_result text := 'missing';
begin
  for v in select * from public.payments
            where provider_order_id = p_order and tenant_id = p_tenant and provider = 'transferencia'
            order by id for update loop
    if v.status <> 'pending' then return v.status; end if;
    -- Sin alumno o sin curso no hay a quién inscribir.
    if v.user_id is null or v.course_id is null then return 'missing'; end if;
    -- Ya tiene el curso (pagó con PayPal o lo inscribieron): no se registra una segunda venta.
    if exists (select 1 from public.enrollments e where e.user_id = v.user_id and e.course_id = v.course_id) then
      return 'enrolled';
    end if;
  end loop;
  for v in select * from public.payments
            where provider_order_id = p_order and tenant_id = p_tenant and provider = 'transferencia' order by id loop
    update public.payments set reference = left(btrim(coalesce(p_reference, '')), 100), handled_by = p_actor where id = v.id;
    v_result := public.complete_payment(v.id, null, v.currency, v.amount_cents);
    if v_result <> 'completed' then raise exception 'confirm_transfer: %', v_result; end if;
  end loop;
  return v_result;
end;
$function$;

-- Descarta una solicitud sin pagar, o anula una ya confirmada (devuelve la venta y quita la inscripción).
CREATE OR REPLACE FUNCTION public.void_transfer(p_order text, p_tenant uuid, p_actor uuid)
 RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
declare
  v public.payments;
  v_result text := 'missing';
begin
  for v in select * from public.payments
            where provider_order_id = p_order and tenant_id = p_tenant and provider = 'transferencia'
            order by id for update loop
    if v.status in ('pending', 'completed') then
      update public.payments set handled_by = p_actor where id = v.id;
    end if;
    if v.status = 'pending' then
      update public.payments set status = 'cancelled' where id = v.id;
      v_result := 'cancelled';
    else
      v_result := public.refund_payment(v.id, null);
    end if;
  end loop;
  return v_result;
end;
$function$;

REVOKE EXECUTE ON FUNCTION public.confirm_transfer(text, uuid, text, uuid), public.void_transfer(text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_transfer(text, uuid, text, uuid), public.void_transfer(text, uuid, uuid) TO service_role;

-- ── 3. Auditoría ────────────────────────────────────────────────────────────────────────────────
-- Quién confirmó o anuló cada transferencia, y quién cambió el número al que escriben los alumnos.
DROP TRIGGER IF EXISTS audit_change ON public.payments;
CREATE TRIGGER audit_change AFTER UPDATE ON public.payments
  FOR EACH ROW WHEN (new.provider = 'transferencia' AND (new.status IS DISTINCT FROM old.status OR new.handled_by IS DISTINCT FROM old.handled_by))
  EXECUTE FUNCTION public.audit_change('status', 'handled_by', 'reference');
DROP TRIGGER IF EXISTS audit_change ON public.tenants;
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.audit_change('slug', 'name', 'active', 'open_signup', 'instructor_share', 'cert_prefix', 'legal_name', 'id_type', 'id_number', 'whatsapp');
COMMIT;
