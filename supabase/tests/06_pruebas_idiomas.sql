-- SOLO base de pruebas desechable con el esquema completo e idiomas-cursos.sql aplicado.
-- Quién ve y edita las traducciones de un curso. Todo queda dentro de ROLLBACK.
BEGIN;
-- Sesiones con segundo factor (04_correo_verificado_y_mfa.sql lo exige para gestionar).
SELECT set_config('request.jwt.claims','{"aal":"aal2"}',true);
INSERT INTO public.tenants(id,slug,name,open_signup) VALUES
 ('ad100000-0000-0000-0000-000000000001','idi-uno','Uno',true),('ad100000-0000-0000-0000-000000000002','idi-dos','Dos',true);
INSERT INTO auth.users(id,email) VALUES
 ('ad200000-0000-0000-0000-000000000001','idi-admin@example.invalid'),
 ('ad200000-0000-0000-0000-000000000002','idi-inscrito@example.invalid'),
 ('ad200000-0000-0000-0000-000000000003','idi-otro@example.invalid'),
 ('ad200000-0000-0000-0000-000000000004','idi-admin2@example.invalid');
INSERT INTO public.memberships(user_id,tenant_id,role) VALUES
 ('ad200000-0000-0000-0000-000000000001','ad100000-0000-0000-0000-000000000001','admin'),
 ('ad200000-0000-0000-0000-000000000002','ad100000-0000-0000-0000-000000000001','student'),
 ('ad200000-0000-0000-0000-000000000003','ad100000-0000-0000-0000-000000000001','student'),
 ('ad200000-0000-0000-0000-000000000004','ad100000-0000-0000-0000-000000000002','admin');
INSERT INTO public.courses(id,tenant_id,slug,title,published) VALUES
 ('ad300000-0000-0000-0000-000000000001','ad100000-0000-0000-0000-000000000001','idi-curso','Curso',true),
 ('ad300000-0000-0000-0000-000000000002','ad100000-0000-0000-0000-000000000002','idi-ajeno','Ajeno',true);
INSERT INTO public.lessons(id,course_id,title,content,position) VALUES
 ('ad400000-0000-0000-0000-000000000001','ad300000-0000-0000-0000-000000000001','Lección','Texto',1),
 ('ad400000-0000-0000-0000-000000000002','ad300000-0000-0000-0000-000000000002','Ajena','Texto',1);
INSERT INTO public.exams(id,course_id,title,published,requires_lessons) VALUES
 ('ad500000-0000-0000-0000-000000000001','ad300000-0000-0000-0000-000000000001','Examen',true,false);
INSERT INTO public.exam_questions(id,exam_id,position,prompt,options,correct_index) VALUES
 ('ad600000-0000-0000-0000-000000000001','ad500000-0000-0000-0000-000000000001',1,'¿Uno?','["sí","no"]',0),
 ('ad600000-0000-0000-0000-000000000002','ad500000-0000-0000-0000-000000000001',2,'¿Dos?','["sí","no"]',1);
INSERT INTO public.enrollments(user_id,course_id,tenant_id) VALUES
 ('ad200000-0000-0000-0000-000000000002','ad300000-0000-0000-0000-000000000001','ad100000-0000-0000-0000-000000000001');

-- El administrador traduce su curso, pero no puede mezclar textos de otro ni tocar otro curso.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','ad200000-0000-0000-0000-000000000001',true);
INSERT INTO public.course_translations(course_id,lang) VALUES ('ad300000-0000-0000-0000-000000000001','en');
INSERT INTO public.course_translation_items(course_id,lang,kind,item_id,source,data,reviewed) VALUES
 ('ad300000-0000-0000-0000-000000000001','en','course','ad300000-0000-0000-0000-000000000001','{"title":"Curso"}','{"title":"Course"}',true),
 ('ad300000-0000-0000-0000-000000000001','en','lesson','ad400000-0000-0000-0000-000000000001','{"title":"Lección"}','{"title":"Lesson"}',false),
 ('ad300000-0000-0000-0000-000000000001','en','content','ad400000-0000-0000-0000-000000000001','{"text":"Texto"}','{"text":"Text"}',true),
 ('ad300000-0000-0000-0000-000000000001','en','question','ad600000-0000-0000-0000-000000000001','{"prompt":"¿Uno?","options":["sí","no"]}','{"prompt":"One?","options":["yes","no"]}',true),
 ('ad300000-0000-0000-0000-000000000001','en','question','ad600000-0000-0000-0000-000000000002','{"prompt":"¿Dos?","options":["sí","no"]}','{"prompt":"Two?","options":["yes","no"]}',true);
DO $test$
DECLARE denied boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.course_translation_items(course_id,lang,kind,item_id,source,data)
    VALUES ('ad300000-0000-0000-0000-000000000001','en','content','ad400000-0000-0000-0000-000000000002','{}','{}');
  EXCEPTION WHEN raise_exception THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: aceptó una lección de otro curso'; END IF;
  denied := false;
  BEGIN
    INSERT INTO public.course_translations(course_id,lang) VALUES ('ad300000-0000-0000-0000-000000000002','en');
  EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: tradujo un curso ajeno'; END IF;
END
$test$;

-- Sin publicar: el alumno no ve nada.
SELECT set_config('request.jwt.claim.sub','ad200000-0000-0000-0000-000000000002',true);
DO $test$
BEGIN
  IF EXISTS (SELECT 1 FROM public.course_translation_items) OR EXISTS (SELECT 1 FROM public.course_translations) THEN
    RAISE EXCEPTION 'FAIL: el alumno ve un idioma sin publicar';
  END IF;
  UPDATE public.course_translations SET published = true;
  DELETE FROM public.course_translation_items;
END
$test$;
RESET ROLE;
DO $test$
BEGIN
  IF (SELECT count(*) FROM public.course_translation_items) <> 5 OR EXISTS (SELECT 1 FROM public.course_translations WHERE published) THEN
    RAISE EXCEPTION 'FAIL: el alumno modificó traducciones';
  END IF;
END
$test$;
UPDATE public.course_translations SET published = true;
-- El original de la segunda pregunta cambia después de traducirla.
UPDATE public.exam_questions SET options = '["no","sí"]' WHERE id = 'ad600000-0000-0000-0000-000000000002';

SET LOCAL ROLE authenticated;
DO $test$
DECLARE v_attempt uuid;
BEGIN
  IF (SELECT count(*) FROM public.course_translation_items) <> 2 THEN
    RAISE EXCEPTION 'FAIL: el inscrito debe ver ficha y contenido (revisados) y nada más';
  END IF;
  v_attempt := public.start_exam_attempt('ad500000-0000-0000-0000-000000000001');
  IF (SELECT array_agg(prompt) FROM public.exam_attempt_translations(v_attempt,'en')) IS DISTINCT FROM ARRAY['One?'] THEN
    RAISE EXCEPTION 'FAIL: solo debe llegar la pregunta cuyo original no cambió';
  END IF;
  IF EXISTS (SELECT 1 FROM public.exam_attempt_translations(v_attempt,'fr')) THEN RAISE EXCEPTION 'FAIL: idioma inexistente'; END IF;
  PERFORM set_config('test.attempt', v_attempt::text, true);
  IF public.reserve_ai_translation('ad300000-0000-0000-0000-000000000001','en',10) THEN RAISE EXCEPTION 'FAIL: un alumno usó la IA'; END IF;
END
$test$;

-- Sin inscripción: ve la ficha, no el contenido ni las preguntas del intento de otro.
SELECT set_config('request.jwt.claim.sub','ad200000-0000-0000-0000-000000000003',true);
DO $test$
BEGIN
  IF (SELECT array_agg(kind) FROM public.course_translation_items) IS DISTINCT FROM ARRAY['course'] THEN
    RAISE EXCEPTION 'FAIL: sin inscripción solo se ve la ficha';
  END IF;
  IF EXISTS (SELECT 1 FROM public.exam_attempt_translations(current_setting('test.attempt')::uuid,'en')) THEN
    RAISE EXCEPTION 'FAIL: vio preguntas del intento de otro';
  END IF;
END
$test$;

-- El administrador de otra empresa ve solo lo público y no edita.
SELECT set_config('request.jwt.claim.sub','ad200000-0000-0000-0000-000000000004',true);
DO $test$
BEGIN
  IF (SELECT count(*) FROM public.course_translation_items) <> 1 THEN RAISE EXCEPTION 'FAIL: otra empresa ve textos privados'; END IF;
END
$test$;

-- Límite diario de IA.
SELECT set_config('request.jwt.claim.sub','ad200000-0000-0000-0000-000000000001',true);
DO $test$
BEGIN
  IF NOT public.reserve_ai_translation('ad300000-0000-0000-0000-000000000001','en',299000) THEN RAISE EXCEPTION 'FAIL: no dejó usar la IA'; END IF;
  IF public.reserve_ai_translation('ad300000-0000-0000-0000-000000000001','en',2000) THEN RAISE EXCEPTION 'FAIL: pasó el límite diario'; END IF;
END
$test$;
RESET ROLE;

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub','',true);
DO $test$
BEGIN
  IF (SELECT array_agg(kind) FROM public.course_translation_items) IS DISTINCT FROM ARRAY['course'] THEN
    RAISE EXCEPTION 'FAIL: el visitante solo debe ver la ficha';
  END IF;
END
$test$;
RESET ROLE;

-- Si las reglas de courses ocultan un curso a un visitante, sus traducciones también se ocultan.
DROP POLICY "cursos publicados" ON public.courses;
CREATE POLICY "cursos publicados" ON public.courses FOR SELECT USING (false);
SET LOCAL ROLE anon;
DO $test$
BEGIN
  IF EXISTS (SELECT 1 FROM public.course_translation_items) OR EXISTS (SELECT 1 FROM public.course_translations) THEN
    RAISE EXCEPTION 'FAIL: se ven traducciones de un curso oculto';
  END IF;
END
$test$;
RESET ROLE;
ROLLBACK;
SELECT 'OK: idiomas de los cursos' AS resultado;
