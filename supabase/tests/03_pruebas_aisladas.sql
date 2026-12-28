-- SOLO base de pruebas desechable con el esquema completo y fases 1A/1B aplicadas.
-- Prueba roles reales (no usa datos de clientes). Todo queda dentro de ROLLBACK.
BEGIN;
-- Sesiones con segundo factor (04_correo_verificado_y_mfa.sql lo exige para gestionar).
SELECT set_config('request.jwt.claims','{"aal":"aal2"}',true);

DO $test$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.oid, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p') LOOP
    IF has_table_privilege('anon',r.oid,'TRUNCATE,REFERENCES,TRIGGER')
       OR has_table_privilege('authenticated',r.oid,'TRUNCATE,REFERENCES,TRIGGER') THEN
       RAISE EXCEPTION 'Privilegios excesivos: %',r.relname;
    END IF;
    IF current_setting('server_version_num')::int >= 170000 THEN
      IF has_table_privilege('anon',r.oid,'MAINTAIN') OR has_table_privilege('authenticated',r.oid,'MAINTAIN') THEN
        RAISE EXCEPTION 'MAINTAIN excesivo: %',r.relname;
      END IF;
    END IF;
  END LOOP;
  FOR r IN SELECT p.oid,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prorettype='trigger'::regtype LOOP
    IF has_function_privilege('anon',r.oid,'EXECUTE') OR has_function_privilege('authenticated',r.oid,'EXECUTE') THEN
      RAISE EXCEPTION 'Trigger ejecutable desde rol cliente: %',r.proname;
    END IF;
  END LOOP;
  IF has_function_privilege('anon','public.start_exam_attempt(uuid)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.start_exam_attempt(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'ACL RPC de examen no esperada';
  END IF;
END
$test$;

INSERT INTO public.tenants(id,slug,name) VALUES
 ('ab100000-0000-0000-0000-000000000001','hardening-test-a','Prueba A'),
 ('ab100000-0000-0000-0000-000000000002','hardening-test-b','Prueba B');
INSERT INTO auth.users(id,email) VALUES
 ('ab200000-0000-0000-0000-000000000001','hardening-a@example.invalid'),
 ('ab200000-0000-0000-0000-000000000002','hardening-b@example.invalid'),
 ('ab200000-0000-0000-0000-000000000003','hardening-c@example.invalid');
INSERT INTO public.memberships(user_id,tenant_id) VALUES
 ('ab200000-0000-0000-0000-000000000001','ab100000-0000-0000-0000-000000000001'),
 ('ab200000-0000-0000-0000-000000000002','ab100000-0000-0000-0000-000000000002'),
 ('ab200000-0000-0000-0000-000000000003','ab100000-0000-0000-0000-000000000002');
INSERT INTO public.courses(id,tenant_id,slug,title,published,price_cents) VALUES
 ('ab300000-0000-0000-0000-000000000001','ab100000-0000-0000-0000-000000000001','hardening-pago','Curso de pago',true,5000),
 ('ab300000-0000-0000-0000-000000000002','ab100000-0000-0000-0000-000000000001','hardening-gratis','Curso gratis',true,0);
INSERT INTO public.lessons(id,course_id,title,is_preview) VALUES
 ('ab400000-0000-0000-0000-000000000001','ab300000-0000-0000-0000-000000000001','Lección de pago',true),
 ('ab400000-0000-0000-0000-000000000002','ab300000-0000-0000-0000-000000000002','Lección gratis',false);
INSERT INTO public.exams(id,course_id,published,requires_lessons,max_attempts) VALUES
 ('ab500000-0000-0000-0000-000000000001','ab300000-0000-0000-0000-000000000001',true,false,1),
 ('ab500000-0000-0000-0000-000000000002','ab300000-0000-0000-0000-000000000002',true,true,1);
INSERT INTO public.exam_questions(id,exam_id,prompt,options,correct_index) VALUES
 ('ab600000-0000-0000-0000-000000000001','ab500000-0000-0000-0000-000000000001','¿Pregunta?','["Sí","No"]',0),
 ('ab600000-0000-0000-0000-000000000002','ab500000-0000-0000-0000-000000000002','¿Pregunta?','["Sí","No"]',0);
INSERT INTO public.course_licenses(tenant_id,course_id,seats) VALUES
 ('ab100000-0000-0000-0000-000000000002','ab300000-0000-0000-0000-000000000001',1);

-- Alumno A: ser miembro de una empresa no confiere autorización de un curso de pago.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','ab200000-0000-0000-0000-000000000001',true);
DO $test$
DECLARE denied boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.enrollments(user_id,course_id,tenant_id) VALUES
    (auth.uid(),'ab300000-0000-0000-0000-000000000001','ab100000-0000-0000-0000-000000000001');
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: inscripción directa a curso de pago'; END IF;
  denied := false;
  BEGIN
    INSERT INTO public.progress(user_id,lesson_id) VALUES (auth.uid(),'ab400000-0000-0000-0000-000000000001');
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: progreso de vista previa sin inscripción'; END IF;
  denied := false;
  BEGIN
    PERFORM public.start_exam_attempt('ab500000-0000-0000-0000-000000000001');
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Inscripción válida requerida' THEN RAISE; END IF;
    denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: examen sin inscripción'; END IF;
END
$test$;

-- Camino legítimo: inscripción gratis, progreso, intento repetido idempotente, certificado.
INSERT INTO public.enrollments(user_id,course_id,tenant_id) VALUES
 (auth.uid(),'ab300000-0000-0000-0000-000000000002','ab100000-0000-0000-0000-000000000001');
INSERT INTO public.progress(user_id,lesson_id) VALUES (auth.uid(),'ab400000-0000-0000-0000-000000000002');
DO $test$
DECLARE a uuid; a2 uuid; r record;
BEGIN
  IF NOT public.is_enrolled('ab300000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'FAIL: inscripción gratuita'; END IF;
  a := public.start_exam_attempt('ab500000-0000-0000-0000-000000000002');
  a2 := public.start_exam_attempt('ab500000-0000-0000-0000-000000000002');
  IF a IS NULL OR a IS DISTINCT FROM a2 THEN RAISE EXCEPTION 'FAIL: reanudación'; END IF;
  IF (SELECT count(*) FROM public.exam_attempt_questions(a)) <> 1 THEN RAISE EXCEPTION 'FAIL: preguntas'; END IF;
  SELECT * INTO r FROM public.submit_exam_attempt(a,'{"ab600000-0000-0000-0000-000000000002":0}'::jsonb);
  IF r.passed IS NOT TRUE OR r.score <> 100 OR r.certificate_code IS NULL THEN RAISE EXCEPTION 'FAIL: certificado legítimo'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.certificates c WHERE c.user_id=auth.uid() AND c.code=r.certificate_code) THEN RAISE EXCEPTION 'FAIL: certificado no visible'; END IF;
END
$test$;

-- Alumno B: curso de pago autorizado por licencia empresarial, cupo disponible.
SELECT set_config('request.jwt.claim.sub','ab200000-0000-0000-0000-000000000002',true);
INSERT INTO public.enrollments(user_id,course_id,tenant_id) VALUES
 (auth.uid(),'ab300000-0000-0000-0000-000000000001','ab100000-0000-0000-0000-000000000002');
SELECT set_config('app.hardening_attempt',public.start_exam_attempt('ab500000-0000-0000-0000-000000000001')::text,true);

-- Alumno C: no puede leer las preguntas del intento de B ni ocupar el segundo cupo.
SELECT set_config('request.jwt.claim.sub','ab200000-0000-0000-0000-000000000003',true);
DO $test$
DECLARE denied boolean := false;
BEGIN
  IF EXISTS (SELECT 1 FROM public.exam_attempt_questions(current_setting('app.hardening_attempt')::uuid)) THEN
    RAISE EXCEPTION 'FAIL: preguntas de otro alumno';
  END IF;
  BEGIN
    INSERT INTO public.enrollments(user_id,course_id,tenant_id) VALUES
    (auth.uid(),'ab300000-0000-0000-0000-000000000001','ab100000-0000-0000-0000-000000000002');
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'No quedan cupos para este curso en la empresa' THEN RAISE; END IF;
    denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: límite de cupos'; END IF;
END
$test$;

-- Suspensión: B pierde acceso aun si conserva una inscripción y un intento abierto.
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','',true);
UPDATE public.tenants SET active=false WHERE id='ab100000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','ab200000-0000-0000-0000-000000000002',true);
DO $test$
DECLARE denied boolean := false;
BEGIN
  IF public.is_enrolled('ab300000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'FAIL: empresa suspendida'; END IF;
  IF EXISTS(SELECT 1 FROM public.exam_attempt_questions(current_setting('app.hardening_attempt')::uuid)) THEN RAISE EXCEPTION 'FAIL: preguntas tras suspensión'; END IF;
  BEGIN
    PERFORM public.submit_exam_attempt(current_setting('app.hardening_attempt')::uuid,'{"ab600000-0000-0000-0000-000000000001":0}'::jsonb);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Inscripción válida requerida' THEN RAISE; END IF;
    denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: certificado tras suspensión'; END IF;
END
$test$;
RESET ROLE;
ROLLBACK;
SELECT 'OK: pruebas de permisos y flujo de alumno' AS resultado;
