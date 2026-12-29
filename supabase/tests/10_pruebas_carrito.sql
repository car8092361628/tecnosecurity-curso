-- SOLO base de pruebas con el esquema completo y 09_carrito.sql aplicado.
-- Varios cursos en un pago: todo o nada, comisión y cupón por curso, y devoluciones. Todo queda dentro de ROLLBACK.
BEGIN;
INSERT INTO public.tenants(id,slug,name,open_signup,instructor_share) VALUES ('ca100000-0000-0000-0000-000000000001','carro-academia','Academia',true,70);
INSERT INTO auth.users(id,email,raw_user_meta_data) SELECT ('ca200000-0000-0000-0000-00000000000'||n)::uuid, 'carro-'||n||'@example.invalid', '{}' FROM generate_series(1,3) n;
INSERT INTO public.memberships(user_id,tenant_id,role) VALUES
 ('ca200000-0000-0000-0000-000000000001','ca100000-0000-0000-0000-000000000001','student'),
 ('ca200000-0000-0000-0000-000000000002','ca100000-0000-0000-0000-000000000001','instructor'),
 ('ca200000-0000-0000-0000-000000000003','ca100000-0000-0000-0000-000000000001','instructor');
INSERT INTO public.courses(id,tenant_id,slug,title,published,price_cents,instructor_id) VALUES
 ('ca300000-0000-0000-0000-000000000001','ca100000-0000-0000-0000-000000000001','carro-a','A',true,2000,'ca200000-0000-0000-0000-000000000002'),
 ('ca300000-0000-0000-0000-000000000002','ca100000-0000-0000-0000-000000000001','carro-b','B',true,1000,'ca200000-0000-0000-0000-000000000003'),
 ('ca300000-0000-0000-0000-000000000003','ca100000-0000-0000-0000-000000000001','carro-c','C',true,1000,null);
INSERT INTO public.coupons(id,tenant_id,code,percent_off) VALUES ('ca500000-0000-0000-0000-000000000001','ca100000-0000-0000-0000-000000000001','CARRO',10);

-- Una compra nueva de los tres cursos. n es el dígito de la compra; el curso A usa cupón.
CREATE FUNCTION pg_temp.compra(n int) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.payments(id,tenant_id,course_id,user_id,provider_order_id,amount_cents,coupon_id)
  SELECT ('ca4'||n||'0000-0000-0000-0000-00000000000'||i)::uuid, 'ca100000-0000-0000-0000-000000000001', ('ca300000-0000-0000-0000-00000000000'||i)::uuid,
         'ca200000-0000-0000-0000-000000000001', 'CARRO-'||n, (ARRAY[2000,1000,1000])[i], CASE WHEN i=1 THEN 'ca500000-0000-0000-0000-000000000001'::uuid END
  FROM generate_series(1,3) i;
$$;
-- Lo devuelto por curso y los cursos con acceso, por ejemplo '0,1000,0|AC'.
CREATE FUNCTION pg_temp.estado(n int) RETURNS text LANGUAGE sql AS $$
  SELECT (SELECT string_agg(refunded_cents::text, ',' ORDER BY course_id) FROM public.payments WHERE provider_order_id='CARRO-'||n) || '|' ||
         coalesce((SELECT string_agg(c.title, '' ORDER BY c.title) FROM public.enrollments e JOIN public.courses c ON c.id=e.course_id WHERE e.user_id='ca200000-0000-0000-0000-000000000001'),'');
$$;
CREATE FUNCTION pg_temp.igual(caso text, a text, b text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'FAIL: %: % en vez de %', caso, a, b; END IF; END $$;

DO $test$
DECLARE fallo boolean := false;
BEGIN
  PERFORM pg_temp.compra(1);
  BEGIN
    INSERT INTO public.payments(tenant_id,course_id,user_id,provider_order_id,amount_cents,status) VALUES
      ('ca100000-0000-0000-0000-000000000001','ca300000-0000-0000-0000-000000000001','ca200000-0000-0000-0000-000000000001','CARRO-1',1,'cancelled');
  EXCEPTION WHEN unique_violation THEN fallo := true; END;
  IF NOT fallo THEN RAISE EXCEPTION 'FAIL: el mismo curso dos veces en una compra'; END IF;

  PERFORM pg_temp.igual('pago', public.complete_order('CARRO-1','CAP-C1','USD',4000), 'completed');
  PERFORM pg_temp.igual('inscrito en los tres', pg_temp.estado(1), '0,0,0|ABC');
  PERFORM pg_temp.igual('aviso repetido', public.complete_order('CARRO-1','CAP-C1','USD',4000), 'completed');
  PERFORM pg_temp.igual('comisión por instructor', (SELECT string_agg(instructor_cents||'/'||platform_cents, ',' ORDER BY course_id) FROM public.payments WHERE provider_order_id='CARRO-1'), '1400/600,700/300,0/1000');
  PERFORM pg_temp.igual('cupón usado una vez', (SELECT uses::text FROM public.coupons WHERE code='CARRO'), '1');

  -- Devolver un curso desde Ventas: solo se pierde ese, aunque otro cueste lo mismo; repetido no cambia nada.
  PERFORM public.refund_order('CARRO-1', 1000, '{"ca410000-0000-0000-0000-000000000002":1000}');
  PERFORM pg_temp.igual('devolver B', public.refund_order('CARRO-1', 1000, '{"ca410000-0000-0000-0000-000000000002":1000}') || pg_temp.estado(1), 'completed0,1000,0|AC');
  PERFORM pg_temp.igual('un aviso viejo no devuelve el acceso', public.complete_order('CARRO-1','CAP-C1','USD',4000) || pg_temp.estado(1), 'completed0,1000,0|AC');
  -- Desde PayPal, sin decir el curso: 2000 solo puede ser A.
  PERFORM pg_temp.igual('devolver A desde PayPal', public.refund_order('CARRO-1', 3000, '{"ca410000-0000-0000-0000-000000000002":1000}') || pg_temp.estado(1), 'completed2000,1000,0|C');
  PERFORM pg_temp.igual('devolver el resto', public.refund_order('CARRO-1', 4000) || pg_temp.estado(1), 'refunded2000,1000,1000|');
  PERFORM pg_temp.igual('nada revive', public.complete_order('CARRO-1','CAP-C1','USD',4000) || pg_temp.estado(1), 'refunded2000,1000,1000|');

  -- 1000 puede ser B o C: se reparte y nadie pierde el curso. La suma siempre cuadra.
  PERFORM pg_temp.compra(2); PERFORM public.complete_order('CARRO-2','CAP-C2','USD',4000);
  PERFORM public.refund_order('CARRO-2', 1000);
  PERFORM pg_temp.igual('monto ambiguo', public.refund_order('CARRO-2', 1000) || pg_temp.estado(2), 'completed500,250,250|ABC');
  PERFORM public.refund_order('CARRO-2', 1001);
  PERFORM pg_temp.igual('un centavo más', (SELECT sum(refunded_cents)||'' FROM public.payments WHERE provider_order_id='CARRO-2') , '1001');
  PERFORM pg_temp.igual('contracargo', public.refund_order('CARRO-2', NULL) || pg_temp.estado(2), 'refunded2000,1000,1000|');

  -- Un cobro distinto a la suma no inscribe en nada.
  PERFORM pg_temp.compra(3);
  PERFORM pg_temp.igual('monto distinto', public.complete_order('CARRO-3','CAP-C3','USD',3999) || public.complete_order('CARRO-3','CAP-C3','USD',4000) || pg_temp.estado(3), 'amountfailed0,0,0|');
  PERFORM pg_temp.igual('no existe', public.complete_order('NADA','X','USD',1) || public.refund_order('NADA',1), 'missingmissing');
END $test$;

-- Si una inscripción falla, no queda ningún curso pagado.
CREATE FUNCTION pg_temp.falla_c() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.course_id='ca300000-0000-0000-0000-000000000003' THEN RAISE EXCEPTION 'falla'; END IF; RETURN NEW; END $$;
CREATE TRIGGER prueba_falla BEFORE INSERT ON public.enrollments FOR EACH ROW EXECUTE FUNCTION pg_temp.falla_c();
DO $test$
DECLARE fallo boolean := false;
BEGIN
  PERFORM pg_temp.compra(4);
  BEGIN PERFORM public.complete_order('CARRO-4','CAP-C4','USD',4000); EXCEPTION WHEN OTHERS THEN fallo := true; END;
  IF NOT fallo OR (SELECT count(*) FROM public.payments WHERE provider_order_id='CARRO-4' AND status='created')<>3 THEN RAISE EXCEPTION 'FAIL: compra a medias'; END IF;
  IF NOT has_function_privilege('service_role','public.complete_order(text,text,text,int)','EXECUTE') OR NOT has_function_privilege('service_role','public.refund_order(text,int,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: el servidor no puede confirmar compras'; END IF;
  IF has_function_privilege('authenticated','public.complete_order(text,text,text,int)','EXECUTE') OR has_function_privilege('anon','public.refund_order(text,int,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: función reservada al alcance de todos'; END IF;
END $test$;
ROLLBACK;
SELECT 'OK: carrito de compras' AS resultado;
