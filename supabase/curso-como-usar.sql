-- Curso gratis: "Cómo usar la plataforma" (alumnos, maestros y empresas).
-- Se publica en la academia principal (slug tecnosecurity). Si el curso ya existe, no hace nada.
-- Las lecciones usan formato (negritas, listas, tablas) del editor de lecciones.
-- Para quitarlo: Administrar → Cursos → abrir el curso → despublicar o borrar.

do $$
declare
  v_tenant uuid;
  v_category uuid;
  v_course uuid;
  v_s1 uuid;
  v_s2 uuid;
  v_s3 uuid;
  v_s4 uuid;
  v_exam uuid;
begin
  select id into v_tenant from public.tenants where slug = 'tecnosecurity';
  if v_tenant is null then
    raise notice 'No existe la academia principal (slug tecnosecurity); no se creó el curso.';
    return;
  end if;
  if exists (select 1 from public.courses where tenant_id = v_tenant and slug = 'como-usar-la-plataforma') then
    raise notice 'El curso ya existe; no se cambió nada.';
    return;
  end if;

  insert into public.categories (tenant_id, slug, name, position)
  values (v_tenant, 'plataforma', 'Uso de la plataforma', 0)
  on conflict (tenant_id, slug) do update set name = excluded.name
  returning id into v_category;

  insert into public.courses (
    tenant_id, slug, title, summary, description, published, review_status, category_id,
    level, language, estimated_hours, what_you_learn, requirements, sequential
  ) values (
    v_tenant,
    'como-usar-la-plataforma',
    'Cómo usar la plataforma: guía para alumnos, maestros y empresas',
    'Aprende en menos de una hora a estudiar, crear y vender cursos, y capacitar a tu equipo en la plataforma.',
    $md$Este curso gratis te enseña a sacarle provecho a la plataforma según tu rol:

- **Alumnos:** inscribirse, estudiar, aprobar el examen y descargar el certificado verificable.
- **Maestros:** registrarse como instructor, crear un curso profesional, protegerlo y venderlo.
- **Empresas:** configurar su sitio con su marca, invitar a su equipo y medir su avance.

Empieza por la sección **Primeros pasos** y luego ve directo a la sección de tu rol. Al aprobar el examen final recibes un certificado con código QR.$md$,
    true,
    'approved',
    v_category,
    'principiante',
    'Español',
    1,
    'Crear y proteger tu cuenta con verificación en dos pasos' || E'\n'
      || 'Inscribirte, estudiar y obtener certificados verificables' || E'\n'
      || 'Crear, enviar a revisión y vender un curso como maestro' || E'\n'
      || 'Configurar el sitio de una empresa, invitar participantes y ver informes',
    'Ninguno. Solo necesitas una computadora o celular con internet.',
    false
  )
  returning id into v_course;

  insert into public.sections (course_id, title, position) values (v_course, 'Primeros pasos', 1) returning id into v_s1;
  insert into public.sections (course_id, title, position) values (v_course, 'Para alumnos', 2) returning id into v_s2;
  insert into public.sections (course_id, title, position) values (v_course, 'Para maestros', 3) returning id into v_s3;
  insert into public.sections (course_id, title, position) values (v_course, 'Para empresas', 4) returning id into v_s4;

  insert into public.lessons (course_id, section_id, position, title, kind, duration_minutes, is_preview, content) values
  (v_course, v_s1, 1, 'Bienvenida: qué puedes hacer aquí', 'texto', 3, true,
   $md$## Una plataforma, tres formas de usarla

| Si eres… | Puedes… |
|---|---|
| **Alumno** | Tomar cursos gratis o de pago, estudiar a tu ritmo, asistir a clases en vivo y obtener certificados con QR. |
| **Maestro** | Crear cursos con videos protegidos, exámenes y certificados, y venderlos en el catálogo. |
| **Empresa** | Tener su propio sitio con su logo, cursos privados para su equipo e informes de avance. |

En el menú encontrarás siempre **Ayuda**: una guía paso a paso para tu rol que puedes marcar a medida que avanzas.

> Consejo: termina esta sección y luego salta a la sección de tu rol. No necesitas ver las demás.$md$),
  (v_course, v_s1, 2, 'Crear tu cuenta y confirmar tu correo', 'texto', 4, true,
   $md$## Crear la cuenta

1. Pulsa **Entrar** y luego **Crear cuenta**.
2. Elige cómo te registras: **Alumno**, **Instructor** o **Empresa**.
3. Escribe tu nombre y apellido **tal como quieres que salgan en tus certificados**, tu correo y una contraseña de al menos 8 caracteres.

## Confirmar el correo

Te llegará un correo con un **código de 6 dígitos**. Escríbelo en la pantalla *Confirma tu correo* para activar la cuenta.

- Si no lo ves, revisa la carpeta de **spam**.
- Puedes pedir otro código con **"No me llegó: enviar otro código"**.
- También puedes abrir el enlace del correo en el mismo navegador.

Si una empresa te invitó, usa **el mismo correo de la invitación**.$md$),
  (v_course, v_s1, 3, 'Protege tu cuenta: verificación en dos pasos', 'texto', 5, false,
   $md$La verificación en dos pasos pide, además de tu contraseña, un **código de una app en tu teléfono**. Aunque alguien conozca tu contraseña, no podrá entrar.

## Cómo activarla

1. Instala **Google Authenticator** o **Microsoft Authenticator** en tu teléfono.
2. Ve a **Mi cuenta → Seguridad de la cuenta** y pulsa **Activar app autenticadora**.
3. En la app toca **Agregar** y escanea el código QR.
4. Escribe el código de 6 dígitos que aparece y pulsa **Confirmar y activar**.

Desde ese momento, cada vez que entres te pedirá el código de la app (cambia cada 30 segundos).

> **Importante:** para administradores de empresa e instructores es **obligatoria**. Para alumnos es opcional, pero recomendada.

Si pierdes el teléfono, escribe al administrador de la plataforma desde tu correo registrado para que quite la app de tu cuenta.$md$),
  (v_course, v_s1, 4, 'Mi cuenta y la guía de ayuda', 'texto', 3, false,
   $md$En **Mi cuenta** tienes todo lo tuyo en un lugar:

- **Invitaciones de empresas** para aceptar.
- **Mis cursos** con tu avance.
- **Mis certificados** para descargar en PDF o agregar a LinkedIn.
- Enlaces a **Primeros pasos**, **Mi formación académica** y **Seguridad de la cuenta**.

En **Ayuda** (en el menú) está la guía por rol con buscador y preguntas frecuentes. La primera vez que entras, un **recorrido con globos** te muestra el menú; puedes repetirlo desde Ayuda.$md$),

  (v_course, v_s2, 5, 'Encontrar un curso e inscribirte', 'texto', 4, false,
   $md$1. Entra a **Cursos** para ver el catálogo. Filtra por categoría o busca por nombre.
2. Abre un curso para ver el temario, el instructor, las reseñas y el precio.
3. **Cursos gratis:** pulsa inscribirme y listo.
4. **Cursos de pago:** paga con **PayPal o tarjeta**. Si tienes un **cupón**, escríbelo antes de pagar: el precio se actualiza al instante. Si el cupón cubre todo, el curso queda gratis.

Si tu empresa te inscribió, el curso ya aparece en **Mi cuenta → Mis cursos**.$md$),
  (v_course, v_s2, 6, 'Estudiar las lecciones y las clases en vivo', 'texto', 4, false,
   $md$- Dentro del curso verás las **secciones** y sus **lecciones**: videos, textos, archivos para descargar y clases en vivo.
- Marca cada lección como **completada** para guardar tu avance.
- Algunos cursos son **secuenciales**: se abre la siguiente lección al terminar la anterior.
- Los videos protegidos llevan una **marca de agua** con tu correo y no se pueden descargar.
- En **Calendario** ves las clases en vivo y las fechas de entrega de tus cursos.$md$),
  (v_course, v_s2, 7, 'Examen final y certificado verificable', 'texto', 4, false,
   $md$## El examen

Cuando terminas las lecciones se habilita el **examen final**. Normalmente necesitas **70 %** para aprobar y tienes **2 intentos**.

## El certificado

Al aprobar, el certificado **se emite solo**. Lo encuentras en **Mi cuenta → Mis certificados**:

- **PDF** con tu nombre, el curso, las horas, el código y un **QR**.
- Botón para **agregarlo a LinkedIn**.

## Verificar

Cualquier persona puede comprobar un certificado en **Verificar**, escribiendo el código o escaneando el QR. Así tu certificado tiene valor real ante un empleador.$md$),

  (v_course, v_s3, 8, 'Registrarte como instructor', 'texto', 4, false,
   $md$1. Entra a **Enseñar** y pulsa **Empezar mi registro**.
2. Completa tu **identificación**, tu **foto** y tu **cuenta PayPal** (debe estar a tu nombre, igual que tu documento).
3. En **Mi cuenta → Mi formación académica** sube tus títulos, certificaciones y experiencia.
4. Espera la **aprobación**. Cuando te aprueben, en el menú aparecerá **Instructor**.

Al entrar a tu panel por primera vez te pedirá activar la **verificación en dos pasos**.$md$),
  (v_course, v_s3, 9, 'Crear un curso profesional', 'texto', 6, false,
   $md$## 1. Datos del curso
En tu panel de **Instructor**, en **Nuevo curso**, escribe el título y pulsa **Crear curso**. Luego completa: resumen, descripción, portada, categoría, nivel, horas, precio y modalidad.

## 2. Temario
Organiza el curso en **secciones** y **lecciones**. Puedes arrastrarlas para cambiar el orden.

## 3. Contenido con formato
El editor de lecciones tiene **negritas**, títulos, listas, casillas, citas, enlaces, imágenes, código y **tablas**, con pestaña de **Vista previa**.

## 4. Videos protegidos
Usa **Subir video protegido**: el video solo se reproduce dentro de la plataforma, con enlaces que vencen y marca de agua del alumno.

## 5. Examen final
Agrega preguntas de opción múltiple, la nota mínima y los intentos. Quien apruebe recibe el certificado automáticamente.

> Consejo: una primera lección gratis de **vista previa** ayuda mucho a vender.$md$),
  (v_course, v_s3, 10, 'Revisión, publicación y ventas', 'texto', 4, false,
   $md$- Cuando el curso esté listo, **envíalo a revisión**. El administrador lo **aprueba y publica**, o te lo **devuelve con comentarios** para corregir.
- En **Mis ventas** ves cada venta y lo que te corresponde. Los pagos llegan a tu **PayPal**.
- Para promociones, pide al administrador un **cupón** para tu curso (porcentaje o monto, con fecha de vencimiento y cupo).
- Cuida tu **perfil público**: foto, biografía y cursos. Un perfil completo genera confianza.$md$),

  (v_course, v_s4, 11, 'Registrar tu empresa y poner tu marca', 'texto', 5, false,
   $md$1. Crea tu cuenta eligiendo **Empresa** y completa la solicitud con tu **RNC** o registro.
2. Cuando la aprobemos, tendrás tu **propio sitio**. Al entrar a **Administrar** te pedirá activar la **verificación en dos pasos**.
3. En **Mi empresa** sube tu **logo** y elige una **paleta de colores** profesional.
4. Puedes usar tu **propio dominio**. Mientras tanto, tu sitio funciona con su enlace de la plataforma.

Tus **certificados** saldrán con el nombre y logo de tu empresa, y con tu razón social y RNC.$md$),
  (v_course, v_s4, 12, 'Cursos privados, participantes y roles', 'texto', 5, false,
   $md$## Cursos
En **Administrar → Cursos** crea cursos **privados** para tu equipo o usa cursos del catálogo. Los cursos de tu empresa **no se comparten** con otras empresas.

## Participantes
En **Alumnos**:
- **Importa** una lista de correos o **inscribe** a una persona.
- Cada persona recibe una **invitación** que acepta desde su cuenta.
- Crea **grupos** por área o turno para inscribirlos juntos.

## Roles
En **Mi empresa → Equipo y roles** nombra a otros **administradores** o **instructores internos**. Siempre queda al menos un administrador.

En **Revisión** apruebas o devuelves los cursos de tus instructores.$md$),
  (v_course, v_s4, 13, 'Informes, certificados y cupones', 'texto', 4, false,
   $md$- **Informes:** el avance de cada persona, con filtros y descarga en **Excel (CSV)**.
- **Certificados:** se emiten solos al aprobar el examen; también puedes **emitirlos a mano**.
- **Ventas y Cupones:** si vendes cursos, ves los cobros y creas **cupones** de descuento (porcentaje o monto, por curso, con vencimiento y cupo de usos).

¡Listo! Ya conoces lo esencial. Haz el examen final para obtener tu certificado de este curso.$md$);

  insert into public.exams (course_id, title, instructions, pass_score, time_limit_minutes, max_attempts, requires_lessons, modality, hours, published)
  values (
    v_course, 'Examen final',
    'Responde las 10 preguntas. Necesitas 70% para aprobar y tienes 2 intentos.',
    70, 20, 2, true, 'teorico', 1, true
  )
  returning id into v_exam;

  insert into public.exam_questions (exam_id, position, prompt, options, correct_index) values
  (v_exam, 1, '¿Qué llega a tu correo al crear una cuenta?',
   '["Una contraseña nueva", "Un código de 6 dígitos para confirmar la cuenta", "Una factura", "Nada"]', 1),
  (v_exam, 2, '¿Dónde activas la verificación en dos pasos?',
   '["En Cursos", "En Mi cuenta → Seguridad de la cuenta", "En Verificar", "En Calendario"]', 1),
  (v_exam, 3, '¿Para quién es obligatoria la verificación en dos pasos?',
   '["Para nadie", "Solo para alumnos", "Para administradores de empresa e instructores", "Solo para cursos gratis"]', 2),
  (v_exam, 4, 'Tienes un cupón para un curso de pago. ¿Cuándo lo usas?',
   '["Después de pagar", "Antes de pagar, en la página del curso", "Se lo envío al instructor por correo", "Los cupones no existen"]', 1),
  (v_exam, 5, '¿Cómo se obtiene el certificado de un curso?',
   '["Se pide por WhatsApp", "Se emite solo al aprobar el examen final", "Se compra aparte", "Al inscribirse"]', 1),
  (v_exam, 6, '¿Cómo puede un empleador comprobar que tu certificado es real?',
   '["Llamando al instructor", "En Verificar, con el código o el QR", "No se puede", "Pidiendo el PDF original"]', 1),
  (v_exam, 7, 'Como maestro, ¿qué pasa después de enviar un curso a revisión?',
   '["Se publica sin revisar", "El administrador lo aprueba y publica, o lo devuelve con comentarios", "Se borra", "Se vende a otra empresa"]', 1),
  (v_exam, 8, '¿Qué opción protege mejor tus videos dentro de la plataforma?',
   '["Subir el video a un enlace público", "Subir video protegido", "Enviar el video por correo", "Ninguna"]', 1),
  (v_exam, 9, 'Una empresa quiere capacitar a su equipo. ¿Cómo agrega a las personas?',
   '["En Alumnos: importa correos o inscribe a una persona y cada una acepta su invitación", "Comparte su contraseña", "No puede agregar personas", "Les pide crear otra empresa"]', 0),
  (v_exam, 10, '¿Dónde descarga una empresa el avance de su equipo en Excel?',
   '["En Informes", "En Cupones", "En Verificar", "En Mi formación académica"]', 0);

  raise notice 'Curso creado: /cursos/como-usar-la-plataforma';
end $$;
