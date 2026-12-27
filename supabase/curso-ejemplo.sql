-- Curso de ejemplo: "Ciberseguridad básica para el trabajo".
-- Sirve para probar el recorrido completo del alumno (inscripción, lecciones, examen y certificado)
-- y para que el catálogo no se vea vacío. Es gratis y se publica en la empresa principal.
-- Ejecútalo después de todos los demás SQL. Si el curso ya existe, no hace nada.
-- Para quitarlo: Admin → Cursos → abrir el curso → despublicar o borrar.

do $$
declare
  v_tenant uuid;
  v_category uuid;
  v_course uuid;
  v_s1 uuid;
  v_s2 uuid;
  v_s3 uuid;
  v_exam uuid;
begin
  select id into v_tenant from public.tenants where slug = 'tecnosecurity';
  if v_tenant is null then
    select id into v_tenant from public.tenants order by created_at limit 1;
  end if;
  if v_tenant is null then
    raise notice 'No hay ninguna empresa todavía; ejecuta primero multiempresa.sql.';
    return;
  end if;
  if exists (select 1 from public.courses where tenant_id = v_tenant and slug = 'ciberseguridad-basica') then
    raise notice 'El curso de ejemplo ya existe; no se cambió nada.';
    return;
  end if;

  insert into public.categories (tenant_id, slug, name, position)
  values (v_tenant, 'ciberseguridad', 'Ciberseguridad', 1)
  on conflict (tenant_id, slug) do update set name = excluded.name
  returning id into v_category;

  insert into public.courses (
    tenant_id, slug, title, summary, description, published, review_status, category_id,
    level, language, estimated_hours, what_you_learn, requirements, sequential
  ) values (
    v_tenant,
    'ciberseguridad-basica',
    'Ciberseguridad básica para el trabajo',
    'Aprende a proteger tus cuentas, reconocer engaños por correo y trabajar con información de la empresa sin riesgos.',
    'Curso de ejemplo de la plataforma. En menos de dos horas conocerás los riesgos más comunes en el trabajo diario '
      || 'y las costumbres que más protegen a una empresa: contraseñas seguras, verificación en dos pasos, cómo detectar '
      || 'un correo falso y qué hacer si algo sale mal. Al aprobar el examen final recibes un certificado con código QR verificable.',
    true,
    'approved',
    v_category,
    'principiante',
    'Español',
    2,
    'Crear contraseñas seguras y usar un gestor de contraseñas' || E'\n'
      || 'Activar la verificación en dos pasos' || E'\n'
      || 'Reconocer correos y mensajes falsos (phishing)' || E'\n'
      || 'Saber a quién avisar y qué hacer ante un incidente',
    'Ninguno. Solo necesitas una computadora o celular con internet.',
    false
  )
  returning id into v_course;

  insert into public.sections (course_id, title, position) values (v_course, 'Tus cuentas', 1) returning id into v_s1;
  insert into public.sections (course_id, title, position) values (v_course, 'Engaños por correo y mensajes', 2) returning id into v_s2;
  insert into public.sections (course_id, title, position) values (v_course, 'Cuidar la información', 3) returning id into v_s3;

  insert into public.lessons (course_id, section_id, position, title, kind, duration_minutes, is_preview, content) values
  (v_course, v_s1, 1, 'Bienvenida: por qué importa', 'texto', 5, true,
   'La mayoría de los ataques a empresas no empiezan con un programa sofisticado, sino con una persona engañada o una contraseña débil.'
   || E'\n\n' || 'En este curso verás las costumbres que más protegen a tu empresa y a ti. Cada sección termina con ideas que puedes aplicar hoy mismo.'
   || E'\n\n' || 'Al final hay un examen corto. Si lo apruebas, recibes un certificado con un código QR que cualquiera puede verificar.'),
  (v_course, v_s1, 2, 'Contraseñas seguras', 'texto', 10, false,
   'Una buena contraseña es larga, única y difícil de adivinar.'
   || E'\n\n' || '• Larga: al menos 12 caracteres. Una frase con varias palabras es fácil de recordar y difícil de romper.'
   || E'\n' || '• Única: nunca repitas la misma contraseña en dos servicios. Si una se filtra, las demás siguen a salvo.'
   || E'\n' || '• Sin datos personales: evita nombres, fechas de cumpleaños o el nombre de la empresa.'
   || E'\n\n' || 'Un gestor de contraseñas guarda todas tus claves cifradas y solo tienes que recordar una. Es la forma más simple de tener contraseñas únicas.'),
  (v_course, v_s1, 3, 'Verificación en dos pasos', 'texto', 10, false,
   'La verificación en dos pasos pide algo más que la contraseña: un código en tu celular, una aplicación de autenticación o una llave física.'
   || E'\n\n' || 'Aunque alguien robe tu contraseña, no podrá entrar sin ese segundo paso.'
   || E'\n\n' || 'Actívala primero en tu correo, porque desde el correo se pueden recuperar casi todas tus otras cuentas. Después hazlo en el banco, las redes sociales y las herramientas de trabajo.'
   || E'\n\n' || 'Prefiere una aplicación de autenticación antes que los SMS cuando el servicio lo permita.'),
  (v_course, v_s2, 4, 'Cómo reconocer un correo falso', 'texto', 15, false,
   'El phishing es un mensaje que se hace pasar por alguien de confianza para que entregues datos, abras un archivo o hagas un pago.'
   || E'\n\n' || 'Señales de alerta:'
   || E'\n' || '• Urgencia o amenaza: "tu cuenta se cerrará hoy", "pago pendiente".'
   || E'\n' || '• Remitente raro: el nombre parece correcto pero la dirección tiene letras cambiadas o un dominio extraño.'
   || E'\n' || '• Enlaces que no coinciden: pasa el mouse sobre el enlace (sin hacer clic) y mira a dónde lleva de verdad.'
   || E'\n' || '• Archivos inesperados, sobre todo comprimidos o documentos que piden "habilitar contenido".'
   || E'\n' || '• Pedidos inusuales: cambiar la cuenta bancaria de un proveedor, comprar tarjetas de regalo, enviar contraseñas.'
   || E'\n\n' || 'Ante la duda, no respondas al mensaje: comunícate con esa persona o empresa por un canal que ya conozcas.'),
  (v_course, v_s2, 5, 'Mensajes y llamadas engañosas', 'texto', 10, false,
   'Los mismos engaños llegan por WhatsApp, SMS, redes sociales o por teléfono.'
   || E'\n\n' || '• Nadie legítimo te pedirá un código de verificación que te llegó por SMS. Si te lo piden, es un intento de robar tu cuenta.'
   || E'\n' || '• Desconfía de mensajes de números nuevos que dicen ser un familiar, tu jefe o el banco.'
   || E'\n' || '• Si una llamada te presiona para actuar ya, corta y vuelve a llamar al número oficial.'),
  (v_course, v_s3, 6, 'Trabajar con información de la empresa', 'texto', 15, false,
   'La información de clientes, precios o contratos vale mucho para un atacante.'
   || E'\n\n' || '• Bloquea la pantalla cada vez que te levantes (Windows + L, o Control + Comando + Q en Mac).'
   || E'\n' || '• Mantén el sistema y las aplicaciones actualizados: las actualizaciones corrigen fallas de seguridad.'
   || E'\n' || '• Usa solo las herramientas que la empresa aprobó para guardar y compartir archivos.'
   || E'\n' || '• En redes Wi‑Fi públicas, evita entrar a sistemas de la empresa o usa la VPN si la tienen.'
   || E'\n' || '• No conectes memorias USB de origen desconocido.'),
  (v_course, v_s3, 7, 'Qué hacer si algo sale mal', 'texto', 10, false,
   'Equivocarse le pasa a cualquiera. Lo importante es avisar rápido.'
   || E'\n\n' || 'Si hiciste clic en un enlace sospechoso, entregaste una contraseña o ves movimientos extraños:'
   || E'\n' || '1. Cambia de inmediato la contraseña afectada desde otro dispositivo.'
   || E'\n' || '2. Avisa al responsable de sistemas o a tu jefe, aunque te dé vergüenza.'
   || E'\n' || '3. No borres el mensaje: sirve para investigar.'
   || E'\n' || '4. Revisa si usabas esa misma contraseña en otros servicios y cámbiala también.'
   || E'\n\n' || 'Avisar a tiempo puede ser la diferencia entre un susto y un problema grave.');

  insert into public.exams (course_id, title, instructions, pass_score, time_limit_minutes, max_attempts, requires_lessons, modality, hours, published)
  values (
    v_course, 'Examen final',
    'Responde las preguntas. Necesitas 70% para aprobar y tienes 2 intentos.',
    70, 20, 2, true, 'teorico', 2, true
  )
  returning id into v_exam;

  insert into public.exam_questions (exam_id, position, prompt, options, correct_index) values
  (v_exam, 1, '¿Cuál de estas contraseñas es la más segura?',
   '["Empresa2026", "mi perro come manzanas verdes", "123456789", "Juan1990"]', 1),
  (v_exam, 2, '¿Por qué no conviene repetir la misma contraseña en varios servicios?',
   '["Porque los servicios lo prohíben", "Porque si una se filtra, quedan expuestas todas las cuentas que la usan", "Porque se olvida más rápido", "No hay ningún problema en repetirla"]', 1),
  (v_exam, 3, '¿En qué cuenta conviene activar primero la verificación en dos pasos?',
   '["En el correo electrónico", "En un juego del celular", "En una tienda en línea que casi no usas", "En ninguna"]', 0),
  (v_exam, 4, 'Te llega un correo urgente de "tu banco" pidiendo confirmar tus datos con un enlace. ¿Qué haces?',
   '["Hago clic rápido para no perder la cuenta", "Respondo el correo con mis datos", "No uso el enlace y entro al banco por su sitio o app oficial", "Lo reenvío a mis compañeros"]', 2),
  (v_exam, 5, 'Alguien te escribe por WhatsApp pidiendo el código que te llegó por SMS. ¿Qué significa?',
   '["Es un trámite normal", "Es un intento de robar tu cuenta", "Es tu operador telefónico", "Es una actualización de WhatsApp"]', 1),
  (v_exam, 6, '¿Qué debes hacer al levantarte de tu computadora en la oficina?',
   '["Nada, nadie la va a tocar", "Apagar el monitor", "Bloquear la pantalla", "Cerrar el navegador"]', 2),
  (v_exam, 7, 'Hiciste clic en un enlace sospechoso y escribiste tu contraseña. ¿Qué es lo primero?',
   '["Esperar a ver si pasa algo", "Cambiar la contraseña y avisar al responsable de sistemas", "Borrar el correo para que nadie lo vea", "Apagar la computadora y olvidarlo"]', 1),
  (v_exam, 8, '¿Para qué sirven las actualizaciones del sistema y las aplicaciones?',
   '["Solo para cambiar el diseño", "Corrigen fallas de seguridad, entre otras cosas", "Para que el equipo vaya más lento", "No sirven para nada"]', 1);

  raise notice 'Curso de ejemplo creado: /cursos/ciberseguridad-basica';
end $$;
