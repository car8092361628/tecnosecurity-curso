-- SOLO base de pruebas con el esquema completo y 08_transferencias.sql aplicado.
-- Transferencias: quién puede confirmarlas, venta con comisión, cupón, inscripción y anulación. Todo queda en ROLLBACK.
BEGIN;
INSERT INTO public.tenants(id,slug,name,open_signup,instructor_share) VALUES
 ('be100000-0000-0000-0000-000000000001','transf-a','Empresa A',true,70),
 ('be100000-0000-0000-0000-000000000002','transf-b','Empresa B',true,70);
INSERT INTO auth.users(id,email,raw_user_meta_data) SELECT ('be200000-0000-0000-0000-00000000000'||n)::uuid, 'transf-'||n||'@example.invalid', '{}' FROM generate_series(1,3) n;
-- 1 alumno, 2 administra A, 3 instructor de A
INSERT INTO public.memberships(user_id,tenant_id,role) VALUES
 ('be200000-0000-0000-0000-000000000001','be100000-0000-0000-0000-000000000001','student'),
 ('be200000-0000-0000-0000-000000000002','be100000-0000-0000-0000-000000000001','admin'),
 ('be200000-0000-0000-0000-000000000003','be100000-0000-0000-0000-000000000001','instructor');
INSERT INTO public.instructors(user_id,tenant_id,slug,display_name,status) VALUES
 ('be200000-0000-0000-0000-000000000003','be100000-0000-0000-0000-000000000001','transf-instructor','Instructor','approved');
INSERT INTO public.courses(id,tenant_id,slug,title,published,price_cents,instructor_id) VALUES
 ('be300000-0000-0000-0000-000000000001','be100000-0000-0000-0000-000000000001','transf-curso','Curso',true,2000,'be200000-0000-0000-0000-000000000003');
INSERT INTO public.coupons(id,tenant_id,code,percent_off) VALUES ('be500000-0000-0000-0000-000000000001','be100000-0000-0000-0000-000000000001','TRANSF50',50);

SET LOCAL ROLE service_role;
DO $test$
DECLARE
  a uuid := 'be100000-0000-0000-0000-000000000001'; b uuid := 'be100000-0000-0000-0000-000000000002';
  c uuid := 'be300000-0000-0000-0000-000000000001'; u uuid := 'be200000-0000-0000-0000-000000000001'; adm uuid := 'be200000-0000-0000-0000-000000000002';
  r text; v record;
BEGIN
  INSERT INTO public.payments(tenant_id,course_id,user_id,provider,provider_order_id,status,amount_cents,coupon_id) VALUES
   (a,c,u,'transferencia','TR-UNO','pending',1000,'be500000-0000-0000-0000-000000000001');
  BEGIN
    INSERT INTO public.payments(tenant_id,course_id,user_id,provider,provider_order_id,status,amount_cents) VALUES (a,c,u,'transferencia','TR-DOS','pending',2000);
    RAISE EXCEPTION 'FAIL: dos solicitudes abiertas del mismo curso';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  -- Una solicitud abierta no impide pagar con PayPal.
  INSERT INTO public.payments(tenant_id,course_id,user_id,provider_order_id,amount_cents) VALUES (a,c,u,'TRANSF-PAYPAL',2000);

  IF EXISTS (SELECT 1 FROM public.enrollments WHERE user_id=u AND course_id=c) THEN RAISE EXCEPTION 'FAIL: pedirla ya dio acceso'; END IF;
  -- Otra empresa no puede confirmarla ni anularla; un pago de PayPal no se confirma por aquí.
  IF public.confirm_transfer('TR-UNO',b,'',adm)<>'missing' OR public.void_transfer('TR-UNO',b,adm)<>'missing' OR public.confirm_transfer('TRANSF-PAYPAL',a,'',adm)<>'missing' THEN
    RAISE EXCEPTION 'FAIL: confirmó algo ajeno'; END IF;

  r := public.confirm_transfer('TR-UNO',a,'  REF 123 ',adm);
  SELECT * INTO v FROM public.payments WHERE provider_order_id='TR-UNO';
  IF r<>'completed' OR v.status<>'completed' OR v.instructor_cents<>700 OR v.platform_cents<>300 OR v.reference<>'REF 123' OR v.handled_by<>adm THEN RAISE EXCEPTION 'FAIL: venta mal registrada %', v; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.enrollments WHERE user_id=u AND course_id=c) THEN RAISE EXCEPTION 'FAIL: confirmada y sin inscripción'; END IF;
  PERFORM public.confirm_transfer('TR-UNO',a,'otra',adm);
  IF (SELECT uses FROM public.coupons WHERE code='TRANSF50')<>1 OR (SELECT reference FROM public.payments WHERE provider_order_id='TR-UNO')<>'REF 123' THEN RAISE EXCEPTION 'FAIL: confirmar dos veces'; END IF;

  -- Quien ya tiene el curso no genera otra venta.
  INSERT INTO public.payments(tenant_id,course_id,user_id,provider,provider_order_id,status,amount_cents) VALUES (a,c,u,'transferencia','TR-TRES','pending',2000);
  r := public.confirm_transfer('TR-TRES',a,'',adm);
  IF r<>'enrolled' OR (SELECT status FROM public.payments WHERE provider_order_id='TR-TRES')<>'pending' THEN RAISE EXCEPTION 'FAIL: venta repetida'; END IF;
  r := public.void_transfer('TR-TRES',a,adm);
  IF r<>'cancelled' OR NOT EXISTS (SELECT 1 FROM public.enrollments WHERE user_id=u AND course_id=c) THEN RAISE EXCEPTION 'FAIL: descartar una solicitud quitó el curso'; END IF;
  IF public.confirm_transfer('TR-TRES',a,'',adm)<>'cancelled' THEN RAISE EXCEPTION 'FAIL: confirmó una descartada'; END IF;

  -- Anular la confirmada quita el acceso y no se puede volver a confirmar.
  r := public.void_transfer('TR-UNO',a,adm);
  r := r || public.confirm_transfer('TR-UNO',a,'',adm);
  IF r<>'refundedrefunded' OR EXISTS (SELECT 1 FROM public.enrollments WHERE user_id=u AND course_id=c) THEN RAISE EXCEPTION 'FAIL: anular'; END IF;
  IF (SELECT count(*) FROM public.audit_log WHERE entity='payments' AND changes ? 'handled_by' AND tenant_id=a)<>2 THEN RAISE EXCEPTION 'FAIL: auditoría de transferencias'; END IF;
END $test$;
RESET ROLE;

-- El alumno ve su solicitud y el WhatsApp, pero no puede confirmar, crear ni cambiar pagos.
INSERT INTO public.payments(tenant_id,course_id,user_id,provider,provider_order_id,status,amount_cents) VALUES
 ('be100000-0000-0000-0000-000000000001','be300000-0000-0000-0000-000000000001','be200000-0000-0000-0000-000000000001','transferencia','TR-CUATRO','pending',2000);
DO $test$
DECLARE q text; n int; abierto boolean;
BEGIN
  PERFORM set_config('request.jwt.claim.sub','be200000-0000-0000-0000-000000000001',true), set_config('request.jwt.claims','{"aal":"aal1"}',true);
  SET LOCAL ROLE authenticated;
  IF (SELECT count(*) FROM public.payments WHERE provider_order_id='TR-CUATRO')<>1 THEN RAISE EXCEPTION 'FAIL: no ve su solicitud'; END IF;
  PERFORM whatsapp FROM public.tenants LIMIT 1;
  FOREACH q IN ARRAY ARRAY[
    $q$SELECT public.confirm_transfer('TR-CUATRO','be100000-0000-0000-0000-000000000001','','be200000-0000-0000-0000-000000000001')$q$,
    $q$SELECT public.void_transfer('TR-CUATRO','be100000-0000-0000-0000-000000000001','be200000-0000-0000-0000-000000000001')$q$] LOOP
    abierto := true;
    BEGIN EXECUTE q; EXCEPTION WHEN insufficient_privilege THEN abierto := false; END;
    IF abierto THEN RAISE EXCEPTION 'FAIL: el alumno pudo ejecutar %', q; END IF;
  END LOOP;
  BEGIN UPDATE public.payments SET status='completed' WHERE provider_order_id='TR-CUATRO'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT status FROM public.payments WHERE provider_order_id='TR-CUATRO')<>'pending' THEN RAISE EXCEPTION 'FAIL: el alumno marcó su pago'; END IF;
  UPDATE public.tenants SET whatsapp='18095550100' WHERE slug='transf-a'; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'FAIL: un alumno cambió el WhatsApp'; END IF;
  -- El administrador sí lo cambia, con un número válido.
  PERFORM set_config('request.jwt.claim.sub','be200000-0000-0000-0000-000000000002',true), set_config('request.jwt.claims','{"aal":"aal2"}',true);
  UPDATE public.tenants SET whatsapp='18095550100' WHERE slug='transf-a'; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'FAIL: el administrador no pudo guardar el WhatsApp'; END IF;
  BEGIN UPDATE public.tenants SET whatsapp='809-555' WHERE slug='transf-a'; RAISE EXCEPTION 'FAIL: número inválido'; EXCEPTION WHEN check_violation THEN NULL; END;
  RESET ROLE;
  SET LOCAL ROLE anon;
  BEGIN PERFORM whatsapp FROM public.tenants LIMIT 1; RAISE EXCEPTION 'FAIL: un visitante ve el WhatsApp'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
END $test$;
ROLLBACK;
SELECT 'OK: transferencias' AS resultado;
