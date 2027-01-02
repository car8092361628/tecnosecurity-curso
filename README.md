# TecnoSecurity · Plataforma de cursos

Plataforma propia para publicar cursos de tecnología y seguridad, con lecciones en video, avance del alumno y certificados verificables con código único y QR.

## Qué incluye (fase 1)

- Página de inicio con catálogo de cursos publicados
- Página de cada curso con temario y lecciones en video (YouTube, Vimeo u otro enlace)
- Registro e inicio de sesión de alumnos (correo y contraseña)
- Avance del alumno: lecciones vistas y barra de progreso
- Mi cuenta: cursos empezados y certificados, con descarga en PDF y botón para agregarlo a LinkedIn
- Certificados en PDF con código único (`TS-XXXX-XXXX`), QR y vigencia de 2 años
- Página pública de verificación: auténtico y vigente, vencido o revocado
- Descarga del PDF con código + primer apellido
- Panel de administración: crear y editar cursos y lecciones, publicar, emitir certificados (manualmente o a alumnos que terminaron), revocar

## Tecnología

- [Next.js](https://nextjs.org) 16 (App Router) + Tailwind CSS
- [Supabase](https://supabase.com): base de datos Postgres, usuarios y seguridad por filas
- `pdf-lib` y `qrcode` para generar los certificados

## Cómo ponerla en marcha

1. Crea un proyecto gratis en [supabase.com](https://supabase.com).
2. En Supabase, abre **SQL Editor**, pega el contenido de [`supabase/schema.sql`](supabase/schema.sql) y ejecútalo. Después haz lo mismo con [`supabase/multiempresa.sql`](supabase/multiempresa.sql) luego con [`supabase/examenes.sql`](supabase/examenes.sql) luego con [`supabase/instructores.sql`](supabase/instructores.sql) luego con [`supabase/catalogo.sql`](supabase/catalogo.sql) luego con [`supabase/creador.sql`](supabase/creador.sql) (este también crea el bucket privado `course-files` en Storage) luego con [`supabase/empresas.sql`](supabase/empresas.sql) luego con [`supabase/evaluacion.sql`](supabase/evaluacion.sql) (crea también el bucket privado `submissions` para las entregas) luego con [`supabase/panel.sql`](supabase/panel.sql) luego con [`supabase/cobros.sql`](supabase/cobros.sql) luego con [`supabase/contacto.sql`](supabase/contacto.sql) (solicitudes de la página para empresas) luego con [`supabase/registro.sql`](supabase/registro.sql) (registro y validación de empresas e instructores; crea el bucket privado `application-files`) luego con [`supabase/academico.sql`](supabase/academico.sql) (formación académica; crea el bucket privado `academic-files`) luego con [`supabase/roles-marca.sql`](supabase/roles-marca.sql) (rol Instructor por empresa y logo subido; crea el bucket público `tenant-logos`) luego con [`supabase/validaciones.sql`](supabase/validaciones.sql) (verificación del correo, revalidación anual, denuncias y calidad) y por último con [`supabase/mejoras.sql`](supabase/mejoras.sql) (índices y ajustes de rendimiento), seguido de [`supabase/01_permisos.sql`](supabase/01_permisos.sql) y [`supabase/02_inscripciones_examenes.sql`](supabase/02_inscripciones_examenes.sql), [`supabase/03_invitaciones_y_permisos.sql`](supabase/03_invitaciones_y_permisos.sql) [`supabase/04_correo_verificado_y_mfa.sql`](supabase/04_correo_verificado_y_mfa.sql), [`supabase/05_pagos_y_datos_publicos.sql`](supabase/05_pagos_y_datos_publicos.sql), [`supabase/06_revision_auditoria_y_archivos.sql`](supabase/06_revision_auditoria_y_archivos.sql), [`supabase/07_limite_de_visitas.sql`](supabase/07_limite_de_visitas.sql) [`supabase/08_transferencias.sql`](supabase/08_transferencias.sql) y [`supabase/09_carrito.sql`](supabase/09_carrito.sql) en ese orden (antes del 04, el 05 y el 06, lee su encabezado: el 04 exige «Confirm email» y la app autenticadora, y el 05 va justo antes de publicar la app). La lista completa y en orden está en [`supabase/orden.txt`](supabase/orden.txt). Si vuelves a ejecutar `mejoras.sql` u otro script anterior, reaplica los scripts de endurecimiento al final. En una base ya existente, realiza un respaldo y valida los cambios en una base aislada antes de aplicarlos. No vuelvas a ejecutar `schema.sql` después de `multiempresa.sql`. Opcional: [`supabase/curso-ejemplo.sql`](supabase/curso-ejemplo.sql) crea un curso gratis de muestra ("Ciberseguridad básica para el trabajo", 7 lecciones y examen) para probar todo el recorrido del alumno.
3. Copia `.env.example` como `.env.local` y completa `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` (en Supabase: **Project Settings → API**).
4. Instala y arranca:

   ```bash
   npm install
   npm run dev
   ```

5. Abre http://localhost:3000, regístrate y conviértete en administrador ejecutando en el SQL Editor:

   ```sql
   update public.profiles set is_admin = true, is_super_admin = true
   where id = (select id from auth.users where lower(email) = 'TU-CORREO');
   insert into public.memberships (user_id, tenant_id, role)
   select u.id, t.id, 'admin' from auth.users u, public.tenants t
   where lower(u.email) = 'TU-CORREO' and t.slug = 'tecnosecurity'
   on conflict (user_id, tenant_id) do update set role = 'admin';
   ```

6. Entra a **Administrar** para crear tu primer curso.

> Si quieres que los alumnos entren sin confirmar su correo mientras pruebas, desactiva **Confirm email** en Supabase → Authentication → Providers → Email.

## Varias empresas (multiempresa)

La plataforma puede servir a varias empresas a la vez. Cada empresa tiene su propio sitio, nombre, logo, colores, cursos, alumnos y certificados, y nunca ve los datos de las demás (lo garantiza la seguridad por filas de Supabase).

- **Cómo se reconoce la empresa:** por la dirección con la que se entra al sitio.
  1. Un dominio registrado para la empresa (por ejemplo `cursos.acme.com` o `acme-cursos.vercel.app`).
  2. Un subdominio de `ROOT_DOMAIN` (si defines `ROOT_DOMAIN=tudominio.com`, entonces `acme.tudominio.com` abre la empresa `acme`).
  3. Cualquier otra dirección abre la empresa principal (`DEFAULT_TENANT_SLUG`, por defecto `tecnosecurity`).
- **Roles:**
  - *Superadministrador* (el dueño de la plataforma): en **Administrar → Todas las empresas** crea empresas, les asigna dominios y las suspende.
  - *Administrador de empresa*: en **Administrar → Mi empresa** cambia nombre, logo, colores, textos de portada y prefijo de certificados, y nombra a otros administradores. También gestiona sus cursos y certificados.
  - *Alumno*: se registra en el sitio de la empresa y queda inscrito en ella.
- **Dar de alta una empresa:**
  1. En **Todas las empresas**, crea la empresa con su dirección interna (por ejemplo `acme`) y su dominio.
  2. En Vercel, agrega ese mismo dominio al proyecto (**Settings → Domains**). Sirve un dominio propio de la empresa o uno gratis tipo `acme-cursos.vercel.app`. Con `ROOT_DOMAIN` y un dominio comodín (`*.tudominio.com`) no hace falta agregar cada uno.
  3. El administrador de la empresa se registra en su sitio y tú lo nombras administrador (o lo pones al crear la empresa si ya tiene cuenta).
- Si los alumnos confirman su correo, agrega los dominios de las empresas en Supabase → Authentication → URL Configuration → **Redirect URLs** (por ejemplo `https://*.vercel.app/**`).

## Exámenes y certificado automático

- En **Administrar → curso → Examen final** configuras la nota mínima, el tiempo por intento, los intentos permitidos (2 por defecto), la modalidad y las horas del certificado, y cargas las preguntas de opción múltiple.
- El alumno ve el examen en la página del curso cuando terminó todas las lecciones. El tiempo corre en el servidor: si se acaba, el examen se entrega solo, y una entrega fuera de plazo vale 0.
- La nota se calcula en la base de datos; el navegador nunca recibe las respuestas correctas. Al aprobar se emite el certificado con QR al instante, con el prefijo de la empresa.
- En la tabla de resultados puedes **dar otro intento** a un alumno que reprobó.
- `examenes.sql` se puede volver a ejecutar sin perder datos.

## Cobros (PayPal y tarjeta)

Cada curso tiene un precio en dólares (0 = gratis). El alumno paga con el botón de PayPal, que también acepta tarjeta de débito o crédito sin crear cuenta. El servidor crea la orden con el precio de la base de datos, confirma el cobro con PayPal y recién entonces inscribe al alumno. El contenido de las lecciones solo lo ven los inscritos (o las de vista previa).

El alumno puede pagar un curso directo o juntar hasta 20 en el **carrito** (`/carrito`) y pagarlos en una sola orden. El carrito vive en una cookie del navegador (solo los ids; el precio siempre sale de la base) y funciona antes de iniciar sesión. En `payments` cada curso es una fila y las de una misma compra comparten `provider_order_id`: así la comisión, el cupón y la devolución van por curso ([`supabase/09_carrito.sql`](supabase/09_carrito.sql)). Un cupón descuenta en cada curso para el que sirve y gasta un uso por curso.

Para devolver un curso usa **Admin → Ventas → Devolver** (solo el administrador general). Si devuelves una parte de un carrito desde la página de PayPal, PayPal no dice de qué curso es: si el monto coincide con un único curso se quita ese; si no, se reparte entre todos y nadie pierde el acceso.

Un reembolso total quita la inscripción; uno parcial la conserva y recalcula la comisión del instructor. El certificado ya emitido no se anula solo: hazlo en **Admin → Certificados** si corresponde.

**Ventas** y **Cupones** son solo del administrador general (el dinero llega a su cuenta). El administrador de una empresa gestiona su marca, cursos, personas, informes y certificados. Para ver las ventas de una empresa: **Todas las empresas → Entrar a su sitio → Ventas**.

De cada venta, el instructor recibe el porcentaje que fijes en **Admin → Ventas** (70% por defecto) y el resto queda para la plataforma. Los cursos sin instructor dejan el 100% a la plataforma. Tú pagas a cada instructor por PayPal a su correo y registras el pago en esa misma página; el instructor ve sus ventas y su saldo en **Instructor → Mis ventas**.

### Pago por transferencia (WhatsApp)

En **Admin → Ventas** escribe tu WhatsApp con código de país. Desde ese momento, el alumno con sesión ve **Pagar por transferencia (WhatsApp)** en los cursos de pago: recibe un código (`TR-XXXXXX`) y se abre WhatsApp con el mensaje escrito. La solicitud aparece en **Transferencias por confirmar**; al pulsar **Confirmar pago** se registra la venta con su comisión y el alumno queda inscrito. **Anular** quita el curso, pero el dinero lo devuelves tú desde el banco. Sin número, la opción no se muestra. Requiere `08_transferencias.sql`.

### Configurar PayPal (una sola vez)

1. Entra a [developer.paypal.com](https://developer.paypal.com) con tu cuenta PayPal (de preferencia una cuenta Business) → **Apps & Credentials** → pestaña **Sandbox** → **Create App**. Copia el **Client ID** y el **Secret**.
2. En la app, en **Webhooks** → **Add Webhook**, pon `https://TU-SITIO/api/paypal/webhook` y marca `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.REFUNDED` y `PAYMENT.CAPTURE.REVERSED`. Copia el **Webhook ID**.
3. En Supabase → **Project Settings → API Keys**, copia la clave **service_role / secret**. No la compartas con nadie.
4. En Vercel → tu proyecto → **Settings → Environment Variables**, agrega: `PAYPAL_ENV=sandbox`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID` y `SUPABASE_SERVICE_ROLE_KEY`. Luego **Redeploy**.
5. Prueba una compra con una cuenta de comprador de prueba (Sandbox → **Accounts**).
6. Para la conciliación diaria (`/api/cron/pagos`, programada en `vercel.json`), agrega en Vercel la variable `CRON_SECRET` solo en Production con un texto al azar de 32 caracteres o más. Cada día compara los pagos con PayPal: inscribe a quien pagó y no quedó inscrito y aplica los reembolsos cuyo aviso no llegó. Sin esa variable no se ejecuta.
7. Para cobrar de verdad, repite los pasos 1 y 2 en la pestaña **Live**, cambia las variables y pon `PAYPAL_ENV=live`.

## Creador de cursos

- El temario se arma en secciones. Las lecciones y las secciones se reordenan arrastrando (o con las flechas ↑ ↓) y se guarda con "Guardar orden".
- Tipos de lección: video (YouTube/Vimeo o un MP4 subido), lectura, archivo descargable y clase en vivo (enlace de Zoom/Meet/YouTube y fecha, que cada alumno ve en su hora local).
- Los archivos se suben directo a Supabase Storage, al bucket privado `course-files` (máximo 50 MB por archivo, el límite del plan gratis). Los alumnos los ven con enlaces temporales de 1 hora.
- "Vista previa gratis": la lección se puede ver con cuenta pero sin inscribirse. Las demás lecciones piden inscripción.
- Cada lección tiene preguntas y respuestas para los inscritos; las respuestas de quien edita el curso llevan la etiqueta "Instructor" y puede borrar mensajes.

## Evaluación

- **Banco de preguntas al azar**: en el examen, "Preguntas por intento" saca esa cantidad al azar del banco, distinta en cada intento (vacío: todas, en orden aleatorio).
- **Tareas**: lección de tipo «Tarea» con enunciado y fecha límite. El alumno entrega texto o un archivo (bucket privado `submissions`, máximo 50 MB) y puede cambiarla hasta que tenga nota. Entregar cuenta como lección vista.
- **Calificaciones** (botón en el panel del curso): libro de calificaciones con avance, nota de cada tarea, promedio, examen y certificado; entregas por calificar con nota de 0 a 100 y comentario; descarga en CSV para Excel.
- **Lecciones en orden**: opción del curso para que cada lección se abra después de completar las anteriores.
- **Calendario** (`/calendario`): clases en vivo y fechas de entrega del alumno, en su hora local.

## Empresas: cursos del catálogo, grupos e informes

- **Cursos del catálogo para empresas**: el superadministrador entra a *Todas las empresas → N del catálogo* y habilita cursos publicados de otras empresas o instructores, con cupos o sin límite. Esos cursos aparecen en el sitio de la empresa junto a los suyos; sus alumnos ven las lecciones, rinden el examen y obtienen el certificado.
- **Alumnos** (*Admin → Alumnos*): importar con un CSV (`correo, nombre, apellido, grupo`, coma o punto y coma). Quien ya tiene cuenta entra de inmediato; los demás quedan invitados y entran solos al registrarse con ese correo.
- **Grupos**: al asignar un curso a un grupo, todos sus integrantes quedan inscritos, también los que entren después. Se respetan los cupos.
- **Informes** (*Admin → Informes*): avance por persona y curso (lecciones, nota del examen, certificado), con filtros por curso, grupo y estado, y descarga en CSV para Excel.

## Panel general (superadministrador)

En **Admin → Panel general** (`/admin/general`), solo para el superadministrador, requiere [`supabase/panel.sql`](supabase/panel.sql):

- **Resumen**: usuarios, alumnos activos, visitas, errores, empresas, cursos, instructores, inscripciones, certificados y exámenes; lo que está por atender (cursos en revisión, instructores por aprobar) y gráficos de los últimos 30 días.
- **Tráfico**: visitas y visitantes por día, páginas más vistas, de dónde llegan, dispositivos y empresas, por 7, 30 o 90 días y por empresa. Se cuenta cada página abierta en el navegador con un identificador anónimo (sin correos ni datos personales); el panel de administración no cuenta.
- **Errores**: los errores del navegador y del servidor (`src/instrumentation.ts`), con su detalle técnico; se marcan como resueltos o se quitan. "Limpiar datos antiguos" quita visitas de más de 180 días y errores resueltos de más de 30.
- **Usuarios** y **Cursos** de todas las empresas, con búsqueda y filtros.

## Catálogo y reseñas

- `/cursos` es el catálogo: búsqueda por texto, categorías, filtros por nivel y duración, y orden por más populares, mejor valorados o más recientes.
- La página de cada curso funciona como página de venta: video de presentación, qué aprenderás, requisitos, nivel, horas, estrellas y número de alumnos.
- El alumno se inscribe gratis en un clic. Solo los inscritos pueden dejar una reseña (una por curso, de 1 a 5 estrellas); el nombre que se muestra sale de su perfil.
- El administrador crea las categorías en `/admin/categorias`. El instructor elige categoría, nivel, horas, idioma y video al editar su curso.

## Instructores

- Cualquier persona con cuenta puede pedir ser instructor en **Enseñar** (`/ensenar`).
- El administrador aprueba o rechaza las solicitudes en **Administrar → Revisión**. Un rechazo lleva un motivo, y el instructor puede corregir su perfil y volver a enviarlo.
- El instructor aprobado crea cursos en su panel (`/instructor`), con lecciones y examen final, y los **envía a revisión**. No puede publicarlos por su cuenta: la base de datos lo impide.
- El administrador aprueba el curso (se publica) o lo devuelve con comentarios.
- Cada instructor tiene un perfil público en `/instructores/<nombre>`, y su tarjeta aparece en la página de sus cursos.

## Página para empresas

`/empresas` presenta la plataforma a empresas (beneficios, cómo empezar, preguntas frecuentes) con un formulario de contacto. Las solicitudes se ven en **Admin → Panel general → Contactos**, donde se marcan como contactadas o cerradas y se agregan notas. Requiere [`supabase/contacto.sql`](supabase/contacto.sql). El formulario limita los envíos (3 por correo al día y 30 por hora) y tiene un campo trampa para robots.

### Registro y validación de empresas e instructores

`/registro` deja que una empresa o un instructor independiente se registre sola. Cada solicitud pasa por los estados Borrador → Enviada → En revisión → Aprobada, Rechazada o Requiere corrección (y una aprobada puede quedar Suspendida).

- **Identificación única:** país + tipo + número (NIT, CI, RUC, RUT, CUIT, RFC, NIF u otro), con formato revisado por país y sin repetirse entre solicitudes vivas del mismo tipo.
- **Documentos privados** en el bucket `application-files`: identificación, foto con la cédula y, según el caso, matrícula de comercio, carta de autorización (si la empresa usa un correo gratuito) o lección de muestra en video (instructores).
- **Revisión** en **Admin → Panel general → Registros**: filtros por estado, tipo y país, lista de control, decisión con motivo obligatorio al rechazar, pedir corrección o suspender, e historial de quién hizo qué.
- **Al aprobar:** una empresa recibe su espacio con el solicitante como administrador; un instructor queda aprobado en el sitio donde se registró. Suspender desactiva la empresa o el instructor.

Requiere [`supabase/registro.sql`](supabase/registro.sql).

### Formación académica

En **Mi cuenta → Mi formación académica** cada persona carga títulos (nivel, carrera, institución, país, año), certificaciones (entidad, año, vencimiento, código o enlace de verificación) y experiencia (cargo, empresa, fechas), cada uno con un documento privado de hasta 5 MB.

- Es obligatoria (al menos un registro) para enviar la solicitud de instructor independiente.
- El administrador general marca cada registro como verificado desde la solicitud. Si la persona cambia un registro verificado, vuelve a quedar sin verificar.
- El perfil público del instructor muestra solo la formación verificada y vigente, sin documentos. Una certificación vencida deja de mostrarse y se avisa 30 días antes.
- El administrador de una empresa ve la formación de su gente en **Informes → Formación de las personas**.

Requiere [`supabase/academico.sql`](supabase/academico.sql), después de `registro.sql`.

### Roles y marca de cada empresa

En **Admin → Mi empresa** el administrador de la empresa:

- **Asigna roles por correo:**
  - Administrador: gestiona todo.
  - Instructor: crea y edita sus cursos de la empresa, que el administrador aprueba antes de publicar, y no gestiona personas.
  - Alumno.
- Siempre queda al menos un administrador: nadie puede quitarse a sí mismo ni dejar a la empresa sin administradores.
- **Sube su logo** (PNG, JPG, WebP o SVG, máximo 1 MB) al bucket público `tenant-logos`.
- **Elige una de 9 paletas** o sus propios colores, con vista previa en vivo y un aviso si el texto blanco se lee mal sobre los colores elegidos.

Requiere [`supabase/roles-marca.sql`](supabase/roles-marca.sql), después de `academico.sql`. Si vuelves a ejecutar `multiempresa.sql`, ejecuta otra vez `roles-marca.sql`, porque redefine la asignación de roles.

## Validaciones adicionales

- **Correo de contacto verificado:** en el formulario de registro, la persona pide un código de 6 dígitos y lo escribe. Vence en 15 minutos, admite 5 intentos y 5 envíos por día. El superadministrador decide en **Panel general → Registros** si es obligatorio para enviar la solicitud. Necesita en Vercel `RESEND_API_KEY`, `EMAIL_FROM` (con el dominio verificado en [Resend](https://resend.com)) y `SUPABASE_SERVICE_ROLE_KEY`. Sin eso, la opción queda apagada y el correo se revisa a mano.
- **Teléfono:** no hay servicio de SMS; el administrador lo confirma por llamada o WhatsApp antes de marcar la casilla de identidad.
- **Revalidación anual:** al aprobar, la cuenta vence en un año. Desde 30 días antes, la persona ve en su solicitud el botón "Mis datos siguen vigentes". Si pasan 30 días del vencimiento sin confirmar, la cuenta se suspende sola al abrir la bandeja de Registros.
- **Denuncias:** enlace "Denunciar" en la página de cada curso y en el perfil de cada instructor (requiere cuenta; hasta 5 por día). Se revisan en **Panel general → Denuncias**.
- **Calidad:** la misma pestaña marca a los instructores con promedio menor a 3 (10 reseñas o más) o más del 10% de reembolsos (10 ventas o más).

Requiere [`supabase/validaciones.sql`](supabase/validaciones.sql), después de `roles-marca.sql`.

## Idiomas (español, inglés, portugués y francés)

- Las páginas del alumno cambian de idioma según el país desde donde se visita (cabecera `x-vercel-ip-country` de Vercel). Si no se conoce el país, se usa el idioma del navegador; si tampoco sirve, español. En países que no están en las listas de `src/i18n/config.ts` se usa inglés.
- El selector del menú manda sobre el país y se recuerda un año en ese navegador (cookie `ts_idioma`).
- Los buscadores ven siempre español.
- No se traducen: el contenido que escriben instructores y empresas (títulos, lecciones, exámenes), el PDF del certificado, los correos, los paneles de administración e instructor, los formularios de registro de empresas e instructores, ni los textos legales.
- Textos en `src/i18n/packs/`: un archivo por idioma, y otro `.client.ts` para los componentes del navegador. Al agregar un texto, TypeScript avisa si falta en algún idioma.
- Para agregar un idioma, sigue los pasos escritos al inicio de `src/i18n/config.ts`. No hace falta SQL.

## Seguridad de la operación

- **Cursos aprobados que cambian:** si el instructor cambia el precio, los textos, las lecciones o el examen, el curso vuelve a **Admin → Revisión**. Los inscritos siguen con acceso; no se ofrece a nadie nuevo hasta aprobarlo. El orden, las fechas y el enlace de una clase en vivo no cuentan.
- **Auditoría:** **Admin → Panel general → Auditoría** muestra quién cambió roles, certificados, pagos, comisiones, cupones y publicación. No se puede editar ni borrar desde la plataforma.
- **Archivos privados:** se descargan por `/api/archivo`, que comprueba que el contenido corresponda a su tipo. No es un antivirus.
- **Documentos de solicitudes:** `/api/cron/documentos` borra cada día los vencidos. Los plazos están en [`src/lib/retencion.ts`](src/lib/retencion.ts) y se muestran en la política de privacidad.
- **Servicios externos:** un video, pago o script de otro sitio se agrega en [`src/lib/csp.ts`](src/lib/csp.ts); si no, el navegador lo bloquea.
- **Staging igual a producción:** ejecuta [`supabase/huella.sql`](supabase/huella.sql) en las dos bases y compara las huellas antes y después de cada cambio de SQL.

## Revisión automática

Cada PR pasa por GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): tipos, lint y compilación, y todos los SQL aplicados en orden dos veces sobre un Postgres limpio (con las imitaciones de Supabase de `supabase/tests/`).

## Publicar en internet

Lo más simple es [Vercel](https://vercel.com) (plan gratis): importa este repositorio, agrega las variables de `.env.example` y despliega. El enlace del QR de cada certificado usa la dirección del sitio de la empresa que lo emitió.

### Cloudflare Workers (en preparación)

El mismo código también compila para Cloudflare Workers con [vinext](https://vinext.dev). Vercel sigue siendo el sitio publicado hasta terminar la migración.

- `npm run build:vinext` compila y `npm run start:vinext` lo abre en la computadora.
- `cloudflare.config.ts`: nombre, tareas diarias y claves privadas (se cargan en Cloudflare, nunca en el repositorio).
- `worker/`: entrada del sitio. Fija la dirección real de la visita y ejecuta las tareas diarias.
- Las variables `NEXT_PUBLIC_*` deben existir al compilar, y también `ROOT_DOMAIN` y `DEFAULT_TENANT_SLUG` si se usan.
- Ensayo: con `ENSAYO=1` y `DATA_BACKEND=d1` al compilar sale una copia de prueba sin tareas diarias, fuera de los buscadores y que solo exige `AUTH_SECRET`. Así no puede enviar correos, cobrar ni tocar los videos reales. `CLAVES_CARGADAS=GOOGLE_CLIENT_ID,GOOGLE_CLIENT_SECRET` agrega las claves que se quieran probar (lista en `worker/claves.ts`). El ensayo siempre usa PayPal Sandbox.
- Publicar el ensayo: en GitHub, Actions > "Publicar ensayo en Cloudflare" > Run workflow. Crea las tablas que falten y publica la copia en `workers.dev`. Para probar Google, correos o PayPal, carga antes sus claves en Cloudflare (Workers > `tecnosecurity-curso` > Settings > Variables and Secrets, tipo Secret): la tarea las detecta sola. Necesita el secreto `CLOUDFLARE_API_TOKEN`, con permiso para editar Workers, D1 y R2.
- Publicar el sitio definitivo: Actions > "Publicar el sitio definitivo en Cloudflare" > Run workflow, escribiendo `PUBLICAR`. Usa el mismo Worker: la copia pasa a ser el sitio real, con tareas diarias. Se detiene si falta una clave (`PAYPAL_ENV` y las de Bunny son opcionales) y crea sola `CRON_SECRET`. Desde entonces "Publicar ensayo" y "Copiar datos" se niegan a correr. El dominio se conecta a mano en Cloudflare (Workers & Pages > `tecnosecurity-curso` > Domains); no lo declares en `cloudflare.config.ts`, porque cada publicación quitaría los que no estén en la lista.
- Datos del ensayo: Actions > "Copiar datos al ensayo de Cloudflare" > Run workflow (`d1/traer-datos.mjs`). Solo lee Supabase y copia tablas, cuentas y archivos; si algo falla, la base de la copia queda como estaba. Necesita el secreto temporal `SUPABASE_ACCESS_TOKEN` (solo lectura, solo el proyecto `tecnosecurity`). No copia las sesiones abiertas ni las apps autenticadoras. Hay que quitar esta tarea cuando Cloudflare sea el sitio principal, porque reemplaza sus datos.
- `d1/migrations/`: tablas para la base nueva (D1), equivalentes a las de `supabase/`. El sitio las usa solo en Cloudflare y si se compila con `DATA_BACKEND=d1`; sin eso, y siempre en Vercel, los datos, las cuentas y los archivos siguen en Supabase.
- `src/lib/d1/permisos.ts`: qué filas puede ver y cambiar cada persona. D1 no lo controla por sí sola: toda consulta hecha en nombre de alguien debe llevar estas condiciones. Un cambio de permisos en `supabase/` se repite aquí.
- `d1/migrations/0002_acciones_automaticas.sql` y `src/lib/d1/escritura.ts`: lo que la base hace sola al guardar (cupos, revisión de cursos, campos protegidos, auditoría). Toda escritura pasa por `escritura.ts`; nunca se escribe en D1 directamente. Los datos de la base anterior se cargan después de `0001` y antes de `0002`, para que no se disparen las reglas. Las contraseñas y las cuentas de Google van en `accounts`, después de `0003`.
- `src/lib/d1/consultas.ts` (informes) y `src/lib/d1/acciones.ts` (exámenes, pagos, miembros, solicitudes): las funciones de la base, con los mismos nombres y respuestas. Las que escriben leen primero y guardan todo junto al final; si otra persona cambió algo mientras tanto, empiezan de nuevo (`transaccion.ts`). Un cambio en una función de `supabase/` se repite aquí.
- `src/lib/d1/cliente.ts`: responde `.from(...)` y `.rpc(...)` igual que supabase-js, para que las páginas no cambien. Solo entiende lo que el sitio usa hoy: una consulta con otra forma da error `PGRST100`, y una relación nueva entre tablas se agrega en `RELATIONS`. `conexion.ts` decide cuándo se usa.
- `src/lib/cuentas/`: registro, entrada, recuperación, segundo paso y Google sobre D1, con [Better Auth](https://better-auth.com). `motor.ts` lo configura, `sesion.ts` responde las mismas llamadas que `supabase.auth` (con límite de intentos) y `sitio.ts` lo une a las páginas y a los correos de Resend. Necesita `AUTH_SECRET`; si se cambia, se cierran todas las sesiones y hay que volver a activar las apps autenticadoras. Las contraseñas que vienen de Supabase sirven y pasan al formato nuevo al usarse.
- Google: la dirección de vuelta es `<NEXT_PUBLIC_SITE_URL>/api/auth/callback/google` para todas las empresas; esa ruta devuelve a cada persona al sitio donde empezó.
- `src/lib/archivos/almacen.ts` y `src/lib/d1/archivos.ts`: los archivos en R2, con las mismas llamadas que `supabase.storage`. R2 guarda el contenido con la clave `<bucket>/<ruta>` y la tabla `stored_files` su registro; los permisos, tamaños y tipos de cada bucket están en `BUCKETS` y deben coincidir con `supabase/`. El navegador sube con `PUT /api/almacen`, los archivos privados se abren con un enlace firmado que vence (usa `AUTH_SECRET`) y los logos están en `/logos/`.
- Con `DATA_BACKEND=d1` el sitio no necesita ninguna variable de Supabase. Las visitas y los errores del navegador llegan a `/api/avisos`.
- `tests/archivos.test.mjs` prueba los archivos en los motores locales de D1 y R2, y `tests/d1/archivos.mjs` compara sus permisos con los de Supabase.
- `tests/cuentas.test.mjs` prueba las cuentas completas en el motor de D1, sin salir a internet.
- `tests/d1/cliente.mjs` hace las consultas del sitio contra PostgREST (el servicio que usa Supabase) y contra D1, y compara las respuestas. Necesita el programa `postgrest` (variable `POSTGREST`).
- `tests/d1/consultas.mjs` y `tests/d1/acciones.mjs` llaman a esas funciones en las dos bases y comparan respuestas y datos guardados.
- `tests/d1/escritura.mjs` hace miles de cambios iguales en las dos bases y compara lo que queda guardado (`DETALLE=20` muestra las diferencias).
- `tests/d1/equivalencia.mjs` compara ambas bases con datos ficticios (`MUESTRA=1` prueba todas las combinaciones). Necesita un Postgres local con los SQL aplicados, como en la revisión automática.

## Próximas fases

- **Fase 2 (siguiente):** cobros (según el país: Mercado Pago, Stripe u otro) y correos automáticos.
- **Fase 3:** renovación de certificados, clases en vivo con asistencia, tutores, patrocinadores y blog.
