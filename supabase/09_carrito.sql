-- TecnoSecurity: carrito de compras (varios cursos en un solo pago).
-- Aplicar DESPUÉS de 05_pagos_y_datos_publicos.sql (y de cupones.sql). Probar primero en Supabase de pruebas. Es re-ejecutable.
-- Aplícalo ANTES de publicar la app que lo acompaña; la versión anterior de la app sigue funcionando con él.
-- Cada curso del carrito es una fila de payments (así la comisión, el cupón y el reembolso van por curso) y todas las
-- filas de una compra comparten provider_order_id y provider_capture_id.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_provider_order_id_key;
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_provider_capture_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS payments_order_course_key ON public.payments (provider_order_id, course_id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_capture_course_key ON public.payments (provider_capture_id, course_id);

-- Confirma una compra cobrada: todos sus cursos quedan pagados e inscritos, o ninguno. Se puede repetir sin efecto.
-- El cobro debe ser igual a la suma de los cursos. Devuelve 'completed', 'refunded', 'failed', 'amount' o 'missing'.
CREATE OR REPLACE FUNCTION public.complete_order(p_order text, p_capture text, p_currency text, p_amount_cents int)
 RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
declare
  v_lines public.payments[];
  v public.payments;
  v_total bigint := 0;
  v_ok boolean := true;
begin
  -- Siempre en el mismo orden, para que dos avisos a la vez no se bloqueen entre sí.
  for v in select * from public.payments where provider_order_id = p_order order by id for update loop
    v_lines := v_lines || v;
    v_total := v_total + v.amount_cents;
    v_ok := v_ok and v.currency is not distinct from p_currency;
  end loop;
  if v_lines is null then return 'missing'; end if;
  if exists (select 1 from unnest(v_lines) l where l.status not in ('completed', 'refunded', 'failed')) then
    if not v_ok or v_total is distinct from p_amount_cents::bigint then
      update public.payments set status = 'failed', provider_capture_id = p_capture
       where provider_order_id = p_order and status not in ('completed', 'refunded', 'failed');
      return 'amount';
    end if;
    foreach v in array v_lines loop
      perform public.complete_payment(v.id, p_capture, v.currency, v.amount_cents);
    end loop;
  end if;
  return (select case when bool_or(status = 'completed') then 'completed' when bool_or(status = 'refunded') then 'refunded' else 'failed' end
            from public.payments where provider_order_id = p_order);
end;
$function$;

-- Anota lo devuelto de una compra. p_total: total devuelto hasta ahora (NULL = todo, contracargo).
-- p_by_payment: {"id del pago": centavos} de las devoluciones hechas para un curso concreto (botón «Devolver» de Ventas).
-- Lo que se devolvió directamente en PayPal no dice de qué curso es: si coincide con lo que queda de un único curso, se
-- devuelve ese; si no, se reparte entre todos como devolución parcial, que no quita ningún curso.
CREATE OR REPLACE FUNCTION public.refund_order(p_order text, p_total int, p_by_payment jsonb DEFAULT '{}')
 RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
declare
  v public.payments;
  v_paid bigint;
  v_left bigint;
  v_rest bigint;
  v_seen bigint := 0;
  v_ids uuid[];
begin
  perform 1 from public.payments where provider_order_id = p_order order by id for update;
  if not found then return 'missing'; end if;
  select sum(amount_cents) into v_paid from public.payments where provider_order_id = p_order and status in ('completed', 'refunded');

  if p_total is null or p_total >= v_paid then
    for v in select * from public.payments where provider_order_id = p_order and status = 'completed' order by id loop
      perform public.refund_payment(v.id, null);
    end loop;
  else
    for v in select * from public.payments where provider_order_id = p_order and status = 'completed' and amount_cents > 0
              and coalesce((p_by_payment ->> id::text)::int, 0) > 0 order by id loop
      perform public.refund_payment(v.id, (p_by_payment ->> v.id::text)::int);
    end loop;
    select p_total - coalesce(sum(refunded_cents), 0) into v_left from public.payments where provider_order_id = p_order;
    if v_left > 0 then
      select sum(amount_cents - refunded_cents), array_agg(id) filter (where amount_cents - refunded_cents = v_left) into v_rest, v_ids
        from public.payments where provider_order_id = p_order and status = 'completed' and amount_cents > 0;
      if cardinality(v_ids) = 1 then
        perform public.refund_payment(v_ids[1], null);
      else
        for v in select * from public.payments where provider_order_id = p_order and status = 'completed' and amount_cents > 0 order by id loop
          perform public.refund_payment(v.id, (v.refunded_cents
            + (v_seen + v.amount_cents - v.refunded_cents) * v_left / v_rest - v_seen * v_left / v_rest)::int);
          v_seen := v_seen + v.amount_cents - v.refunded_cents;
        end loop;
      end if;
    end if;
  end if;
  return (select case when bool_or(status = 'completed') then 'completed' when bool_or(status = 'refunded') then 'refunded' else min(status) end
            from public.payments where provider_order_id = p_order);
end;
$function$;

REVOKE EXECUTE ON FUNCTION public.complete_order(text, text, text, int), public.refund_order(text, int, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_order(text, text, text, int), public.refund_order(text, int, jsonb) TO service_role;
COMMIT;
