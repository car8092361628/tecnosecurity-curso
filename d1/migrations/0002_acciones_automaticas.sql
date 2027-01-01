-- Lo que la base hace sola al guardar: impedir cambios no válidos, devolver cursos a revisión, inscribir a los
-- grupos y anotar la auditoría. Equivale a los disparadores de supabase/*.sql.
--
-- D1 no sabe quién escribe, así que src/lib/d1/escritura.ts lo anota en `contexto` al empezar cada lote y lo
-- borra al terminar. Un lote es una sola transacción y D1 ejecuta uno a la vez: nadie ve el contexto de otro.
-- user_id vacío significa que escribe el servidor, no una persona.
--
-- SQLite no permite que un disparador corrija la fila antes de guardarla. Esa parte (por ejemplo, que un
-- instructor no pueda aprobarse a sí mismo) está en escritura.ts.

CREATE TABLE contexto (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  user_id TEXT,
  mfa INTEGER NOT NULL DEFAULT 0 CHECK (mfa IN (0, 1)),
  -- Solicitud que la propia persona está enviando a revisión en este lote.
  enviando_solicitud TEXT
) STRICT;
INSERT INTO contexto (id) VALUES (1);

-- escritura.ts inserta aquí un 0 si la fila no cumple los permisos: la restricción falla y el lote se deshace.
-- transaccion.ts inserta un -1 si alguien cambió mientras tanto los datos que ya había leído.
CREATE TABLE guardia (
  permiso INTEGER NOT NULL CONSTRAINT permiso_denegado CHECK (permiso <> 0) CONSTRAINT lectura_cambiada CHECK (permiso <> -1)
) STRICT;

-- Quién escribe y qué administra. Las mismas condiciones que src/lib/d1/permisos.ts.
CREATE VIEW actor AS
SELECT user_id, mfa, enviando_solicitud,
  mfa = 1 AND EXISTS (SELECT 1 FROM profiles p WHERE p.id = contexto.user_id AND p.is_super_admin = 1) AS super_admin
FROM contexto;

CREATE VIEW actor_empresas AS
SELECT t.id AS tenant_id FROM tenants t, actor a
WHERE a.super_admin = 1
  OR (a.mfa = 1 AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = a.user_id AND m.tenant_id = t.id AND m.role = 'admin'));

CREATE VIEW actor_cursos AS
SELECT c.id AS course_id FROM courses c, actor a
WHERE c.tenant_id IN (SELECT tenant_id FROM actor_empresas)
  OR (a.mfa = 1 AND c.instructor_id = a.user_id AND EXISTS (
    SELECT 1 FROM instructors i WHERE i.user_id = a.user_id AND i.tenant_id = c.tenant_id AND i.status = 'approved'));

CREATE VIEW cursos_por_empresa AS
SELECT id AS course_id, tenant_id FROM courses
UNION
SELECT course_id, tenant_id FROM course_licenses;

CREATE VIEW actor_inscripciones AS
SELECT e.course_id FROM contexto x
JOIN enrollments e ON e.user_id = x.user_id
JOIN courses c ON c.id = e.course_id AND c.published = 1
JOIN tenants titular ON titular.id = c.tenant_id AND titular.active = 1
JOIN tenants t ON t.id = e.tenant_id AND t.active = 1
JOIN memberships m ON m.tenant_id = e.tenant_id AND m.user_id = e.user_id
JOIN cursos_por_empresa ce ON ce.course_id = e.course_id AND ce.tenant_id = e.tenant_id;

-- --- Empresas y personas ------------------------------------------------------------------------------

CREATE TRIGGER tenants_campos_protegidos BEFORE UPDATE ON tenants
WHEN (SELECT user_id IS NOT NULL AND super_admin = 0 FROM actor)
BEGIN
  SELECT RAISE(ABORT, 'Solo el superadministrador puede cambiar la dirección, el estado o el registro libre de la empresa')
  WHERE NEW.slug <> OLD.slug OR NEW.active <> OLD.active OR NEW.open_signup <> OLD.open_signup;
  SELECT RAISE(ABORT, 'Solo el superadministrador puede cambiar la razón social o la identificación de la empresa')
  WHERE NEW.legal_name <> OLD.legal_name OR NEW.id_type <> OLD.id_type OR NEW.id_number <> OLD.id_number;
END;

CREATE TRIGGER profiles_campos_protegidos BEFORE UPDATE ON profiles
WHEN (NEW.is_super_admin <> OLD.is_super_admin OR NEW.is_admin <> OLD.is_admin)
  AND (SELECT user_id IS NOT NULL AND super_admin = 0 FROM actor)
BEGIN
  SELECT RAISE(ABORT, 'Sin permiso');
END;

-- Al borrar la empresa entera se borran sus membresías: eso sí se permite.
CREATE TRIGGER memberships_un_administrador_al_cambiar BEFORE UPDATE ON memberships
WHEN OLD.role = 'admin' AND NOT (NEW.role = 'admin' AND NEW.tenant_id = OLD.tenant_id)
  AND (SELECT user_id IS NOT NULL AND super_admin = 0 FROM actor)
  AND EXISTS (SELECT 1 FROM tenants WHERE id = OLD.tenant_id)
  AND NOT EXISTS (SELECT 1 FROM memberships WHERE tenant_id = OLD.tenant_id AND role = 'admin' AND user_id <> OLD.user_id)
BEGIN
  SELECT RAISE(ABORT, 'La empresa debe tener al menos un administrador');
END;

CREATE TRIGGER memberships_un_administrador_al_borrar BEFORE DELETE ON memberships
WHEN OLD.role = 'admin'
  AND (SELECT user_id IS NOT NULL AND super_admin = 0 FROM actor)
  AND EXISTS (SELECT 1 FROM tenants WHERE id = OLD.tenant_id)
  AND NOT EXISTS (SELECT 1 FROM memberships WHERE tenant_id = OLD.tenant_id AND role = 'admin' AND user_id <> OLD.user_id)
BEGIN
  SELECT RAISE(ABORT, 'La empresa debe tener al menos un administrador');
END;

-- --- Solicitudes de registro --------------------------------------------------------------------------

CREATE TRIGGER applications_ya_enviada BEFORE UPDATE ON applications
WHEN OLD.status NOT IN ('draft', 'needs_changes')
  AND (SELECT user_id IS NOT NULL AND super_admin = 0 AND enviando_solicitud IS NOT OLD.id FROM actor)
BEGIN
  SELECT RAISE(ABORT, 'La solicitud ya fue enviada: espera la respuesta del administrador');
END;

CREATE TRIGGER applications_historial_alta AFTER INSERT ON applications
BEGIN
  INSERT INTO application_events (application_id, actor, action) VALUES (NEW.id, (SELECT user_id FROM contexto), 'created');
END;

CREATE TRIGGER applications_historial_cambio AFTER UPDATE ON applications
WHEN NEW.status <> OLD.status
BEGIN
  INSERT INTO application_events (application_id, actor, action, note) VALUES (
    NEW.id, (SELECT user_id FROM contexto), NEW.status,
    CASE WHEN NEW.status IN ('rejected', 'needs_changes', 'suspended', 'approved') THEN NEW.decision_note ELSE '' END);
END;

-- Al borrar una empresa, sus solicitudes quedan sin empresa. Los demás cambios ya traen la hora de escritura.ts.
CREATE TRIGGER applications_sin_empresa AFTER UPDATE OF tenant_id ON applications
WHEN NEW.tenant_id IS NULL AND OLD.tenant_id IS NOT NULL AND NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE applications SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

-- La empresa aprobada recibe la razón social y la identificación de su solicitud.
CREATE TRIGGER applications_identidad_alta AFTER INSERT ON applications
WHEN NEW.kind = 'company' AND NEW.status = 'approved' AND NEW.tenant_id IS NOT NULL AND NEW.id_number <> ''
BEGIN
  UPDATE tenants SET legal_name = substr(coalesce(nullif(NEW.legal_name, ''), legal_name), 1, 160), id_type = NEW.id_type, id_number = NEW.id_number
  WHERE id = NEW.tenant_id;
END;

CREATE TRIGGER applications_identidad_cambio AFTER UPDATE OF status, tenant_id ON applications
WHEN NEW.kind = 'company' AND NEW.status = 'approved' AND NEW.tenant_id IS NOT NULL AND NEW.id_number <> ''
BEGIN
  UPDATE tenants SET legal_name = substr(coalesce(nullif(NEW.legal_name, ''), legal_name), 1, 160), id_type = NEW.id_type, id_number = NEW.id_number
  WHERE id = NEW.tenant_id;
END;

-- --- Cursos -------------------------------------------------------------------------------------------

CREATE TRIGGER courses_categoria_alta BEFORE INSERT ON courses
WHEN NEW.category_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM categories WHERE id = NEW.category_id AND tenant_id = NEW.tenant_id)
BEGIN
  SELECT RAISE(ABORT, 'Categoría no válida');
END;

CREATE TRIGGER courses_categoria_cambio BEFORE UPDATE OF category_id, tenant_id ON courses
WHEN NEW.category_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM categories WHERE id = NEW.category_id AND tenant_id = NEW.tenant_id)
BEGIN
  SELECT RAISE(ABORT, 'Categoría no válida');
END;

CREATE TRIGGER courses_revision BEFORE UPDATE ON courses
WHEN NEW.review_status <> OLD.review_status AND NEW.review_status <> 'review'
  AND (SELECT user_id FROM contexto) IS NOT NULL AND NEW.tenant_id NOT IN (SELECT tenant_id FROM actor_empresas)
BEGIN
  SELECT RAISE(ABORT, 'Solo puedes enviar el curso a revisión');
END;

CREATE TRIGGER course_licenses_alta BEFORE INSERT ON course_licenses
WHEN EXISTS (SELECT 1 FROM courses WHERE id = NEW.course_id AND tenant_id = NEW.tenant_id)
BEGIN
  SELECT RAISE(ABORT, 'El curso ya es de esta empresa');
END;

CREATE TRIGGER course_licenses_cambio BEFORE UPDATE ON course_licenses
WHEN EXISTS (SELECT 1 FROM courses WHERE id = NEW.course_id AND tenant_id = NEW.tenant_id)
BEGIN
  SELECT RAISE(ABORT, 'El curso ya es de esta empresa');
END;

CREATE TRIGGER lessons_referencias_alta BEFORE INSERT ON lessons
BEGIN
  SELECT RAISE(ABORT, 'Sección no válida')
  WHERE NEW.section_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sections WHERE id = NEW.section_id AND course_id = NEW.course_id);
  SELECT RAISE(ABORT, 'Archivo no válido')
  WHERE substr(NEW.file_path || '/', 1, length(NEW.course_id) + 1) <> NEW.course_id || '/';
END;

CREATE TRIGGER lessons_referencias_cambio BEFORE UPDATE OF section_id, file_path, course_id ON lessons
BEGIN
  SELECT RAISE(ABORT, 'Sección no válida')
  WHERE NEW.section_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sections WHERE id = NEW.section_id AND course_id = NEW.course_id);
  SELECT RAISE(ABORT, 'Archivo no válido')
  WHERE substr(NEW.file_path || '/', 1, length(NEW.course_id) + 1) <> NEW.course_id || '/';
END;

-- Si cambia el contenido de un curso aprobado y no lo cambió un administrador, el curso vuelve a revisión.
CREATE TRIGGER sections_a_revision_insert AFTER INSERT ON sections
BEGIN
  UPDATE courses SET review_status = 'review'
  WHERE id = NEW.course_id AND review_status = 'approved' AND (SELECT user_id FROM contexto) IS NOT NULL
    AND tenant_id NOT IN (SELECT tenant_id FROM actor_empresas);
END;

CREATE TRIGGER sections_a_revision_update AFTER UPDATE ON sections
WHEN NEW.id IS NOT OLD.id
  OR NEW.course_id IS NOT OLD.course_id
  OR NEW.title IS NOT OLD.title
  OR NEW.created_at IS NOT OLD.created_at
BEGIN
  UPDATE courses SET review_status = 'review'
  WHERE id = NEW.course_id AND review_status = 'approved' AND (SELECT user_id FROM contexto) IS NOT NULL
    AND tenant_id NOT IN (SELECT tenant_id FROM actor_empresas);
END;

CREATE TRIGGER sections_a_revision_delete AFTER DELETE ON sections
BEGIN
  UPDATE courses SET review_status = 'review'
  WHERE id = OLD.course_id AND review_status = 'approved' AND (SELECT user_id FROM contexto) IS NOT NULL
    AND tenant_id NOT IN (SELECT tenant_id FROM actor_empresas);
END;

CREATE TRIGGER lessons_a_revision_insert AFTER INSERT ON lessons
BEGIN
  UPDATE courses SET review_status = 'review'
  WHERE id = NEW.course_id AND review_status = 'approved' AND (SELECT user_id FROM contexto) IS NOT NULL
    AND tenant_id NOT IN (SELECT tenant_id FROM actor_empresas);
END;

CREATE TRIGGER lessons_a_revision_update AFTER UPDATE ON lessons
WHEN NEW.id IS NOT OLD.id
  OR NEW.course_id IS NOT OLD.course_id
  OR NEW.title IS NOT OLD.title
  OR NEW.content IS NOT OLD.content
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.kind IS NOT OLD.kind
  OR NEW.file_path IS NOT OLD.file_path
  OR NEW.file_name IS NOT OLD.file_name
  OR NEW.is_preview IS NOT OLD.is_preview
  -- El enlace de una clase en vivo cambia en cada clase.
  OR (NEW.video_url IS NOT OLD.video_url AND NOT (NEW.kind = 'en_vivo' AND OLD.kind = 'en_vivo'))
BEGIN
  UPDATE courses SET review_status = 'review'
  WHERE id = NEW.course_id AND review_status = 'approved' AND (SELECT user_id FROM contexto) IS NOT NULL
    AND tenant_id NOT IN (SELECT tenant_id FROM actor_empresas);
END;

CREATE TRIGGER lessons_a_revision_delete AFTER DELETE ON lessons
BEGIN
  UPDATE courses SET review_status = 'review'
  WHERE id = OLD.course_id AND review_status = 'approved' AND (SELECT user_id FROM contexto) IS NOT NULL
    AND tenant_id NOT IN (SELECT tenant_id FROM actor_empresas);
END;

CREATE TRIGGER exams_a_revision_insert AFTER INSERT ON exams
BEGIN
  UPDATE courses SET review_status = 'review'
  WHERE id = NEW.course_id AND review_status = 'approved' AND (SELECT user_id FROM contexto) IS NOT NULL
    AND tenant_id NOT IN (SELECT tenant_id FROM actor_empresas);
END;

CREATE TRIGGER exams_a_revision_update AFTER UPDATE ON exams
WHEN NEW.id IS NOT OLD.id
  OR NEW.course_id IS NOT OLD.course_id
  OR NEW.title IS NOT OLD.title
  OR NEW.instructions IS NOT OLD.instructions
  OR NEW.pass_score IS NOT OLD.pass_score
  OR NEW.time_limit_minutes IS NOT OLD.time_limit_minutes
  OR NEW.max_attempts IS NOT OLD.max_attempts
  OR NEW.requires_lessons IS NOT OLD.requires_lessons
  OR NEW.modality IS NOT OLD.modality
  OR NEW.hours IS NOT OLD.hours
  OR NEW.published IS NOT OLD.published
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.questions_per_attempt IS NOT OLD.questions_per_attempt
BEGIN
  UPDATE courses SET review_status = 'review'
  WHERE id = NEW.course_id AND review_status = 'approved' AND (SELECT user_id FROM contexto) IS NOT NULL
    AND tenant_id NOT IN (SELECT tenant_id FROM actor_empresas);
END;

CREATE TRIGGER exams_a_revision_delete AFTER DELETE ON exams
BEGIN
  UPDATE courses SET review_status = 'review'
  WHERE id = OLD.course_id AND review_status = 'approved' AND (SELECT user_id FROM contexto) IS NOT NULL
    AND tenant_id NOT IN (SELECT tenant_id FROM actor_empresas);
END;

CREATE TRIGGER exam_questions_a_revision_insert AFTER INSERT ON exam_questions
BEGIN
  UPDATE courses SET review_status = 'review'
  WHERE id = (SELECT course_id FROM exams WHERE id = NEW.exam_id) AND review_status = 'approved' AND (SELECT user_id FROM contexto) IS NOT NULL
    AND tenant_id NOT IN (SELECT tenant_id FROM actor_empresas);
END;

CREATE TRIGGER exam_questions_a_revision_update AFTER UPDATE ON exam_questions
WHEN NEW.id IS NOT OLD.id
  OR NEW.exam_id IS NOT OLD.exam_id
  OR NEW.prompt IS NOT OLD.prompt
  OR NEW.options IS NOT OLD.options
  OR NEW.correct_index IS NOT OLD.correct_index
  OR NEW.created_at IS NOT OLD.created_at
BEGIN
  UPDATE courses SET review_status = 'review'
  WHERE id = (SELECT course_id FROM exams WHERE id = NEW.exam_id) AND review_status = 'approved' AND (SELECT user_id FROM contexto) IS NOT NULL
    AND tenant_id NOT IN (SELECT tenant_id FROM actor_empresas);
END;

CREATE TRIGGER exam_questions_a_revision_delete AFTER DELETE ON exam_questions
BEGIN
  UPDATE courses SET review_status = 'review'
  WHERE id = (SELECT course_id FROM exams WHERE id = OLD.exam_id) AND review_status = 'approved' AND (SELECT user_id FROM contexto) IS NOT NULL
    AND tenant_id NOT IN (SELECT tenant_id FROM actor_empresas);
END;

-- --- Inscripciones ------------------------------------------------------------------------------------

-- Si ya está inscrito, decide la clave única: así "no hacer nada si existe" no choca con los cupos.
CREATE TRIGGER enrollments_condiciones BEFORE INSERT ON enrollments
WHEN NOT EXISTS (SELECT 1 FROM enrollments WHERE user_id = NEW.user_id AND course_id = NEW.course_id)
BEGIN
  SELECT RAISE(ABORT, 'Este curso no está disponible en esta empresa')
  WHERE NOT EXISTS (SELECT 1 FROM cursos_por_empresa WHERE course_id = NEW.course_id AND tenant_id = NEW.tenant_id);
  SELECT RAISE(ABORT, 'No quedan cupos para este curso en la empresa')
  FROM course_licenses l WHERE l.tenant_id = NEW.tenant_id AND l.course_id = NEW.course_id
    AND l.seats <= (SELECT count(*) FROM enrollments WHERE tenant_id = NEW.tenant_id AND course_id = NEW.course_id);
  SELECT RAISE(ABORT, 'Este curso está en revisión. Intenta más tarde')
  WHERE (SELECT user_id FROM contexto) IS NOT NULL
    AND EXISTS (SELECT 1 FROM courses WHERE id = NEW.course_id AND review_status IN ('review', 'returned'));
END;

-- Entrar a un grupo inscribe en sus cursos. Lo que no se puede (sin cupos, sin publicar, en revisión) se omite.
CREATE TRIGGER group_members_inscribir AFTER INSERT ON group_members
BEGIN
  SELECT RAISE(ABORT, 'Esa persona no es miembro de la empresa')
  WHERE NOT EXISTS (SELECT 1 FROM memberships m JOIN groups g ON g.tenant_id = m.tenant_id WHERE g.id = NEW.group_id AND m.user_id = NEW.user_id);
  INSERT INTO enrollments (user_id, course_id, tenant_id)
  SELECT NEW.user_id, c.id, g.tenant_id
  FROM groups g
  JOIN group_courses gc ON gc.group_id = g.id
  JOIN courses c ON c.id = gc.course_id AND c.published = 1
  JOIN cursos_por_empresa ce ON ce.course_id = c.id AND ce.tenant_id = g.tenant_id
  LEFT JOIN course_licenses l ON l.course_id = c.id AND l.tenant_id = g.tenant_id
  WHERE g.id = NEW.group_id
    AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id = NEW.user_id AND e.course_id = c.id)
    AND (l.seats IS NULL OR l.seats > (SELECT count(*) FROM enrollments e WHERE e.tenant_id = g.tenant_id AND e.course_id = c.id))
    AND ((SELECT user_id FROM contexto) IS NULL OR c.review_status NOT IN ('review', 'returned'));
END;

CREATE TRIGGER group_courses_inscribir AFTER INSERT ON group_courses
BEGIN
  SELECT RAISE(ABORT, 'Este curso no está disponible en esta empresa')
  WHERE NOT EXISTS (SELECT 1 FROM cursos_por_empresa ce JOIN groups g ON g.tenant_id = ce.tenant_id WHERE g.id = NEW.group_id AND ce.course_id = NEW.course_id);
  INSERT INTO enrollments (user_id, course_id, tenant_id)
  SELECT user_id, course_id, tenant_id FROM (
    SELECT gm.user_id, c.id AS course_id, g.tenant_id, row_number() OVER (ORDER BY gm.rowid) AS turno,
      l.seats - (SELECT count(*) FROM enrollments e WHERE e.tenant_id = g.tenant_id AND e.course_id = c.id) AS cupos
    FROM groups g
    JOIN group_members gm ON gm.group_id = g.id
    JOIN courses c ON c.id = NEW.course_id AND c.published = 1
    LEFT JOIN course_licenses l ON l.course_id = c.id AND l.tenant_id = g.tenant_id
    WHERE g.id = NEW.group_id
      AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id = gm.user_id AND e.course_id = c.id)
      AND ((SELECT user_id FROM contexto) IS NULL OR c.review_status NOT IN ('review', 'returned'))
  ) WHERE cupos IS NULL OR turno <= cupos;
END;

-- --- Tareas -------------------------------------------------------------------------------------------

CREATE TRIGGER assignment_submissions_alta BEFORE INSERT ON assignment_submissions
BEGIN
  SELECT RAISE(ABORT, 'Esta lección no es una tarea') WHERE NOT EXISTS (SELECT 1 FROM lessons WHERE id = NEW.lesson_id AND kind = 'tarea');
  SELECT RAISE(ABORT, 'Solo puedes entregar tus propias tareas') WHERE NEW.user_id IS NOT (SELECT user_id FROM contexto);
  SELECT RAISE(ABORT, 'Primero inscríbete en el curso') WHERE NEW.course_id NOT IN (SELECT course_id FROM actor_inscripciones);
  SELECT RAISE(ABORT, 'Archivo no válido')
  WHERE substr(NEW.file_path, 1, length(NEW.course_id || NEW.user_id) + 2) <> NEW.course_id || '/' || NEW.user_id || '/';
END;

CREATE TRIGGER assignment_submissions_cambio BEFORE UPDATE ON assignment_submissions
BEGIN
  SELECT RAISE(ABORT, 'No se puede cambiar la lección ni el alumno de una entrega')
  WHERE NEW.lesson_id <> OLD.lesson_id OR NEW.user_id <> OLD.user_id;
  SELECT RAISE(ABORT, 'Esta lección no es una tarea') WHERE NOT EXISTS (SELECT 1 FROM lessons WHERE id = NEW.lesson_id AND kind = 'tarea');
  SELECT CASE
    WHEN NEW.user_id IS NOT (SELECT user_id FROM contexto) THEN RAISE(ABORT, 'Solo puedes entregar tus propias tareas')
    WHEN NEW.course_id NOT IN (SELECT course_id FROM actor_inscripciones) THEN RAISE(ABORT, 'Primero inscríbete en el curso')
    WHEN OLD.grade IS NOT NULL THEN RAISE(ABORT, 'La tarea ya fue calificada')
    WHEN substr(NEW.file_path, 1, length(NEW.course_id || NEW.user_id) + 2) <> NEW.course_id || '/' || NEW.user_id || '/' THEN RAISE(ABORT, 'Archivo no válido')
  END WHERE NEW.course_id NOT IN (SELECT course_id FROM actor_cursos);
END;

-- --- Auditoría ----------------------------------------------------------------------------------------

CREATE TRIGGER audit_log_sin_cambios BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'El registro de auditoría no se puede modificar');
END;

CREATE TRIGGER audit_log_sin_borrados BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'El registro de auditoría no se puede modificar');
END;

-- `changes` guarda [antes, después] de cada dato que cambió. Las altas y bajas normales de alumnos no se anotan.
CREATE TRIGGER certificates_auditoria_insert AFTER INSERT ON certificates
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.tenant_id, 'certificates', NEW.id, 'insert',
    json_object('code', NEW.code, 'user_id', NEW.user_id, 'course_title', NEW.course_title, 'modality', NEW.modality, 'hours', NEW.hours, 'issued_at', NEW.issued_at, 'expires_at', NEW.expires_at, 'revoked', json(CASE NEW.revoked WHEN 1 THEN 'true' ELSE 'false' END), 'first_name', '(dato personal)', 'last_name', '(dato personal)'));
END;

CREATE TRIGGER certificates_auditoria_update AFTER UPDATE ON certificates
WHEN NEW.code IS NOT OLD.code OR NEW.user_id IS NOT OLD.user_id OR NEW.course_title IS NOT OLD.course_title OR NEW.modality IS NOT OLD.modality OR NEW.hours IS NOT OLD.hours OR NEW.issued_at IS NOT OLD.issued_at OR NEW.expires_at IS NOT OLD.expires_at OR NEW.revoked IS NOT OLD.revoked OR NEW.first_name IS NOT OLD.first_name OR NEW.last_name IS NOT OLD.last_name
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.tenant_id, 'certificates', NEW.id, 'update',
    (SELECT json_group_object(n.key, json(CASE WHEN n.key IN ('first_name', 'last_name') THEN json_quote('(dato personal)') ELSE json_array(json(antes -> n.fullkey), json(despues -> n.fullkey)) END))
      FROM (SELECT json_object('code', OLD.code, 'user_id', OLD.user_id, 'course_title', OLD.course_title, 'modality', OLD.modality, 'hours', OLD.hours, 'issued_at', OLD.issued_at, 'expires_at', OLD.expires_at, 'revoked', json(CASE OLD.revoked WHEN 1 THEN 'true' ELSE 'false' END), 'first_name', OLD.first_name, 'last_name', OLD.last_name) AS antes,
        json_object('code', NEW.code, 'user_id', NEW.user_id, 'course_title', NEW.course_title, 'modality', NEW.modality, 'hours', NEW.hours, 'issued_at', NEW.issued_at, 'expires_at', NEW.expires_at, 'revoked', json(CASE NEW.revoked WHEN 1 THEN 'true' ELSE 'false' END), 'first_name', NEW.first_name, 'last_name', NEW.last_name) AS despues), json_each(despues) n
      WHERE antes -> n.fullkey IS NOT despues -> n.fullkey));
END;

CREATE TRIGGER certificates_auditoria_delete AFTER DELETE ON certificates
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), OLD.tenant_id, 'certificates', OLD.id, 'delete',
    json_object('code', OLD.code, 'user_id', OLD.user_id, 'course_title', OLD.course_title, 'modality', OLD.modality, 'hours', OLD.hours, 'issued_at', OLD.issued_at, 'expires_at', OLD.expires_at, 'revoked', json(CASE OLD.revoked WHEN 1 THEN 'true' ELSE 'false' END), 'first_name', '(dato personal)', 'last_name', '(dato personal)'));
END;

CREATE TRIGGER coupons_auditoria_insert AFTER INSERT ON coupons
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.tenant_id, 'coupons', NEW.id, 'insert',
    json_object('code', NEW.code, 'course_id', NEW.course_id, 'percent_off', NEW.percent_off, 'amount_off_cents', NEW.amount_off_cents, 'max_uses', NEW.max_uses, 'expires_at', NEW.expires_at, 'active', json(CASE NEW.active WHEN 1 THEN 'true' ELSE 'false' END)));
END;

CREATE TRIGGER coupons_auditoria_update AFTER UPDATE ON coupons
WHEN NEW.code IS NOT OLD.code OR NEW.course_id IS NOT OLD.course_id OR NEW.percent_off IS NOT OLD.percent_off OR NEW.amount_off_cents IS NOT OLD.amount_off_cents OR NEW.max_uses IS NOT OLD.max_uses OR NEW.expires_at IS NOT OLD.expires_at OR NEW.active IS NOT OLD.active
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.tenant_id, 'coupons', NEW.id, 'update',
    (SELECT json_group_object(n.key, json(json_array(json(antes -> n.fullkey), json(despues -> n.fullkey))))
      FROM (SELECT json_object('code', OLD.code, 'course_id', OLD.course_id, 'percent_off', OLD.percent_off, 'amount_off_cents', OLD.amount_off_cents, 'max_uses', OLD.max_uses, 'expires_at', OLD.expires_at, 'active', json(CASE OLD.active WHEN 1 THEN 'true' ELSE 'false' END)) AS antes,
        json_object('code', NEW.code, 'course_id', NEW.course_id, 'percent_off', NEW.percent_off, 'amount_off_cents', NEW.amount_off_cents, 'max_uses', NEW.max_uses, 'expires_at', NEW.expires_at, 'active', json(CASE NEW.active WHEN 1 THEN 'true' ELSE 'false' END)) AS despues), json_each(despues) n
      WHERE antes -> n.fullkey IS NOT despues -> n.fullkey));
END;

CREATE TRIGGER coupons_auditoria_delete AFTER DELETE ON coupons
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), OLD.tenant_id, 'coupons', OLD.id, 'delete',
    json_object('code', OLD.code, 'course_id', OLD.course_id, 'percent_off', OLD.percent_off, 'amount_off_cents', OLD.amount_off_cents, 'max_uses', OLD.max_uses, 'expires_at', OLD.expires_at, 'active', json(CASE OLD.active WHEN 1 THEN 'true' ELSE 'false' END)));
END;

CREATE TRIGGER courses_auditoria_update AFTER UPDATE ON courses
WHEN NEW.title IS NOT OLD.title OR NEW.published IS NOT OLD.published OR NEW.review_status IS NOT OLD.review_status OR NEW.price_cents IS NOT OLD.price_cents OR NEW.instructor_id IS NOT OLD.instructor_id
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.tenant_id, 'courses', NEW.id, 'update',
    (SELECT json_group_object(n.key, json(json_array(json(antes -> n.fullkey), json(despues -> n.fullkey))))
      FROM (SELECT json_object('title', OLD.title, 'published', json(CASE OLD.published WHEN 1 THEN 'true' ELSE 'false' END), 'review_status', OLD.review_status, 'price_cents', OLD.price_cents, 'instructor_id', OLD.instructor_id) AS antes,
        json_object('title', NEW.title, 'published', json(CASE NEW.published WHEN 1 THEN 'true' ELSE 'false' END), 'review_status', NEW.review_status, 'price_cents', NEW.price_cents, 'instructor_id', NEW.instructor_id) AS despues), json_each(despues) n
      WHERE antes -> n.fullkey IS NOT despues -> n.fullkey));
END;

CREATE TRIGGER courses_auditoria_delete AFTER DELETE ON courses
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), OLD.tenant_id, 'courses', OLD.id, 'delete',
    json_object('title', OLD.title, 'published', json(CASE OLD.published WHEN 1 THEN 'true' ELSE 'false' END), 'review_status', OLD.review_status, 'price_cents', OLD.price_cents, 'instructor_id', OLD.instructor_id));
END;

CREATE TRIGGER instructors_auditoria_update AFTER UPDATE ON instructors
WHEN NEW.status IS NOT OLD.status OR NEW.payout_email IS NOT OLD.payout_email
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.tenant_id, 'instructors', NEW.user_id, 'update',
    (SELECT json_group_object(n.key, json(CASE WHEN n.key IN ('payout_email') THEN json_quote('(dato personal)') ELSE json_array(json(antes -> n.fullkey), json(despues -> n.fullkey)) END))
      FROM (SELECT json_object('status', OLD.status, 'payout_email', OLD.payout_email) AS antes,
        json_object('status', NEW.status, 'payout_email', NEW.payout_email) AS despues), json_each(despues) n
      WHERE antes -> n.fullkey IS NOT despues -> n.fullkey));
END;

CREATE TRIGGER instructors_auditoria_delete AFTER DELETE ON instructors
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), OLD.tenant_id, 'instructors', OLD.user_id, 'delete',
    json_object('status', OLD.status, 'payout_email', '(dato personal)'));
END;

CREATE TRIGGER memberships_auditoria_insert AFTER INSERT ON memberships
WHEN NEW.role <> 'student'
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.tenant_id, 'memberships', NEW.user_id, 'insert',
    json_object('user_id', NEW.user_id, 'role', NEW.role));
END;

CREATE TRIGGER memberships_auditoria_update AFTER UPDATE ON memberships
WHEN NEW.user_id IS NOT OLD.user_id OR NEW.role IS NOT OLD.role
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.tenant_id, 'memberships', NEW.user_id, 'update',
    (SELECT json_group_object(n.key, json(json_array(json(antes -> n.fullkey), json(despues -> n.fullkey))))
      FROM (SELECT json_object('user_id', OLD.user_id, 'role', OLD.role) AS antes,
        json_object('user_id', NEW.user_id, 'role', NEW.role) AS despues), json_each(despues) n
      WHERE antes -> n.fullkey IS NOT despues -> n.fullkey));
END;

CREATE TRIGGER memberships_auditoria_delete AFTER DELETE ON memberships
WHEN OLD.role <> 'student' OR (SELECT user_id FROM contexto) <> OLD.user_id
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), OLD.tenant_id, 'memberships', OLD.user_id, 'delete',
    json_object('user_id', OLD.user_id, 'role', OLD.role));
END;

CREATE TRIGGER payments_auditoria_update AFTER UPDATE ON payments
WHEN (NEW.provider = 'transferencia' AND (NEW.status IS NOT OLD.status OR NEW.handled_by IS NOT OLD.handled_by)) AND (NEW.status IS NOT OLD.status OR NEW.handled_by IS NOT OLD.handled_by OR NEW.reference IS NOT OLD.reference)
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.tenant_id, 'payments', NEW.id, 'update',
    (SELECT json_group_object(n.key, json(json_array(json(antes -> n.fullkey), json(despues -> n.fullkey))))
      FROM (SELECT json_object('status', OLD.status, 'handled_by', OLD.handled_by, 'reference', OLD.reference) AS antes,
        json_object('status', NEW.status, 'handled_by', NEW.handled_by, 'reference', NEW.reference) AS despues), json_each(despues) n
      WHERE antes -> n.fullkey IS NOT despues -> n.fullkey));
END;

CREATE TRIGGER payouts_auditoria_insert AFTER INSERT ON payouts
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.tenant_id, 'payouts', NEW.id, 'insert',
    json_object('instructor_id', NEW.instructor_id, 'amount_cents', NEW.amount_cents, 'currency', NEW.currency, 'paid_at', NEW.paid_at, 'note', NEW.note));
END;

CREATE TRIGGER payouts_auditoria_update AFTER UPDATE ON payouts
WHEN NEW.instructor_id IS NOT OLD.instructor_id OR NEW.amount_cents IS NOT OLD.amount_cents OR NEW.currency IS NOT OLD.currency OR NEW.paid_at IS NOT OLD.paid_at OR NEW.note IS NOT OLD.note
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.tenant_id, 'payouts', NEW.id, 'update',
    (SELECT json_group_object(n.key, json(json_array(json(antes -> n.fullkey), json(despues -> n.fullkey))))
      FROM (SELECT json_object('instructor_id', OLD.instructor_id, 'amount_cents', OLD.amount_cents, 'currency', OLD.currency, 'paid_at', OLD.paid_at, 'note', OLD.note) AS antes,
        json_object('instructor_id', NEW.instructor_id, 'amount_cents', NEW.amount_cents, 'currency', NEW.currency, 'paid_at', NEW.paid_at, 'note', NEW.note) AS despues), json_each(despues) n
      WHERE antes -> n.fullkey IS NOT despues -> n.fullkey));
END;

CREATE TRIGGER payouts_auditoria_delete AFTER DELETE ON payouts
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), OLD.tenant_id, 'payouts', OLD.id, 'delete',
    json_object('instructor_id', OLD.instructor_id, 'amount_cents', OLD.amount_cents, 'currency', OLD.currency, 'paid_at', OLD.paid_at, 'note', OLD.note));
END;

CREATE TRIGGER profiles_auditoria_update AFTER UPDATE ON profiles
WHEN NEW.is_admin IS NOT OLD.is_admin OR NEW.is_super_admin IS NOT OLD.is_super_admin
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NULL, 'profiles', NEW.id, 'update',
    (SELECT json_group_object(n.key, json(json_array(json(antes -> n.fullkey), json(despues -> n.fullkey))))
      FROM (SELECT json_object('is_admin', json(CASE OLD.is_admin WHEN 1 THEN 'true' ELSE 'false' END), 'is_super_admin', json(CASE OLD.is_super_admin WHEN 1 THEN 'true' ELSE 'false' END)) AS antes,
        json_object('is_admin', json(CASE NEW.is_admin WHEN 1 THEN 'true' ELSE 'false' END), 'is_super_admin', json(CASE NEW.is_super_admin WHEN 1 THEN 'true' ELSE 'false' END)) AS despues), json_each(despues) n
      WHERE antes -> n.fullkey IS NOT despues -> n.fullkey));
END;

CREATE TRIGGER tenants_auditoria_insert AFTER INSERT ON tenants
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.id, 'tenants', NEW.id, 'insert',
    json_object('slug', NEW.slug, 'name', NEW.name, 'active', json(CASE NEW.active WHEN 1 THEN 'true' ELSE 'false' END), 'open_signup', json(CASE NEW.open_signup WHEN 1 THEN 'true' ELSE 'false' END), 'instructor_share', NEW.instructor_share, 'cert_prefix', NEW.cert_prefix, 'legal_name', NEW.legal_name, 'id_type', NEW.id_type, 'id_number', NEW.id_number, 'whatsapp', NEW.whatsapp));
END;

CREATE TRIGGER tenants_auditoria_update AFTER UPDATE ON tenants
WHEN NEW.slug IS NOT OLD.slug OR NEW.name IS NOT OLD.name OR NEW.active IS NOT OLD.active OR NEW.open_signup IS NOT OLD.open_signup OR NEW.instructor_share IS NOT OLD.instructor_share OR NEW.cert_prefix IS NOT OLD.cert_prefix OR NEW.legal_name IS NOT OLD.legal_name OR NEW.id_type IS NOT OLD.id_type OR NEW.id_number IS NOT OLD.id_number OR NEW.whatsapp IS NOT OLD.whatsapp
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), NEW.id, 'tenants', NEW.id, 'update',
    (SELECT json_group_object(n.key, json(json_array(json(antes -> n.fullkey), json(despues -> n.fullkey))))
      FROM (SELECT json_object('slug', OLD.slug, 'name', OLD.name, 'active', json(CASE OLD.active WHEN 1 THEN 'true' ELSE 'false' END), 'open_signup', json(CASE OLD.open_signup WHEN 1 THEN 'true' ELSE 'false' END), 'instructor_share', OLD.instructor_share, 'cert_prefix', OLD.cert_prefix, 'legal_name', OLD.legal_name, 'id_type', OLD.id_type, 'id_number', OLD.id_number, 'whatsapp', OLD.whatsapp) AS antes,
        json_object('slug', NEW.slug, 'name', NEW.name, 'active', json(CASE NEW.active WHEN 1 THEN 'true' ELSE 'false' END), 'open_signup', json(CASE NEW.open_signup WHEN 1 THEN 'true' ELSE 'false' END), 'instructor_share', NEW.instructor_share, 'cert_prefix', NEW.cert_prefix, 'legal_name', NEW.legal_name, 'id_type', NEW.id_type, 'id_number', NEW.id_number, 'whatsapp', NEW.whatsapp) AS despues), json_each(despues) n
      WHERE antes -> n.fullkey IS NOT despues -> n.fullkey));
END;

CREATE TRIGGER tenants_auditoria_delete AFTER DELETE ON tenants
BEGIN
  INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, changes) VALUES (
    (SELECT user_id FROM contexto), OLD.id, 'tenants', OLD.id, 'delete',
    json_object('slug', OLD.slug, 'name', OLD.name, 'active', json(CASE OLD.active WHEN 1 THEN 'true' ELSE 'false' END), 'open_signup', json(CASE OLD.open_signup WHEN 1 THEN 'true' ELSE 'false' END), 'instructor_share', OLD.instructor_share, 'cert_prefix', OLD.cert_prefix, 'legal_name', OLD.legal_name, 'id_type', OLD.id_type, 'id_number', OLD.id_number, 'whatsapp', OLD.whatsapp));
END;
