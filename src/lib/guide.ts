/** Contenido de la guía de la plataforma (/ayuda) y del recorrido guiado del menú. */

export type GuideRole = "alumno" | "maestro" | "empresa";

export type GuideStep = {
  id: string;
  title: string;
  body: string;
  href?: string;
  link?: string;
};

export type GuideSection = { title: string; steps: GuideStep[] };

export type GuideFaq = { q: string; a: string };

export type GuideTrack = {
  role: GuideRole;
  label: string;
  intro: string;
  sections: GuideSection[];
  faqs: GuideFaq[];
};

export const GUIDE_ROLES: GuideRole[] = ["alumno", "maestro", "empresa"];

export const isGuideRole = (v: unknown): v is GuideRole => typeof v === "string" && (GUIDE_ROLES as string[]).includes(v);

export const GUIDE: Record<GuideRole, GuideTrack> = {
  alumno: {
    role: "alumno",
    label: "Alumno",
    intro: "Cómo encontrar un curso, estudiar, aprobar el examen y descargar su certificado verificable.",
    sections: [
      {
        title: "Empezar",
        steps: [
          { id: "cuenta", title: "Cree su cuenta", body: "Pulse Entrar y elija Crear cuenta. Al registrarse elija el tipo Alumno. Si una empresa le invitó, use el mismo correo de la invitación.", href: "/login?mode=registro", link: "Crear cuenta" },
          { id: "invitacion", title: "Acepte las invitaciones de su empresa", body: "Si su empresa le invitó, verá un aviso arriba de la página y en Mi cuenta. Al aceptarla tendrá acceso a sus cursos privados.", href: "/mi-cuenta", link: "Ir a Mi cuenta" },
          { id: "perfil", title: "Revise su nombre", body: "El certificado sale con el nombre y apellido de su perfil. Revíselos antes de terminar un curso.", href: "/mi-cuenta", link: "Ir a Mi cuenta" },
        ],
      },
      {
        title: "Estudiar",
        steps: [
          { id: "catalogo", title: "Busque un curso", body: "En Cursos están todos los cursos publicados. Abra uno para ver el temario, el instructor y el precio.", href: "/cursos", link: "Ver cursos" },
          { id: "inscribirse", title: "Inscríbase o compre", body: "Los cursos gratis se abren con un clic. Los de pago se compran con PayPal o tarjeta, uno a uno o varios juntos en el carrito; si aparece la opción, también por transferencia, escribiendo por WhatsApp. Si tiene un cupón, escríbalo antes de pagar.", href: "/cursos", link: "Ver cursos" },
          { id: "lecciones", title: "Avance lección por lección", body: "Dentro del curso verá las secciones y lecciones. Marque cada lección como completada para que su avance quede guardado.", href: "/mi-cuenta", link: "Mis cursos" },
          { id: "calendario", title: "No se pierda las clases en vivo", body: "En Calendario aparecen las clases en vivo y las fechas de entrega de sus cursos.", href: "/calendario", link: "Abrir calendario" },
        ],
      },
      {
        title: "Certificarse",
        steps: [
          { id: "examen", title: "Apruebe el examen final", body: "Cuando termine las lecciones se habilita el examen. Al aprobarlo, el certificado se emite solo.", href: "/mi-cuenta", link: "Mis cursos" },
          { id: "certificado", title: "Descargue su certificado", body: "En Mi cuenta, sección Mis certificados, puede descargar el PDF y compartirlo en LinkedIn.", href: "/mi-cuenta", link: "Mis certificados" },
          { id: "verificar", title: "Compártalo con confianza", body: "Cada certificado tiene un código y un QR. Cualquier persona puede comprobarlo en Verificar.", href: "/verificar", link: "Verificar un certificado" },
        ],
      },
    ],
    faqs: [
      { q: "No veo los cursos de mi empresa", a: "Acepte la invitación desde Mi cuenta con el mismo correo al que llegó. Si entró por un enlace de la empresa, siga usando ese enlace o el dominio de su empresa." },
      { q: "Mi nombre sale mal en el certificado", a: "Corrija su nombre en Mi cuenta y pida al administrador de su empresa que vuelva a emitirlo." },
      { q: "Pagué pero no tengo acceso", a: "Si pagó por transferencia, el acceso se abre cuando confirmamos el dinero en el banco. Con PayPal se abre cuando PayPal confirma el pago, normalmente en segundos. Si pasan varios minutos, escriba al soporte con el número de su pago." },
    ],
  },
  maestro: {
    role: "maestro",
    label: "Maestro",
    intro: "Cómo registrarse como instructor, crear un curso profesional, enviarlo a revisión y cobrar sus ventas.",
    sections: [
      {
        title: "Registrarse como instructor",
        steps: [
          { id: "registro", title: "Envíe su solicitud", body: "En Enseñar pulse Empezar mi registro. Complete su identificación, su foto y su cuenta PayPal (debe estar a su nombre).", href: "/ensenar", link: "Ir a Enseñar" },
          { id: "formacion", title: "Agregue su formación", body: "Suba sus títulos, certificaciones y experiencia. Con ellos aprobamos su solicitud y recibe la insignia de verificado.", href: "/mi-cuenta/formacion", link: "Mi formación" },
          { id: "aprobacion", title: "Espere la aprobación", body: "El administrador revisa su solicitud. Cuando la apruebe, en el menú aparecerá Instructor y podrá ver sus primeros pasos.", href: "/primeros-pasos", link: "Primeros pasos" },
        ],
      },
      {
        title: "Crear un curso",
        steps: [
          { id: "nuevo", title: "Cree el curso", body: "En su panel de Instructor, en Nuevo curso, escriba el título y pulse Crear curso. Luego complete la descripción, la portada, el precio y la modalidad.", href: "/instructor", link: "Abrir mi panel" },
          { id: "temario", title: "Arme el temario", body: "Organice el curso en secciones y lecciones. El editor tiene negritas, listas, tablas, enlaces e imágenes, con vista previa.", href: "/instructor", link: "Mis cursos" },
          { id: "videos", title: "Suba sus videos", body: "Use Subir video protegido para que el video solo se vea dentro de la plataforma, con marca de agua del alumno.", href: "/instructor", link: "Mis cursos" },
          { id: "examen", title: "Prepare el examen final", body: "Agregue preguntas y la nota mínima. Quien apruebe recibe el certificado automáticamente.", href: "/instructor", link: "Mis cursos" },
          { id: "revision", title: "Envíe el curso a revisión", body: "Cuando esté listo, envíelo a revisión. El administrador lo aprueba y se publica, o se lo devuelve con comentarios.", href: "/instructor", link: "Mis cursos" },
        ],
      },
      {
        title: "Vender y seguir a sus alumnos",
        steps: [
          { id: "cupones", title: "Ofrezca descuentos", body: "Pida al administrador de la academia un cupón para su curso, con porcentaje o monto y fecha de vencimiento." },
          { id: "ventas", title: "Revise sus ventas", body: "En Mis ventas ve cada venta y lo que le corresponde. Los pagos llegan a su cuenta PayPal.", href: "/instructor/ventas", link: "Mis ventas" },
          { id: "perfil", title: "Cuide su perfil público", body: "Su perfil público muestra su foto, su biografía y sus cursos. Un perfil completo vende más.", href: "/ensenar", link: "Editar mi perfil" },
        ],
      },
    ],
    faqs: [
      { q: "Mi curso no aparece en el catálogo", a: "Solo se publican los cursos aprobados en Revisión. Revise si se lo devolvieron con comentarios." },
      { q: "¿Pueden descargar mis videos?", a: "Los videos protegidos usan enlaces que vencen a las 2 horas y llevan la marca de agua con el correo del alumno, lo que desalienta copiarlos." },
      { q: "¿Cómo cobro?", a: "Cada venta se paga con PayPal. Su cuenta PayPal debe estar a su nombre, igual que su documento de identidad." },
    ],
  },
  empresa: {
    role: "empresa",
    label: "Empresa",
    intro: "Cómo dejar listo el sitio de su empresa, cargar cursos privados, invitar a su equipo y seguir su avance.",
    sections: [
      {
        title: "Configurar su sitio",
        steps: [
          { id: "solicitud", title: "Registre su empresa", body: "Cree su cuenta, elija Empresa y complete la solicitud con su RNC o registro. Cuando la aprobemos, tendrá su propio sitio.", href: "/registro/empresa", link: "Registrar empresa" },
          { id: "marca", title: "Ponga su marca", body: "En Mi empresa suba su logo y elija una paleta de colores. Su sitio y sus certificados saldrán con su nombre.", href: "/admin/empresa", link: "Mi empresa" },
          { id: "dominio", title: "Use su dominio (opcional)", body: "Puede usar su propio dominio. Mientras tanto, su sitio funciona con su enlace /e/ de la plataforma.", href: "/admin/empresa", link: "Mi empresa" },
        ],
      },
      {
        title: "Cursos y equipo",
        steps: [
          { id: "cursos", title: "Cree o elija cursos", body: "En Cursos cree sus cursos privados o tome cursos del catálogo. Los cursos de su empresa no se comparten con otras empresas.", href: "/admin", link: "Cursos" },
          { id: "invitar", title: "Invite a sus participantes", body: "En Alumnos importe una lista de correos o inscriba a una persona. Cada una recibe una invitación para aceptar.", href: "/admin/alumnos", link: "Alumnos" },
          { id: "grupos", title: "Organice grupos", body: "Cree grupos por área o turno para inscribirlos juntos y ver su avance por separado.", href: "/admin/alumnos", link: "Grupos" },
          { id: "roles", title: "Asigne roles", body: "En Mi empresa, Equipo y roles, nombre a otros administradores o instructores internos.", href: "/admin/empresa", link: "Equipo y roles" },
          { id: "revision", title: "Revise los cursos de sus instructores", body: "En Revisión aprueba o devuelve los cursos y las solicitudes de instructores.", href: "/admin/revision", link: "Revisión" },
        ],
      },
      {
        title: "Medir y certificar",
        steps: [
          { id: "informes", title: "Siga el avance", body: "En Informes ve el avance de cada persona y puede descargarlo en Excel (CSV).", href: "/admin/reportes", link: "Informes" },
          { id: "certificados", title: "Emita certificados", body: "Los certificados salen solos al aprobar el examen. También puede emitirlos a mano en Certificados.", href: "/admin/certificados", link: "Certificados" },
          { id: "ventas", title: "Venda y use cupones", body: "Si vende cursos, en Ventas ve los cobros y en Cupones crea descuentos.", href: "/admin/cupones", link: "Cupones" },
        ],
      },
    ],
    faqs: [
      { q: "¿Mis certificados salen con mi empresa?", a: "Sí. Salen con su nombre y logo, y con su razón social y RNC cuando estén cargados." },
      { q: "Un participante no recibió la invitación", a: "Pídale que entre con el mismo correo; la invitación aparece también en Mi cuenta. Revise la carpeta de spam." },
      { q: "¿Puedo tener más de un administrador?", a: "Sí, asígnelos en Mi empresa, Equipo y roles. Siempre queda al menos un administrador." },
    ],
  },
};

export type TourStep = { target: string; title: string; body: string };

/** Pasos del recorrido sobre el menú. Cada `target` es un atributo data-tour del encabezado. */
export function tourSteps(role: GuideRole): TourStep[] {
  const steps: TourStep[] = [
    { target: "cursos", title: "Cursos", body: "Aquí está el catálogo. Abra un curso para ver su temario e inscribirse." },
    { target: "mi-cuenta", title: "Mi cuenta", body: "Sus cursos, su avance, sus invitaciones y sus certificados para descargar." },
    { target: "calendario", title: "Calendario", body: "Las clases en vivo y las fechas de entrega de sus cursos." },
  ];
  if (role === "maestro") steps.push({ target: "instructor", title: "Su panel de instructor", body: "Cree cursos, arme el temario, suba videos y vea sus ventas." });
  if (role === "empresa") steps.push({ target: "admin", title: "Administrar", body: "Su marca, sus cursos, sus participantes, los informes y los certificados de su empresa." });
  steps.push({ target: "verificar", title: "Verificar", body: "Cualquier persona puede comprobar aquí un certificado con su código o QR." });
  steps.push({ target: "ayuda", title: "Ayuda", body: "La guía paso a paso para su rol. Desde ahí puede repetir este recorrido cuando quiera." });
  return steps;
}
