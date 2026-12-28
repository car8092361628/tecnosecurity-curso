-- SOLO base de pruebas con el esquema completo y 04_correo_verificado_y_mfa.sql aplicado.
-- Invitaciones con correo verificado y segundo factor exigido en la base. Todo queda dentro de ROLLBACK.
BEGIN;
INSERT INTO public.tenants(id,slug,name,open_signup) VALUES
 ('ad100000-0000-0000-0000-000000000001','mfa-cerrada','Empresa cerrada',false),
 ('ad100000-0000-0000-0000-000000000002','mfa-abierta','Academia abierta',true);
INSERT INTO public.invitations(tenant_id,email) SELECT 'ad100000-0000-0000-0000-000000000001', e
 FROM unnest(ARRAY['mfa-victima@example.invalid','mfa-auto@example.invalid','mfa-ok@example.invalid','mfa-google@example.invalid','mfa-otro@example.invalid']) e;
-- victima: sin confirmar. auto: confirmada sin envío de correo. ok: confirmó por correo.
INSERT INTO auth.users(id,email,raw_user_meta_data,confirmation_sent_at,email_confirmed_at) VALUES
 ('ad200000-0000-0000-0000-000000000001','mfa-victima@example.invalid','{"tenant_id":"ad100000-0000-0000-0000-000000000001"}',now(),null),
 ('ad200000-0000-0000-0000-000000000002','mfa-auto@example.invalid','{"tenant_id":"ad100000-0000-0000-0000-000000000001"}',null,now()),
 ('ad200000-0000-0000-0000-000000000003','mfa-ok@example.invalid','{"tenant_id":"ad100000-0000-0000-0000-000000000001"}',now(),now()),
 ('ad200000-0000-0000-0000-000000000004','mfa-google@example.invalid','{}',null,now()),
 ('ad200000-0000-0000-0000-000000000005','mfa-otro@example.invalid','{}',null,now()),
 ('ad200000-0000-0000-0000-000000000006','mfa-libre@example.invalid','{"tenant_id":"ad100000-0000-0000-0000-000000000002"}',now(),null),
 ('ad200000-0000-0000-0000-000000000007','mfa-admin@example.invalid','{}',now(),now()),
 ('ad200000-0000-0000-0000-000000000008','mfa-super@example.invalid','{}',now(),now()),
 ('ad200000-0000-0000-0000-000000000009','mfa-instructor@example.invalid','{}',now(),now());
INSERT INTO auth.identities(id,provider_id,user_id,provider,identity_data) VALUES
 (gen_random_uuid(),'mfa-g1','ad200000-0000-0000-0000-000000000004','google','{"email":"mfa-google@example.invalid","email_verified":true}'),
 (gen_random_uuid(),'mfa-g2','ad200000-0000-0000-0000-000000000005','google','{"email":"otra-persona@example.invalid","email_verified":true}');
UPDATE public.profiles SET is_super_admin = true WHERE id = 'ad200000-0000-0000-0000-000000000008';
INSERT INTO public.memberships(user_id,tenant_id,role) VALUES
 ('ad200000-0000-0000-0000-000000000007','ad100000-0000-0000-0000-000000000001','admin'),
 ('ad200000-0000-0000-0000-000000000009','ad100000-0000-0000-0000-000000000001','instructor');
INSERT INTO public.instructors(user_id,tenant_id,slug,display_name,status) VALUES
 ('ad200000-0000-0000-0000-000000000009','ad100000-0000-0000-0000-000000000001','mfa-instructor','Instructor','approved');
INSERT INTO public.courses(id,tenant_id,slug,title,published,instructor_id) VALUES
 ('ad300000-0000-0000-0000-000000000001','ad100000-0000-0000-0000-000000000001','mfa-curso','Curso',false,'ad200000-0000-0000-0000-000000000009');
INSERT INTO public.enrollments(user_id,course_id,tenant_id) VALUES
 ('ad200000-0000-0000-0000-000000000003','ad300000-0000-0000-0000-000000000001','ad100000-0000-0000-0000-000000000001');

-- Nadie invitado entra al crear la cuenta; en la academia abierta sí se entra.
DO $test$
BEGIN
  IF EXISTS (SELECT 1 FROM public.memberships WHERE tenant_id='ad100000-0000-0000-0000-000000000001' AND role='student') THEN
    RAISE EXCEPTION 'FAIL: una cuenta nueva tomó la invitación sin demostrar su correo'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.memberships WHERE user_id='ad200000-0000-0000-0000-000000000006') THEN
    RAISE EXCEPTION 'FAIL: la academia abierta dejó de aceptar alumnos'; END IF;
END $test$;

SET LOCAL ROLE authenticated;
DO $test$
DECLARE t uuid := 'ad100000-0000-0000-0000-000000000001'; c record; n int;
BEGIN
  -- usuario, claims, puede aceptar
  FOR c IN SELECT * FROM (VALUES
    (1,'{"aal":"aal1","amr":[{"method":"password"}]}',false,'sin confirmar'),
    (2,'{"aal":"aal1","amr":[{"method":"password"}]}',false,'confirmada automáticamente'),
    (5,'{"aal":"aal1","amr":[{"method":"oauth"}]}',false,'Google con otro correo'),
    (3,'{"aal":"aal1","amr":[{"method":"password"}]}',true,'confirmó por correo'),
    (4,'{"aal":"aal1","amr":[{"method":"oauth"}]}',true,'Google con el mismo correo'),
    (2,'{"aal":"aal1","amr":[{"method":"otp"}]}',true,'entró con código de correo')
  ) v(u,claims,ok,caso) LOOP
    PERFORM set_config('request.jwt.claim.sub','ad200000-0000-0000-0000-00000000000'||c.u,true);
    PERFORM set_config('request.jwt.claims',c.claims,true);
    IF public.accept_invitation(t) IS DISTINCT FROM c.ok THEN RAISE EXCEPTION 'FAIL: invitación, caso %', c.caso; END IF;
    IF EXISTS (SELECT 1 FROM public.memberships WHERE user_id=auth.uid() AND tenant_id=t) IS DISTINCT FROM c.ok THEN
      RAISE EXCEPTION 'FAIL: membresía, caso %', c.caso; END IF;
  END LOOP;

  -- Administrador, superadministrador e instructor con solo la contraseña: sin permisos.
  FOR c IN SELECT * FROM (VALUES
    ('{"aal":"aal1"}',false),('{}',false),('',false),('{"aal":"aal2"}',true)) v(claims,ok) LOOP
    PERFORM set_config('request.jwt.claims',c.claims,true);
    PERFORM set_config('request.jwt.claim.sub','ad200000-0000-0000-0000-000000000007',true);
    UPDATE public.tenants SET name='Cambio' WHERE id=t; GET DIAGNOSTICS n = ROW_COUNT;
    IF (n=1) IS DISTINCT FROM c.ok THEN RAISE EXCEPTION 'FAIL: admin editó % con %', n, c.claims; END IF;
    IF public.is_tenant_admin(t) IS DISTINCT FROM c.ok OR public.shares_tenant_as_admin('ad200000-0000-0000-0000-000000000003') IS DISTINCT FROM c.ok THEN
      RAISE EXCEPTION 'FAIL: rol de admin con %', c.claims; END IF;
    IF (SELECT count(*) FROM public.profiles WHERE id='ad200000-0000-0000-0000-000000000003') <> c.ok::int THEN
      RAISE EXCEPTION 'FAIL: perfiles de alumnos con %', c.claims; END IF;
    IF (SELECT count(*) FROM public.tenant_report(t)) <> c.ok::int THEN RAISE EXCEPTION 'FAIL: reporte con %', c.claims; END IF;
    PERFORM set_config('request.jwt.claim.sub','ad200000-0000-0000-0000-000000000008',true);
    IF public.is_super_admin() IS DISTINCT FROM c.ok OR public.is_admin() IS DISTINCT FROM c.ok THEN RAISE EXCEPTION 'FAIL: superadmin con %', c.claims; END IF;
    PERFORM set_config('request.jwt.claim.sub','ad200000-0000-0000-0000-000000000009',true);
    IF public.can_edit_course('ad300000-0000-0000-0000-000000000001') IS DISTINCT FROM c.ok
       OR public.is_instructor(t) IS DISTINCT FROM c.ok THEN RAISE EXCEPTION 'FAIL: instructor con %', c.claims; END IF;
  END LOOP;

  -- Un alumno con segundo factor no gana permisos.
  PERFORM set_config('request.jwt.claims','{"aal":"aal2"}',true);
  PERFORM set_config('request.jwt.claim.sub','ad200000-0000-0000-0000-000000000003',true);
  IF public.is_tenant_admin(t) OR public.is_super_admin() OR public.is_instructor(t) THEN RAISE EXCEPTION 'FAIL: alumno con permisos'; END IF;
END $test$;
RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true), set_config('request.jwt.claim.sub','',true);
SELECT count(*) FROM public.courses;
SELECT count(*) FROM public.tenants;
RESET ROLE;
ROLLBACK;
SELECT 'OK: correo verificado y segundo factor' AS resultado;
