-- SOLO base de pruebas con 07_limite_de_visitas.sql aplicado. Todo queda dentro de ROLLBACK.
BEGIN;
DO $test$
DECLARE base int; n int;
BEGIN
  SELECT count(*) INTO base FROM public.page_views WHERE created_at > now() - interval '1 minute';
  IF base > 0 THEN RAISE EXCEPTION 'FAIL: hay visitas recientes; repite en un minuto'; END IF;
  SET LOCAL ROLE anon;
  PERFORM public.track_view(NULL, '/cursos?correo=x', NULL, 'movil', 'lim-a') FROM generate_series(1, 100);
  PERFORM public.track_view(NULL, '/verificar', NULL, 'movil', 'lim-b');
  RESET ROLE;
  SELECT count(*) INTO n FROM public.page_views WHERE visitor = 'lim-a' AND path = '/cursos';
  IF n <> 60 THEN RAISE EXCEPTION 'FAIL: un visitante registró % visitas en un minuto', n; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.page_views WHERE visitor = 'lim-b') THEN RAISE EXCEPTION 'FAIL: un visitante bloquea a los demás'; END IF;
  SET LOCAL ROLE anon;
  PERFORM public.track_view(NULL, '/x', NULL, NULL, 'lim-c' || g) FROM generate_series(1, 1000) g;
  PERFORM public.track_view(NULL, '/x', NULL, NULL, NULL);
  RESET ROLE;
  SELECT count(*) INTO n FROM public.page_views WHERE created_at > now() - interval '1 minute';
  IF n <> 600 THEN RAISE EXCEPTION 'FAIL: el total del minuto llegó a %', n; END IF;
END $test$;
SELECT 'OK: límite de visitas' AS resultado;
ROLLBACK;
