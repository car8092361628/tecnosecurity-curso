-- SOLO base de pruebas con el esquema completo y 05_pagos_y_datos_publicos.sql aplicado.
-- Pagos todo o nada, reembolsos, cursos internos y datos fiscales. Todo queda dentro de ROLLBACK.
BEGIN;
INSERT INTO public.tenants(id,slug,name,open_signup,instructor_share) VALUES
 ('ae100000-0000-0000-0000-000000000001','pago-cerrada','Empresa cerrada',false,70),
 ('ae100000-0000-0000-0000-000000000002','pago-abierta','Academia abierta',true,70),
 ('ae100000-0000-0000-0000-000000000003','pago-licencia','Empresa con licencia',false,70);
INSERT INTO auth.users(id,email,raw_user_meta_data) SELECT ('ae200000-0000-0000-0000-00000000000'||n)::uuid, 'pago-'||n||'@example.invalid', '{}' FROM generate_series(1,6) n;
-- 1 alumna de la academia, 2 miembro de la cerrada, 3 administra la cerrada, 4 miembro de la que tiene licencia, 5 instructor, 6 nadie
INSERT INTO public.memberships(user_id,tenant_id,role) VALUES
 ('ae200000-0000-0000-0000-000000000001','ae100000-0000-0000-0000-000000000002','student'),
 ('ae200000-0000-0000-0000-000000000002','ae100000-0000-0000-0000-000000000001','student'),
 ('ae200000-0000-0000-0000-000000000003','ae100000-0000-0000-0000-000000000001','admin'),
 ('ae200000-0000-0000-0000-000000000004','ae100000-0000-0000-0000-000000000003','student'),
 ('ae200000-0000-0000-0000-000000000005','ae100000-0000-0000-0000-000000000002','instructor');
INSERT INTO public.instructors(user_id,tenant_id,slug,display_name,status,payout_email) VALUES
 ('ae200000-0000-0000-0000-000000000005','ae100000-0000-0000-0000-000000000002','pago-instructor','Instructor','approved','cobros@example.invalid');
INSERT INTO public.courses(id,tenant_id,slug,title,published,price_cents,instructor_id) VALUES
 ('ae300000-0000-0000-0000-000000000001','ae100000-0000-0000-0000-000000000001','pago-interno','Interno',true,0,null),
 ('ae300000-0000-0000-0000-000000000002','ae100000-0000-0000-0000-000000000002','pago-publico','Público',true,2000,'ae200000-0000-0000-0000-000000000005'),
 ('ae300000-0000-0000-0000-000000000003','ae100000-0000-0000-0000-000000000001','pago-licenciado','Interno con licencia',true,0,null);
INSERT INTO public.course_licenses(tenant_id,course_id) VALUES ('ae100000-0000-0000-0000-000000000003','ae300000-0000-0000-0000-000000000003');
INSERT INTO public.lessons(course_id,title,position,is_preview) SELECT id,'Lección',1,true FROM public.courses WHERE slug LIKE 'pago-%';
INSERT INTO public.sections(course_id,title,position) SELECT id,'Sección',1 FROM public.courses WHERE slug LIKE 'pago-%';

-- ── Pagos (como los hace el servidor) ──
INSERT INTO public.payments(id,tenant_id,course_id,user_id,provider_order_id,amount_cents) VALUES
 ('ae400000-0000-0000-0000-000000000001','ae100000-0000-0000-0000-000000000002','ae300000-0000-0000-0000-000000000002','ae200000-0000-0000-0000-000000000001','PAGO-1',2000);
SET LOCAL ROLE service_role;
DO $test$
DECLARE
  p uuid := 'ae400000-0000-0000-0000-000000000001'; c uuid := 'ae300000-0000-0000-0000-000000000002'; u uuid := 'ae200000-0000-0000-0000-000000000001';
  r text; v record;
BEGIN
  PERFORM slug FROM public.courses LIMIT 1; -- el servidor necesita leer el curso
  BEGIN
    INSERT INTO public.payments(tenant_id,course_id,user_id,provider_order_id,amount_cents) VALUES ('ae100000-0000-0000-0000-000000000002',c,u,'PAGO-2',2000);
    RAISE EXCEPTION 'FAIL: dos órdenes abiertas del mismo curso';
  EXCEPTION WHEN unique_violation THEN NULL; END;

  r := public.complete_payment(p,'CAP-1','USD',2000);
  SELECT * INTO v FROM public.payments WHERE id=p;
  IF r<>'completed' OR v.status<>'completed' OR v.instructor_cents<>1400 OR v.platform_cents<>600 OR v.completed_at IS NULL THEN RAISE EXCEPTION 'FAIL: pago mal registrado %', v; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.enrollments WHERE user_id=u AND course_id=c) THEN RAISE EXCEPTION 'FAIL: pagó y no quedó inscrito'; END IF;
  IF public.complete_payment(p,'CAP-1','USD',2000)<>'completed' THEN RAISE EXCEPTION 'FAIL: aviso repetido'; END IF;

  -- Reembolso parcial: conserva el curso y baja la comisión; repetido no suma dos veces.
  PERFORM public.refund_payment(p,500); r := public.refund_payment(p,500);
  SELECT * INTO v FROM public.payments WHERE id=p;
  IF r<>'completed' OR v.refunded_cents<>500 OR v.instructor_cents<>1050 OR v.platform_cents<>450 THEN RAISE EXCEPTION 'FAIL: reembolso parcial %', v; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.enrollments WHERE user_id=u AND course_id=c) THEN RAISE EXCEPTION 'FAIL: el reembolso parcial quitó el curso'; END IF;
  -- Reembolso total: quita el curso, y un aviso viejo de pago no lo devuelve.
  r := public.refund_payment(p,2000);
  IF r<>'refunded' OR EXISTS (SELECT 1 FROM public.enrollments WHERE user_id=u AND course_id=c) THEN RAISE EXCEPTION 'FAIL: reembolso total'; END IF;
  r := public.complete_payment(p,'CAP-1','USD',2000) || public.refund_payment(p,0);
  IF r<>'refundedrefunded' OR EXISTS (SELECT 1 FROM public.enrollments WHERE user_id=u AND course_id=c) THEN
    RAISE EXCEPTION 'FAIL: un aviso repetido devolvió el acceso'; END IF;

  -- Monto o moneda distintos: se rechaza y no se recupera repitiendo.
  INSERT INTO public.payments(id,tenant_id,course_id,user_id,provider_order_id,amount_cents) VALUES ('ae400000-0000-0000-0000-000000000003','ae100000-0000-0000-0000-000000000002',c,u,'PAGO-3',2000);
  r := public.complete_payment('ae400000-0000-0000-0000-000000000003','CAP-3','USD',100);
  r := r || public.complete_payment('ae400000-0000-0000-0000-000000000003','CAP-3','USD',2000);
  IF r<>'amountfailed' OR EXISTS (SELECT 1 FROM public.enrollments WHERE user_id=u AND course_id=c) THEN RAISE EXCEPTION 'FAIL: monto distinto'; END IF;

  -- Dos cobros del mismo curso: devolver uno conserva el acceso que da el otro.
  INSERT INTO public.payments(id,tenant_id,course_id,user_id,provider_order_id,amount_cents,status) VALUES
   ('ae400000-0000-0000-0000-000000000004','ae100000-0000-0000-0000-000000000002',c,u,'PAGO-4',2000,'cancelled'),
   ('ae400000-0000-0000-0000-000000000005','ae100000-0000-0000-0000-000000000002',c,u,'PAGO-5',2000,'created');
  PERFORM public.complete_payment('ae400000-0000-0000-0000-000000000004','CAP-4','USD',2000), public.complete_payment('ae400000-0000-0000-0000-000000000005','CAP-5','USD',2000);
  PERFORM public.refund_payment('ae400000-0000-0000-0000-000000000004',null);
  IF NOT EXISTS (SELECT 1 FROM public.enrollments WHERE user_id=u AND course_id=c) THEN RAISE EXCEPTION 'FAIL: devolver el cobro doble quitó el curso'; END IF;
  PERFORM public.refund_payment('ae400000-0000-0000-0000-000000000005',null);
  IF EXISTS (SELECT 1 FROM public.enrollments WHERE user_id=u AND course_id=c) THEN RAISE EXCEPTION 'FAIL: quedó acceso sin pago'; END IF;
END $test$;
RESET ROLE;

-- Si la inscripción falla, el pago tampoco queda como completado (se reintenta después).
CREATE FUNCTION pg_temp.falla() RETURNS trigger LANGUAGE plpgsql AS $$ begin raise exception 'inscripción caída'; end $$;
CREATE TRIGGER prueba_falla BEFORE INSERT ON public.enrollments FOR EACH ROW EXECUTE FUNCTION pg_temp.falla();
INSERT INTO public.payments(id,tenant_id,course_id,user_id,provider_order_id,amount_cents) VALUES
 ('ae400000-0000-0000-0000-000000000006','ae100000-0000-0000-0000-000000000002','ae300000-0000-0000-0000-000000000002','ae200000-0000-0000-0000-000000000001','PAGO-6',2000);
DO $test$
DECLARE fallo boolean := false;
BEGIN
  BEGIN PERFORM public.complete_payment('ae400000-0000-0000-0000-000000000006','CAP-6','USD',2000); EXCEPTION WHEN OTHERS THEN fallo := true; END;
  IF NOT fallo OR (SELECT status FROM public.payments WHERE provider_order_id='PAGO-6')<>'created' THEN RAISE EXCEPTION 'FAIL: pago completado sin inscripción'; END IF;
END $test$;
DROP TRIGGER prueba_falla ON public.enrollments;
DO $test$ BEGIN
  IF public.complete_payment('ae400000-0000-0000-0000-000000000006','CAP-6','USD',2000)<>'completed' THEN RAISE EXCEPTION 'FAIL: el reintento no completó el pago'; END IF;
END $test$;

-- El cupón se gasta una vez por pago (solo si cupones.sql está instalado).
DO $test$ BEGIN
  IF to_regclass('public.coupons') IS NULL THEN RETURN; END IF;
  EXECUTE $q$INSERT INTO public.coupons(id,tenant_id,code,percent_off) VALUES ('ae500000-0000-0000-0000-000000000001','ae100000-0000-0000-0000-000000000002','PAGO50',50)$q$;
  EXECUTE $q$INSERT INTO public.payments(id,tenant_id,course_id,user_id,provider_order_id,amount_cents,coupon_id) VALUES
    ('ae400000-0000-0000-0000-000000000007','ae100000-0000-0000-0000-000000000002','ae300000-0000-0000-0000-000000000002','ae200000-0000-0000-0000-000000000006','PAGO-7',1000,'ae500000-0000-0000-0000-000000000001')$q$;
  PERFORM public.complete_payment('ae400000-0000-0000-0000-000000000007','CAP-7','USD',1000);
  PERFORM public.complete_payment('ae400000-0000-0000-0000-000000000007','CAP-7','USD',1000);
  IF (SELECT (to_jsonb(c)->>'uses')::int FROM public.coupons c WHERE code='PAGO50')<>1 THEN RAISE EXCEPTION 'FAIL: usos del cupón'; END IF;
  IF NOT has_table_privilege('service_role','public.coupons','SELECT') THEN RAISE EXCEPTION 'FAIL: el servidor no puede validar cupones'; END IF;
END $test$;

-- ── Cursos internos: quién los ve ──
DO $test$
DECLARE r record; n int; q text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('anon','',1,'visitante'), ('authenticated','ae200000-0000-0000-0000-000000000006',1,'usuario ajeno'),
    ('authenticated','ae200000-0000-0000-0000-000000000001',1,'alumna de la academia'),
    ('authenticated','ae200000-0000-0000-0000-000000000002',3,'miembro'),
    ('authenticated','ae200000-0000-0000-0000-000000000004',2,'miembro de empresa con licencia')) v(rol,uid,esperado,caso) LOOP
    PERFORM set_config('request.jwt.claim.sub',r.uid,true), set_config('request.jwt.claims','{"aal":"aal1"}',true);
    EXECUTE format('SET LOCAL ROLE %I', r.rol);
    FOREACH q IN ARRAY ARRAY[
      $q$SELECT count(*) FROM public.courses WHERE slug LIKE 'pago-%'$q$,
      $q$SELECT count(*) FROM public.lessons WHERE course_id::text LIKE 'ae300000%'$q$,
      $q$SELECT count(*) FROM public.sections WHERE course_id::text LIKE 'ae300000%'$q$,
      $q$SELECT count(*) FROM unnest(ARRAY['ae300000-0000-0000-0000-000000000001','ae300000-0000-0000-0000-000000000002','ae300000-0000-0000-0000-000000000003']::uuid[]) x, public.course_syllabus(x)$q$] LOOP
      EXECUTE q INTO n;
      IF n <> r.esperado THEN RAISE EXCEPTION 'FAIL: % ve % en: %', r.caso, n, q; END IF;
    END LOOP;
    RESET ROLE;
  END LOOP;
END $test$;

-- ── Datos fiscales y de cobro ──
DO $test$
DECLARE rol text; q text; abierto boolean;
BEGIN
  FOREACH rol IN ARRAY ARRAY['anon','authenticated'] LOOP
    PERFORM set_config('request.jwt.claim.sub','',true), set_config('request.jwt.claims','{}',true);
    EXECUTE format('SET LOCAL ROLE %I', rol);
    PERFORM id, name, logo_url, active FROM public.tenants;
    PERFORM user_id, display_name, bio, review_note FROM public.instructors;
    FOREACH q IN ARRAY ARRAY['SELECT instructor_share FROM public.tenants','SELECT * FROM public.tenants','SELECT payout_email FROM public.instructors','SELECT * FROM public.instructors'] LOOP
      abierto := true;
      BEGIN EXECUTE q; EXCEPTION WHEN insufficient_privilege THEN abierto := false; END;
      IF abierto THEN RAISE EXCEPTION 'FAIL: % puede ejecutar %', rol, q; END IF;
    END LOOP;
    RESET ROLE;
  END LOOP;
  IF has_function_privilege('anon','public.tenant_private(uuid)','EXECUTE') OR has_function_privilege('authenticated','public.complete_payment(uuid,text,text,int)','EXECUTE')
     OR has_function_privilege('anon','public.refund_payment(uuid,int)','EXECUTE') OR has_function_privilege('authenticated','public.refund_payment(uuid,int)','EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: función reservada al alcance de todos'; END IF;
END $test$;
SET LOCAL ROLE authenticated;
DO $test$
DECLARE n int;
BEGIN
  -- El administrador ve lo de su empresa y nada más; un miembro, nada.
  PERFORM set_config('request.jwt.claim.sub','ae200000-0000-0000-0000-000000000003',true), set_config('request.jwt.claims','{"aal":"aal2"}',true);
  IF (SELECT count(*) FROM public.tenant_private())<>1 OR (SELECT count(*) FROM public.tenant_private('ae100000-0000-0000-0000-000000000002'))<>0 THEN RAISE EXCEPTION 'FAIL: tenant_private del administrador'; END IF;
  UPDATE public.tenants SET instructor_share=60 WHERE id='ae100000-0000-0000-0000-000000000001'; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>1 OR (SELECT instructor_share FROM public.tenant_private('ae100000-0000-0000-0000-000000000001'))<>60 THEN RAISE EXCEPTION 'FAIL: el administrador no puede cambiar su porcentaje'; END IF;
  PERFORM set_config('request.jwt.claim.sub','ae200000-0000-0000-0000-000000000002',true);
  IF (SELECT count(*) FROM public.tenant_private())<>0 THEN RAISE EXCEPTION 'FAIL: tenant_private de un alumno'; END IF;
  -- El instructor guarda y ve su propio correo de cobro.
  PERFORM set_config('request.jwt.claim.sub','ae200000-0000-0000-0000-000000000005',true);
  UPDATE public.instructors SET payout_email='nuevo@example.invalid' WHERE user_id=auth.uid() AND tenant_id='ae100000-0000-0000-0000-000000000002'; GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>1 OR (SELECT payout_email FROM public.instructor_balances('ae100000-0000-0000-0000-000000000002')) IS DISTINCT FROM 'nuevo@example.invalid' THEN RAISE EXCEPTION 'FAIL: correo de cobro del instructor'; END IF;
END $test$;
RESET ROLE;
-- Quién emitió el certificado: solo con un código válido de esa empresa.
INSERT INTO public.certificates(code,tenant_id,first_name,last_name,course_title,modality,issued_at,expires_at) VALUES ('PAGO-CERT','ae100000-0000-0000-0000-000000000001','Ana','Prueba','Interno','teorico',current_date,current_date+365);
SET LOCAL ROLE anon;
DO $test$ BEGIN
  IF (SELECT count(*) FROM public.certificate_issuer('PAGO-CERT','ae100000-0000-0000-0000-000000000001'))<>1
     OR (SELECT count(*) FROM public.certificate_issuer('OTRO','ae100000-0000-0000-0000-000000000001'))<>0
     OR (SELECT count(*) FROM public.certificate_issuer('PAGO-CERT','ae100000-0000-0000-0000-000000000002'))<>0 THEN RAISE EXCEPTION 'FAIL: emisor del certificado'; END IF;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'OK: pagos, cursos internos y datos reservados' AS resultado;
