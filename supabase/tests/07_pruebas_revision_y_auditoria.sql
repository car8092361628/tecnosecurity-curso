-- SOLO base de pruebas con el esquema completo y 06_revision_auditoria_y_archivos.sql aplicado.
-- Revisión de cursos que cambian, registro de auditoría y plazo de documentos. Todo queda dentro de ROLLBACK.
BEGIN;
SELECT set_config('request.jwt.claims','{"aal":"aal2"}',true);
INSERT INTO public.tenants(id,slug,name,open_signup) VALUES
 ('af100000-0000-0000-0000-000000000001','rev-academia','Academia de prueba',true),
 ('af100000-0000-0000-0000-000000000002','rev-otra','Otra empresa',false);
INSERT INTO auth.users(id,email,raw_user_meta_data) SELECT ('af200000-0000-0000-0000-00000000000'||n)::uuid, 'rev-'||n||'@example.invalid', '{}' FROM generate_series(1,5) n;
-- 1 instructor, 2 alumna inscrita, 3 administra la academia, 4 alumno nuevo, 5 administra la otra empresa
INSERT INTO public.memberships(user_id,tenant_id,role) VALUES
 ('af200000-0000-0000-0000-000000000001','af100000-0000-0000-0000-000000000001','instructor'),
 ('af200000-0000-0000-0000-000000000002','af100000-0000-0000-0000-000000000001','student'),
 ('af200000-0000-0000-0000-000000000003','af100000-0000-0000-0000-000000000001','admin'),
 ('af200000-0000-0000-0000-000000000004','af100000-0000-0000-0000-000000000001','student'),
 ('af200000-0000-0000-0000-000000000005','af100000-0000-0000-0000-000000000002','admin');
INSERT INTO public.instructors(user_id,tenant_id,slug,display_name,status) VALUES
 ('af200000-0000-0000-0000-000000000001','af100000-0000-0000-0000-000000000001','rev-instructor','Instructor','approved');
INSERT INTO public.courses(id,tenant_id,slug,title,published,review_status,price_cents,instructor_id) VALUES
 ('af300000-0000-0000-0000-000000000001','af100000-0000-0000-0000-000000000001','rev-curso','Curso aprobado',true,'approved',0,'af200000-0000-0000-0000-000000000001');
INSERT INTO public.lessons(id,course_id,title,position,kind,content) VALUES
 ('af400000-0000-0000-0000-000000000001','af300000-0000-0000-0000-000000000001','Lección',1,'texto','Original'),
 ('af400000-0000-0000-0000-000000000002','af300000-0000-0000-0000-000000000001','En vivo',2,'en_vivo','');
INSERT INTO public.exams(id,course_id,published) VALUES ('af500000-0000-0000-0000-000000000001','af300000-0000-0000-0000-000000000001',true);
INSERT INTO public.exam_questions(id,exam_id,prompt,options,correct_index) VALUES
 ('af600000-0000-0000-0000-000000000001','af500000-0000-0000-0000-000000000001','¿?','["Sí","No"]',0);
INSERT INTO public.enrollments(user_id,course_id,tenant_id) VALUES
 ('af200000-0000-0000-0000-000000000002','af300000-0000-0000-0000-000000000001','af100000-0000-0000-0000-000000000001');

-- ── Revisión ──
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','af200000-0000-0000-0000-000000000001',true);
DO $test$
DECLARE c uuid := 'af300000-0000-0000-0000-000000000001'; s text;
BEGIN
  -- Lo que no cambia el contenido no interrumpe la venta.
  UPDATE public.courses SET sequential = true WHERE id = c;
  UPDATE public.lessons SET position = 5 WHERE id = 'af400000-0000-0000-0000-000000000001';
  UPDATE public.lessons SET live_at = now(), video_url = 'https://example.invalid/sala' WHERE id = 'af400000-0000-0000-0000-000000000002';
  SELECT review_status INTO s FROM public.courses WHERE id = c;
  IF s <> 'approved' THEN RAISE EXCEPTION 'FAIL: un cambio de orden o fecha pidió revisión'; END IF;
  -- El precio sí, y el instructor no puede volver a aprobarse.
  UPDATE public.courses SET price_cents = 9900 WHERE id = c;
  SELECT review_status INTO s FROM public.courses WHERE id = c;
  IF s <> 'review' THEN RAISE EXCEPTION 'FAIL: cambió el precio sin revisión'; END IF;
  BEGIN
    UPDATE public.courses SET review_status = 'approved' WHERE id = c;
    RAISE EXCEPTION 'FAIL: el instructor se aprobó a sí mismo';
  EXCEPTION WHEN raise_exception THEN IF sqlerrm LIKE 'FAIL%' THEN RAISE; END IF; END;
END $test$;

-- El público y un alumno nuevo dejan de verlo; la alumna inscrita sigue estudiando.
SELECT set_config('request.jwt.claim.sub','af200000-0000-0000-0000-000000000004',true);
DO $test$ BEGIN
  IF EXISTS (SELECT 1 FROM public.courses WHERE slug = 'rev-curso') THEN RAISE EXCEPTION 'FAIL: se ofrece un curso sin revisar'; END IF;
  BEGIN
    INSERT INTO public.enrollments(user_id,course_id,tenant_id) VALUES (auth.uid(),'af300000-0000-0000-0000-000000000001','af100000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'FAIL: inscripción en un curso en revisión';
  EXCEPTION WHEN raise_exception OR insufficient_privilege THEN IF sqlerrm LIKE 'FAIL%' THEN RAISE; END IF; END;
END $test$;
SELECT set_config('request.jwt.claim.sub','af200000-0000-0000-0000-000000000002',true);
DO $test$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.courses WHERE slug = 'rev-curso')
     OR (SELECT count(*) FROM public.lessons WHERE course_id = 'af300000-0000-0000-0000-000000000001') <> 2 THEN
    RAISE EXCEPTION 'FAIL: la alumna inscrita perdió el curso';
  END IF;
  IF public.start_exam_attempt('af500000-0000-0000-0000-000000000001') IS NULL THEN RAISE EXCEPTION 'FAIL: examen'; END IF;
EXCEPTION WHEN raise_exception THEN IF sqlerrm NOT LIKE 'Primero completa%' THEN RAISE; END IF;
END $test$;
RESET ROLE; SET LOCAL ROLE anon; SELECT set_config('request.jwt.claim.sub','',true);
DO $test$ BEGIN
  IF EXISTS (SELECT 1 FROM public.courses WHERE slug = 'rev-curso') THEN RAISE EXCEPTION 'FAIL: visible para el público'; END IF;
END $test$;

-- El administrador lo aprueba y vuelve a ofrecerse. Sus propios cambios no piden revisión.
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','af200000-0000-0000-0000-000000000003',true);
UPDATE public.courses SET review_status = 'approved', published = true WHERE slug = 'rev-curso';
UPDATE public.courses SET price_cents = 0 WHERE slug = 'rev-curso';
UPDATE public.lessons SET content = 'Corregido por el administrador' WHERE id = 'af400000-0000-0000-0000-000000000001';
SELECT set_config('request.jwt.claim.sub','af200000-0000-0000-0000-000000000004',true);
DO $test$ BEGIN
  IF (SELECT review_status FROM public.courses WHERE slug = 'rev-curso') IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'FAIL: aprobado y no visible'; END IF;
  INSERT INTO public.enrollments(user_id,course_id,tenant_id) VALUES (auth.uid(),'af300000-0000-0000-0000-000000000001','af100000-0000-0000-0000-000000000001');
END $test$;

-- Cada parte del contenido lo devuelve a revisión.
RESET ROLE;
DO $test$
DECLARE q text; s text;
BEGIN
  FOREACH q IN ARRAY ARRAY[
    $q$UPDATE public.lessons SET content = 'Otro texto' WHERE id = 'af400000-0000-0000-0000-000000000001'$q$,
    $q$INSERT INTO public.lessons(course_id,title,position) VALUES ('af300000-0000-0000-0000-000000000001','Nueva',9)$q$,
    $q$DELETE FROM public.lessons WHERE title = 'Nueva' AND course_id = 'af300000-0000-0000-0000-000000000001'$q$,
    $q$INSERT INTO public.sections(course_id,title,position) VALUES ('af300000-0000-0000-0000-000000000001','Sección',1)$q$,
    $q$UPDATE public.exams SET pass_score = 1 WHERE id = 'af500000-0000-0000-0000-000000000001'$q$,
    $q$UPDATE public.exam_questions SET correct_index = 1 WHERE id = 'af600000-0000-0000-0000-000000000001'$q$,
    $q$UPDATE public.courses SET summary = 'Otro resumen' WHERE slug = 'rev-curso'$q$] LOOP
    PERFORM set_config('request.jwt.claim.sub','',true);
    UPDATE public.courses SET review_status = 'approved' WHERE slug = 'rev-curso';
    PERFORM set_config('request.jwt.claim.sub','af200000-0000-0000-0000-000000000001',true);
    SET LOCAL ROLE authenticated;
    EXECUTE q;
    RESET ROLE;
    SELECT review_status INTO s FROM public.courses WHERE slug = 'rev-curso';
    IF s <> 'review' THEN RAISE EXCEPTION 'FAIL: no pidió revisión: %', q; END IF;
  END LOOP;
END $test$;

-- ── Auditoría ──
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','af200000-0000-0000-0000-000000000003',true);
UPDATE public.tenants SET name = 'Academia renombrada' WHERE slug = 'rev-academia';
INSERT INTO public.certificates(code,user_id,first_name,last_name,course_title,modality,hours,tenant_id)
 VALUES ('REV-PRUEBA-1','af200000-0000-0000-0000-000000000002','Nombre','Reservado','Curso','teorico',4,'af100000-0000-0000-0000-000000000001');
UPDATE public.certificates SET revoked = true WHERE code = 'REV-PRUEBA-1';
DO $test$
DECLARE v jsonb; q text;
BEGIN
  SELECT changes INTO v FROM public.audit_log WHERE entity = 'certificates' AND action = 'update' AND actor = auth.uid();
  IF v IS DISTINCT FROM '{"revoked":[false,true]}'::jsonb THEN RAISE EXCEPTION 'FAIL: anulación sin registrar %', v; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity = 'tenants' AND changes ? 'name' AND actor = auth.uid()) THEN RAISE EXCEPTION 'FAIL: empresa sin registrar'; END IF;
  IF EXISTS (SELECT 1 FROM public.audit_log WHERE changes::text LIKE '%Reservado%') THEN RAISE EXCEPTION 'FAIL: guarda datos personales'; END IF;
  IF EXISTS (SELECT 1 FROM public.audit_log WHERE entity = 'courses' AND changes ? 'price_cents') IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: precio sin registrar'; END IF;
  FOREACH q IN ARRAY ARRAY['UPDATE public.audit_log SET actor = null','DELETE FROM public.audit_log','TRUNCATE public.audit_log',
    $q$INSERT INTO public.audit_log(entity,action) VALUES ('x','insert')$q$] LOOP
    BEGIN EXECUTE q; RAISE EXCEPTION 'FAIL: % ', q; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $test$;
-- El administrador de otra empresa y un alumno no ven nada de esta.
SELECT set_config('request.jwt.claim.sub','af200000-0000-0000-0000-000000000005',true);
DO $test$ BEGIN
  IF EXISTS (SELECT 1 FROM public.audit_log WHERE tenant_id IS DISTINCT FROM 'af100000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'FAIL: auditoría de otra empresa'; END IF;
END $test$;
SELECT set_config('request.jwt.claim.sub','af200000-0000-0000-0000-000000000002',true);
DO $test$ BEGIN
  IF EXISTS (SELECT 1 FROM public.audit_log) THEN RAISE EXCEPTION 'FAIL: un alumno lee la auditoría'; END IF;
END $test$;
-- Ni el servidor (service_role) ni el dueño de la tabla borran por error.
RESET ROLE;
DO $test$ BEGIN
  BEGIN DELETE FROM public.audit_log; RAISE EXCEPTION 'FAIL: borrado';
  EXCEPTION WHEN raise_exception THEN IF sqlerrm LIKE 'FAIL%' THEN RAISE; END IF; END;
  IF has_table_privilege('service_role','public.audit_log','INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('anon','public.audit_log','SELECT') THEN
    RAISE EXCEPTION 'FAIL: permisos de auditoría'; END IF;
END $test$;

-- ── Plazo de documentos ──
SELECT set_config('request.jwt.claim.sub','',true);
ALTER TABLE public.applications DISABLE TRIGGER USER;
INSERT INTO public.applications(id,user_id,kind,status,created_at,updated_at,approved_at,reviewed_at) VALUES
 ('af700000-0000-0000-0000-000000000001','af200000-0000-0000-0000-000000000001','instructor','rejected',now()-interval '200 days',now()-interval '91 days',null,now()-interval '91 days'),
 ('af700000-0000-0000-0000-000000000002','af200000-0000-0000-0000-000000000002','instructor','rejected',now()-interval '200 days',now()-interval '10 days',null,now()-interval '10 days'),
 ('af700000-0000-0000-0000-000000000003','af200000-0000-0000-0000-000000000003','instructor','approved',now()-interval '500 days',now()-interval '400 days',now()-interval '400 days',now()-interval '400 days'),
 ('af700000-0000-0000-0000-000000000004','af200000-0000-0000-0000-000000000004','instructor','submitted',now()-interval '500 days',now()-interval '400 days',null,null);
ALTER TABLE public.applications ENABLE TRIGGER USER;
INSERT INTO public.application_files(application_id,kind,path,created_at)
 SELECT ('af700000-0000-0000-0000-00000000000'||n)::uuid,'id_document','af700000/'||n||'.pdf',now()-interval '300 days'-interval '100 days' FROM generate_series(1,4) n;
INSERT INTO storage.objects(bucket_id,name,created_at) VALUES
 ('application-files','af700000/huerfano.pdf',now()-interval '8 days'),
 ('application-files','af700000/reciente.pdf',now()),
 ('application-files','af700000/1.pdf',now()-interval '400 days');
SET LOCAL ROLE service_role;
DO $test$
DECLARE v text[];
BEGIN
  SELECT array_agg(path ORDER BY path) INTO v FROM public.expired_documents(90,365,1000) WHERE path LIKE 'af700000/%';
  IF v IS DISTINCT FROM ARRAY['af700000/1.pdf','af700000/3.pdf','af700000/huerfano.pdf'] THEN RAISE EXCEPTION 'FAIL: vencidos %', v; END IF;
  -- Sin borrar antes el archivo no se pierde su registro.
  IF public.forget_documents(v) <> 1 THEN RAISE EXCEPTION 'FAIL: registro borrado con su archivo todavía guardado'; END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
  IF has_function_privilege('authenticated','public.expired_documents(int,int,int)','EXECUTE') OR has_function_privilege('anon','public.forget_documents(text[])','EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: funciones de documentos abiertas'; END IF;
END $test$;
SELECT 'OK: revisión, auditoría y documentos' AS resultado;
ROLLBACK;
