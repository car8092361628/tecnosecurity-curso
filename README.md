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
2. En Supabase, abre **SQL Editor**, pega el contenido de [`supabase/schema.sql`](supabase/schema.sql) y ejecútalo.
3. Copia `.env.example` como `.env.local` y completa `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` (en Supabase: **Project Settings → API**).
4. Instala y arranca:

   ```bash
   npm install
   npm run dev
   ```

5. Abre http://localhost:3000, regístrate y conviértete en administrador ejecutando en el SQL Editor:

   ```sql
   insert into public.profiles (id, is_admin)
   select id, true from auth.users where lower(email) = 'TU-CORREO'
   on conflict (id) do update set is_admin = true;
   ```

6. Entra a **Administrar** para crear tu primer curso.

> Si quieres que los alumnos entren sin confirmar su correo mientras pruebas, desactiva **Confirm email** en Supabase → Authentication → Providers → Email.

## Publicar en internet

Lo más simple es [Vercel](https://vercel.com) (plan gratis): importa este repositorio, agrega las tres variables de `.env.example` (con `NEXT_PUBLIC_SITE_URL` igual a tu dominio, porque va dentro del QR) y despliega.

## Próximas fases

- **Fase 2:** exámenes en línea con 2 intentos, certificado automático al aprobar, cobros (Mercado Pago o Stripe) y correos automáticos.
- **Fase 3:** renovación de certificados, clases en vivo con asistencia, tutores, patrocinadores y blog.
