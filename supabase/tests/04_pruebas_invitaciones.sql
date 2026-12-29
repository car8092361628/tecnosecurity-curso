-- SOLO base de pruebas desechable con el esquema completo y 03_invitaciones_y_permisos.sql aplicado.
-- Empresas solo por invitación, funciones privilegiadas y archivos. Todo queda dentro de ROLLBACK.
BEGIN;
-- Sesiones con segundo factor (04_correo_verificado_y_mfa.sql lo exige para gestionar).
SELECT set_config('request.jwt.claims','{"aal":"aal2"}',true);

-- Permisos de funciones para visitantes sin sesión (anon).
DO $test$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.import_members(uuid, jsonb)','public.instructor_balances(uuid)',
    'public.tenant_report(uuid)','public.shares_tenant_as_admin(uuid)','public.can_view_application(uuid)',
    'public.can_edit_application(uuid)','public.setting_bool(text)','public.join_tenant(uuid)',
    'public.my_invitations()','public.accept_invitation(uuid)','public.application_owner(uuid)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION 'FAIL: anon puede ejecutar %', f; END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.application_owner(uuid)','public.application_problems_academic(uuid)',
    'public.application_problems_extra(uuid)'] LOOP
    IF has_function_privilege('authenticated', f, 'EXECUTE') THEN RAISE EXCEPTION 'FAIL: función interna expuesta %', f; END IF;
  END LOOP;
  -- Las páginas públicas siguen funcionando.
  FOREACH f IN ARRAY ARRAY['public.verify_certificate(text, uuid)','public.track_view(uuid, text, text, text, text)',
    'public.course_stats(uuid)','public.course_syllabus(uuid)','public.public_academic_records(uuid)',
    'public.is_tenant_admin(uuid)','public.course_published(uuid)','public.can_edit_course(uuid)'] LOOP
    IF NOT has_function_privilege('anon', f, 'EXECUTE') THEN RAISE EXCEPTION 'FAIL: anon perdió %', f; END IF;
  END LOOP;
  IF NOT has_function_privilege('authenticated', 'public.accept_invitation(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: alumnos no pueden aceptar invitaciones';
  END IF;
  IF (SELECT 'image/svg+xml' = ANY(allowed_mime_types) FROM storage.buckets WHERE id = 'tenant-logos') THEN
    RAISE EXCEPTION 'FAIL: logos aceptan SVG';
  END IF;
END
$test$;

INSERT INTO public.tenants(id,slug,name,open_signup) VALUES
 ('ac100000-0000-0000-0000-000000000001','inv-abierta','Academia abierta',true),
 ('ac100000-0000-0000-0000-000000000002','inv-cerrada','Empresa cerrada',false);
INSERT INTO auth.users(id,email,confirmation_sent_at,email_confirmed_at) VALUES
 ('ac200000-0000-0000-0000-000000000001','inv-admin@example.invalid',now(),now()),
 ('ac200000-0000-0000-0000-000000000002','inv-alumno@example.invalid',now(),now());
INSERT INTO public.memberships(user_id,tenant_id,role) VALUES
 ('ac200000-0000-0000-0000-000000000001','ac100000-0000-0000-0000-000000000002','admin');
INSERT INTO public.courses(id,tenant_id,slug,title,published) VALUES
 ('ac300000-0000-0000-0000-000000000001','ac100000-0000-0000-0000-000000000002','inv-curso','Curso',true),
 ('ac300000-0000-0000-0000-000000000002','ac100000-0000-0000-0000-000000000001','inv-publico','Curso público',true);

-- Visitante sin sesión: ve los cursos publicados de la academia abierta (los internos, en 06_pruebas_pagos_y_datos.sql).
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub','',true);
DO $test$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.courses WHERE id = 'ac300000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'FAIL: anon no ve cursos publicados';
  END IF;
END
$test$;
RESET ROLE;

-- Alumno con cuenta: entra solo a la academia abierta, no a la empresa cerrada.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','ac200000-0000-0000-0000-000000000002',true);
SELECT public.join_tenant('ac100000-0000-0000-0000-000000000002');
SELECT public.join_tenant('ac100000-0000-0000-0000-000000000001');
DO $test$
BEGIN
  IF EXISTS (SELECT 1 FROM public.memberships WHERE user_id = auth.uid() AND tenant_id = 'ac100000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'FAIL: entró a una empresa cerrada sin invitación';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.memberships WHERE user_id = auth.uid() AND tenant_id = 'ac100000-0000-0000-0000-000000000001') THEN
    RAISE EXCEPTION 'FAIL: no entró a la academia abierta';
  END IF;
  IF public.accept_invitation('ac100000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'FAIL: aceptó una invitación inexistente';
  END IF;
END
$test$;

-- Administrador de la empresa cerrada: importar a alumno con cuenta crea invitación, no membresía.
SELECT set_config('request.jwt.claim.sub','ac200000-0000-0000-0000-000000000001',true);
DO $test$
DECLARE r jsonb; denied boolean := false;
BEGIN
  r := public.import_members('ac100000-0000-0000-0000-000000000002',
    '[{"email":"INV-alumno@example.invalid","first_name":"Ana","group":"Turno A"}]'::jsonb);
  IF (r->>'invited')::int <> 1 OR (r->>'added')::int <> 0 THEN RAISE EXCEPTION 'FAIL: import %', r; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = 'ac200000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'FAIL: la empresa ve el perfil de quien no aceptó';
  END IF;
  IF public.set_member_role('ac100000-0000-0000-0000-000000000002','inv-alumno@example.invalid','instructor') = 'ok' THEN
    RAISE EXCEPTION 'FAIL: asignó rol a quien no es miembro';
  END IF;
  IF EXISTS (SELECT 1 FROM public.memberships WHERE user_id = 'ac200000-0000-0000-0000-000000000002' AND tenant_id = 'ac100000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'FAIL: set_member_role agregó a quien no aceptó';
  END IF;
  BEGIN
    UPDATE public.tenants SET open_signup = true WHERE id = 'ac100000-0000-0000-0000-000000000002';
  EXCEPTION WHEN raise_exception THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'FAIL: el admin de empresa abrió el registro libre'; END IF;
END
$test$;

-- El alumno ve su invitación y la acepta: recién ahí la empresa lo ve.
SELECT set_config('request.jwt.claim.sub','ac200000-0000-0000-0000-000000000002',true);
DO $test$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.my_invitations() WHERE tenant_slug = 'inv-cerrada') THEN
    RAISE EXCEPTION 'FAIL: no ve su invitación';
  END IF;
  IF NOT public.accept_invitation('ac100000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'FAIL: no pudo aceptar'; END IF;
  IF EXISTS (SELECT 1 FROM public.my_invitations()) THEN RAISE EXCEPTION 'FAIL: invitación sigue pendiente'; END IF;
END
$test$;
SELECT set_config('request.jwt.claim.sub','ac200000-0000-0000-0000-000000000001',true);
DO $test$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = 'ac200000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'FAIL: la empresa no ve a quien aceptó';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id
    WHERE gm.user_id = 'ac200000-0000-0000-0000-000000000002' AND g.name = 'Turno A') THEN
    RAISE EXCEPTION 'FAIL: no quedó en su grupo';
  END IF;
  IF public.set_member_role('ac100000-0000-0000-0000-000000000002','inv-alumno@example.invalid','instructor') <> 'ok' THEN
    RAISE EXCEPTION 'FAIL: no asignó rol a un miembro';
  END IF;
END
$test$;
RESET ROLE;

-- Cuentas nuevas desde el sitio de la empresa cerrada: nadie entra al crearla (tampoco el invitado: antes confirma su correo).
INSERT INTO public.invitations(tenant_id,email) VALUES ('ac100000-0000-0000-0000-000000000002','inv-nuevo@example.invalid');
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
 ('ac200000-0000-0000-0000-000000000003','inv-nuevo@example.invalid','{"tenant_id":"ac100000-0000-0000-0000-000000000002"}'),
 ('ac200000-0000-0000-0000-000000000004','inv-extrano@example.invalid','{"tenant_id":"ac100000-0000-0000-0000-000000000002"}');
DO $test$
BEGIN
  IF EXISTS (SELECT 1 FROM public.memberships WHERE user_id = 'ac200000-0000-0000-0000-000000000003') THEN
    RAISE EXCEPTION 'FAIL: el invitado entró sin confirmar su correo';
  END IF;
  IF EXISTS (SELECT 1 FROM public.memberships WHERE user_id = 'ac200000-0000-0000-0000-000000000004') THEN
    RAISE EXCEPTION 'FAIL: un desconocido entró a la empresa cerrada al crear su cuenta';
  END IF;
END
$test$;

ROLLBACK;
SELECT 'OK: invitaciones, funciones privilegiadas y archivos' AS resultado;
