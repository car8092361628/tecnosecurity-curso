-- Tablas de la plataforma en Cloudflare D1 (SQLite), equivalentes a las de supabase/*.sql.
--
-- Diferencias con Postgres:
--   uuid, fechas y horas son TEXT. Las horas van siempre en UTC como 2027-01-01T09:30:00.000Z: un solo
--   formato, comprobado por la tabla, para que comparar y ordenar texto sea comparar y ordenar fechas.
--   Los sí/no son 0 o 1. Los jsonb y las listas son TEXT con JSON válido.
--   D1 no sabe quién hace la consulta: los permisos por fila están en src/lib/d1/permisos.ts.
--
-- tests/d1/equivalencia.mjs compara estas reglas con las de Postgres.

-- Sustituye a auth.users de Supabase. El resto de las tablas de cuentas está en 0003.
CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  name TEXT NOT NULL DEFAULT '',
  image TEXT,
  -- Lo que la persona escribe al registrarse. El perfil se crea con esto y después se edita en `profiles`.
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL DEFAULT '',
  signup_tenant TEXT,
  last_sign_in_at TEXT CHECK (last_sign_in_at IS strftime('%Y-%m-%dT%H:%M:%fZ', last_sign_in_at)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', updated_at))
) STRICT;

CREATE TABLE academic_records (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  institution TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT '',
  year INTEGER,
  expires_on TEXT CHECK (expires_on IS date(expires_on)),
  verify_url TEXT NOT NULL DEFAULT '',
  start_date TEXT CHECK (start_date IS date(start_date)),
  end_date TEXT CHECK (end_date IS date(end_date)),
  description TEXT NOT NULL DEFAULT '',
  document_path TEXT,
  document_name TEXT NOT NULL DEFAULT '',
  verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
  verified_at TEXT CHECK (verified_at IS strftime('%Y-%m-%dT%H:%M:%fZ', verified_at)),
  verified_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', updated_at)),
  CONSTRAINT academic_records_check CHECK ((end_date IS NULL) OR (start_date IS NULL) OR (end_date >= start_date)),
  CONSTRAINT academic_records_country_check CHECK (country = '' OR country GLOB '[A-Z][A-Z]'),
  CONSTRAINT academic_records_description_check CHECK (length(description) <= 600),
  CONSTRAINT academic_records_document_name_check CHECK (length(document_name) <= 200),
  CONSTRAINT academic_records_document_path_check CHECK (((document_path IS NULL) OR (length(document_path) <= 400))),
  CONSTRAINT academic_records_institution_check CHECK (length(institution) BETWEEN 2 AND 160),
  CONSTRAINT academic_records_kind_check CHECK (kind IN ('degree', 'certification', 'experience')),
  CONSTRAINT academic_records_level_check CHECK (level IN ('', 'tecnico', 'licenciatura', 'diplomado', 'especialidad', 'maestria', 'doctorado', 'otro')),
  CONSTRAINT academic_records_title_check CHECK (length(title) BETWEEN 2 AND 160),
  CONSTRAINT academic_records_verify_url_check CHECK (((verify_url = '') OR (verify_url GLOB 'http://*' OR verify_url GLOB 'https://*') OR (length(verify_url) <= 80))),
  CONSTRAINT academic_records_year_check CHECK ((year IS NULL) OR (year BETWEEN 1950 AND 2100))
) STRICT;
CREATE INDEX academic_records_user_idx ON academic_records (user_id, kind);
CREATE INDEX academic_records_verified_by_idx ON academic_records (verified_by);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  actor TEXT,
  tenant_id TEXT,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  changes TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(changes)),
  CONSTRAINT audit_log_action_check CHECK (action IN ('insert', 'update', 'delete'))
) STRICT;
CREATE INDEX audit_log_recent_idx ON audit_log (created_at DESC);
CREATE INDEX audit_log_tenant_idx ON audit_log (tenant_id, created_at DESC);

CREATE TABLE platform_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL DEFAULT 'false' CHECK (json_valid(value)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', updated_at)),
  CONSTRAINT platform_settings_key_check CHECK (length(key) BETWEEN 3 AND 60 AND key NOT GLOB '*[^a-z_]*')
) STRICT;

CREATE TABLE profiles (
  id TEXT PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  is_super_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_super_admin IN (0, 1))
) STRICT;

CREATE TABLE tenants (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  hero_title TEXT NOT NULL DEFAULT '',
  hero_subtitle TEXT NOT NULL DEFAULT '',
  logo_url TEXT,
  color_from TEXT NOT NULL DEFAULT '#0466b1',
  color_to TEXT NOT NULL DEFAULT '#019a40',
  cert_prefix TEXT NOT NULL DEFAULT 'TS',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  instructor_share INTEGER NOT NULL DEFAULT 70,
  legal_name TEXT NOT NULL DEFAULT '',
  id_type TEXT NOT NULL DEFAULT '',
  id_number TEXT NOT NULL DEFAULT '',
  open_signup INTEGER NOT NULL DEFAULT 0 CHECK (open_signup IN (0, 1)),
  whatsapp TEXT,
  UNIQUE (slug),
  CONSTRAINT tenants_cert_prefix_check CHECK (length(cert_prefix) BETWEEN 2 AND 5 AND cert_prefix NOT GLOB '*[^A-Z0-9]*'),
  CONSTRAINT tenants_color_from_check CHECK (length(color_from) = 7 AND color_from GLOB '#*' AND substr(color_from, 2) NOT GLOB '*[^0-9a-fA-F]*'),
  CONSTRAINT tenants_color_to_check CHECK (length(color_to) = 7 AND color_to GLOB '#*' AND substr(color_to, 2) NOT GLOB '*[^0-9a-fA-F]*'),
  CONSTRAINT tenants_id_number_check CHECK (length(id_number) BETWEEN 0 AND 24 AND id_number NOT GLOB '*[^A-Z0-9-]*'),
  CONSTRAINT tenants_id_type_check CHECK (id_type IN ('', 'RNC', 'NIT', 'CI', 'RUC', 'RUT', 'CUIT', 'RFC', 'NIF', 'OTRO')),
  CONSTRAINT tenants_instructor_share_check CHECK (instructor_share BETWEEN 0 AND 100),
  CONSTRAINT tenants_legal_name_check CHECK (length(legal_name) <= 160),
  CONSTRAINT tenants_slug_check CHECK (length(slug) >= 1 AND slug NOT GLOB '*[^a-z0-9-]*'),
  CONSTRAINT tenants_whatsapp_check CHECK (length(whatsapp) BETWEEN 8 AND 15 AND whatsapp GLOB '[1-9]*' AND whatsapp NOT GLOB '*[^0-9]*')
) STRICT;

CREATE TABLE app_errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT REFERENCES tenants (id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  digest TEXT,
  path TEXT,
  stack TEXT,
  user_agent TEXT,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  resolved INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  CONSTRAINT app_errors_source_check CHECK (source IN ('navegador', 'servidor'))
) STRICT;
CREATE INDEX app_errors_created_idx ON app_errors (created_at DESC);
CREATE INDEX app_errors_tenant_idx ON app_errors (tenant_id);
CREATE INDEX app_errors_user_idx ON app_errors (user_id);

CREATE TABLE applications (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  country TEXT NOT NULL DEFAULT 'BO',
  id_type TEXT NOT NULL DEFAULT 'NIT',
  id_number TEXT NOT NULL DEFAULT '',
  legal_name TEXT NOT NULL DEFAULT '',
  trade_name TEXT NOT NULL DEFAULT '',
  desired_slug TEXT NOT NULL DEFAULT '',
  registration_number TEXT NOT NULL DEFAULT '',
  legal_rep_name TEXT NOT NULL DEFAULT '',
  legal_rep_id TEXT NOT NULL DEFAULT '',
  billing_address TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  specialty TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  paypal_email TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  terms_accepted INTEGER NOT NULL DEFAULT 0 CHECK (terms_accepted IN (0, 1)),
  copyright_accepted INTEGER NOT NULL DEFAULT 0 CHECK (copyright_accepted IN (0, 1)),
  check_identity INTEGER NOT NULL DEFAULT 0 CHECK (check_identity IN (0, 1)),
  check_documents INTEGER NOT NULL DEFAULT 0 CHECK (check_documents IN (0, 1)),
  check_academic INTEGER NOT NULL DEFAULT 0 CHECK (check_academic IN (0, 1)),
  decision_note TEXT NOT NULL DEFAULT '',
  tenant_id TEXT REFERENCES tenants (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', updated_at)),
  submitted_at TEXT CHECK (submitted_at IS strftime('%Y-%m-%dT%H:%M:%fZ', submitted_at)),
  reviewed_at TEXT CHECK (reviewed_at IS strftime('%Y-%m-%dT%H:%M:%fZ', reviewed_at)),
  reviewed_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  email_verified_at TEXT CHECK (email_verified_at IS strftime('%Y-%m-%dT%H:%M:%fZ', email_verified_at)),
  approved_at TEXT CHECK (approved_at IS strftime('%Y-%m-%dT%H:%M:%fZ', approved_at)),
  revalidate_by TEXT CHECK (revalidate_by IS date(revalidate_by)),
  last_revalidated_at TEXT CHECK (last_revalidated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', last_revalidated_at)),
  CONSTRAINT applications_billing_address_check CHECK (length(billing_address) <= 240),
  CONSTRAINT applications_bio_check CHECK (length(bio) <= 4000),
  CONSTRAINT applications_contact_email_check CHECK (length(contact_email) <= 160),
  CONSTRAINT applications_country_check CHECK (country GLOB '[A-Z][A-Z]'),
  CONSTRAINT applications_decision_note_check CHECK (length(decision_note) <= 1000),
  CONSTRAINT applications_desired_slug_check CHECK (length(desired_slug) BETWEEN 0 AND 40 AND desired_slug NOT GLOB '*[^a-z0-9-]*'),
  CONSTRAINT applications_display_name_check CHECK (length(display_name) <= 80),
  CONSTRAINT applications_id_number_check CHECK (length(id_number) BETWEEN 0 AND 20 AND id_number NOT GLOB '*[^A-Z0-9]*'),
  CONSTRAINT applications_id_type_check CHECK (id_type IN ('RNC', 'NIT', 'CI', 'RUC', 'RUT', 'CUIT', 'RFC', 'NIF', 'OTRO')),
  CONSTRAINT applications_kind_check CHECK (kind IN ('company', 'instructor')),
  CONSTRAINT applications_legal_name_check CHECK (length(legal_name) <= 160),
  CONSTRAINT applications_legal_rep_id_check CHECK (length(legal_rep_id) <= 30),
  CONSTRAINT applications_legal_rep_name_check CHECK (length(legal_rep_name) <= 120),
  CONSTRAINT applications_paypal_email_check CHECK (length(paypal_email) <= 160),
  CONSTRAINT applications_phone_check CHECK (length(phone) <= 30),
  CONSTRAINT applications_registration_number_check CHECK (length(registration_number) <= 40),
  CONSTRAINT applications_specialty_check CHECK (length(specialty) <= 120),
  CONSTRAINT applications_status_check CHECK (status IN ('draft', 'submitted', 'in_review', 'approved', 'rejected', 'needs_changes', 'suspended')),
  CONSTRAINT applications_trade_name_check CHECK (length(trade_name) <= 80)
) STRICT;
CREATE UNIQUE INDEX applications_identity_key ON applications (kind, country, id_type, id_number) WHERE ((status NOT IN ('draft', 'rejected')) AND (id_number <> ''));
CREATE UNIQUE INDEX applications_open_key ON applications (user_id, kind) WHERE (status <> 'rejected');
CREATE INDEX applications_revalidate_idx ON applications (revalidate_by) WHERE (status = 'approved');
CREATE INDEX applications_reviewed_by_idx ON applications (reviewed_by);
CREATE INDEX applications_status_idx ON applications (status, kind);
CREATE INDEX applications_tenant_idx ON applications (tenant_id);
CREATE INDEX applications_user_idx ON applications (user_id);

CREATE TABLE categories (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  UNIQUE (tenant_id, slug),
  CONSTRAINT categories_name_check CHECK (length(name) BETWEEN 2 AND 60),
  CONSTRAINT categories_slug_check CHECK (length(slug) BETWEEN 2 AND 60 AND slug NOT GLOB '*[^a-z0-9-]*')
) STRICT;

CREATE TABLE contact_codes (
  application_id TEXT PRIMARY KEY NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%fZ', expires_at)),
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 1,
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (sent_at IS strftime('%Y-%m-%dT%H:%M:%fZ', sent_at))
) STRICT;

CREATE TABLE content_reports (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  reporter_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  tenant_id TEXT REFERENCES tenants (id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  target_label TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  reviewed_at TEXT CHECK (reviewed_at IS strftime('%Y-%m-%dT%H:%M:%fZ', reviewed_at)),
  CONSTRAINT content_reports_admin_note_check CHECK (length(admin_note) <= 1000),
  CONSTRAINT content_reports_details_check CHECK (length(details) <= 2000),
  CONSTRAINT content_reports_reason_check CHECK (reason IN ('inapropiado', 'copiado', 'fraude', 'enganoso', 'otro')),
  CONSTRAINT content_reports_status_check CHECK (status IN ('open', 'reviewed', 'dismissed')),
  CONSTRAINT content_reports_target_label_check CHECK (length(target_label) <= 200),
  CONSTRAINT content_reports_target_type_check CHECK (target_type IN ('course', 'instructor'))
) STRICT;
CREATE INDEX content_reports_reporter_idx ON content_reports (reporter_id);
CREATE INDEX content_reports_status_idx ON content_reports (status, created_at DESC);
CREATE INDEX content_reports_tenant_idx ON content_reports (tenant_id);

CREATE TABLE courses (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  instructor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  review_status TEXT NOT NULL DEFAULT 'approved',
  review_note TEXT NOT NULL DEFAULT '',
  category_id TEXT REFERENCES categories (id) ON DELETE SET NULL,
  level TEXT NOT NULL DEFAULT 'todos',
  language TEXT NOT NULL DEFAULT 'Español',
  estimated_hours INTEGER,
  what_you_learn TEXT NOT NULL DEFAULT '',
  requirements TEXT NOT NULL DEFAULT '',
  promo_video_url TEXT,
  sequential INTEGER NOT NULL DEFAULT 0 CHECK (sequential IN (0, 1)),
  price_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  UNIQUE (tenant_id, slug),
  CONSTRAINT courses_currency_check CHECK (currency = 'USD'),
  CONSTRAINT courses_estimated_hours_check CHECK ((estimated_hours IS NULL) OR (estimated_hours BETWEEN 1 AND 1000)),
  CONSTRAINT courses_level_check CHECK (level IN ('todos', 'principiante', 'intermedio', 'avanzado')),
  CONSTRAINT courses_price_check CHECK ((price_cents = 0) OR (price_cents BETWEEN 100 AND 1000000)),
  CONSTRAINT courses_review_status_check CHECK (review_status IN ('draft', 'review', 'returned', 'approved'))
) STRICT;
CREATE INDEX courses_category_idx ON courses (category_id);
CREATE INDEX courses_instructor_idx ON courses (instructor_id);
CREATE INDEX courses_tenant_idx ON courses (tenant_id);

CREATE TABLE enrollments (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  tenant_id TEXT REFERENCES tenants (id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, course_id)
) STRICT;
CREATE INDEX enrollments_course_idx ON enrollments (course_id);
CREATE INDEX enrollments_tenant_idx ON enrollments (tenant_id, course_id);

CREATE TABLE exams (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  course_id TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Examen final',
  instructions TEXT NOT NULL DEFAULT '',
  pass_score INTEGER NOT NULL DEFAULT 70,
  time_limit_minutes INTEGER NOT NULL DEFAULT 30,
  max_attempts INTEGER NOT NULL DEFAULT 2,
  requires_lessons INTEGER NOT NULL DEFAULT 1 CHECK (requires_lessons IN (0, 1)),
  modality TEXT NOT NULL DEFAULT 'teorico',
  hours INTEGER,
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  questions_per_attempt INTEGER,
  UNIQUE (course_id),
  CONSTRAINT exams_hours_check CHECK ((hours IS NULL) OR (hours > 0)),
  CONSTRAINT exams_max_attempts_check CHECK (max_attempts BETWEEN 1 AND 20),
  CONSTRAINT exams_modality_check CHECK (modality IN ('teorico', 'teorico-practico')),
  CONSTRAINT exams_pass_score_check CHECK (pass_score BETWEEN 1 AND 100),
  CONSTRAINT exams_questions_per_attempt_check CHECK ((questions_per_attempt IS NULL) OR (questions_per_attempt BETWEEN 1 AND 200)),
  CONSTRAINT exams_time_limit_minutes_check CHECK (time_limit_minutes BETWEEN 1 AND 600)
) STRICT;

CREATE TABLE groups (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  UNIQUE (tenant_id, name),
  CONSTRAINT groups_name_check CHECK (length(name) BETWEEN 1 AND 80)
) STRICT;

CREATE TABLE instructors (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  display_name TEXT NOT NULL,
  headline TEXT NOT NULL DEFAULT '',
  specialty TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  photo_url TEXT,
  website TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  review_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  reviewed_at TEXT CHECK (reviewed_at IS strftime('%Y-%m-%dT%H:%M:%fZ', reviewed_at)),
  payout_email TEXT,
  PRIMARY KEY (user_id, tenant_id),
  UNIQUE (tenant_id, slug),
  CONSTRAINT instructors_bio_check CHECK (length(bio) <= 4000),
  CONSTRAINT instructors_display_name_check CHECK (length(display_name) BETWEEN 2 AND 80),
  CONSTRAINT instructors_headline_check CHECK (length(headline) <= 120),
  CONSTRAINT instructors_payout_email_check CHECK (((payout_email IS NULL) OR (payout_email LIKE '%_@_%._%' AND payout_email NOT LIKE '%@%@%' AND instr(payout_email, ' ') = 0 AND instr(payout_email, char(9)) = 0 AND instr(payout_email, char(10)) = 0 AND instr(payout_email, char(13)) = 0))),
  CONSTRAINT instructors_photo_url_check CHECK ((photo_url IS NULL) OR (photo_url GLOB 'https://*')),
  CONSTRAINT instructors_slug_check CHECK (length(slug) BETWEEN 3 AND 80 AND slug NOT GLOB '*[^a-z0-9-]*'),
  CONSTRAINT instructors_specialty_check CHECK (length(specialty) <= 120),
  CONSTRAINT instructors_status_check CHECK (status IN ('pending', 'approved', 'rejected')),
  CONSTRAINT instructors_website_check CHECK ((website IS NULL) OR (website GLOB 'https://*'))
) STRICT;
CREATE INDEX instructors_tenant_status_idx ON instructors (tenant_id, status);

CREATE TABLE invitations (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  group_id TEXT REFERENCES groups (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  claimed_at TEXT CHECK (claimed_at IS strftime('%Y-%m-%dT%H:%M:%fZ', claimed_at)),
  UNIQUE (tenant_id, email),
  CONSTRAINT invitations_email_check CHECK (((email = lower(email)) AND (email LIKE '%_@_%._%' AND email NOT LIKE '%@%@%' AND instr(email, ' ') = 0 AND instr(email, char(9)) = 0 AND instr(email, char(10)) = 0 AND instr(email, char(13)) = 0)))
) STRICT;
CREATE INDEX invitations_group_idx ON invitations (group_id);

CREATE TABLE memberships (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'student',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  PRIMARY KEY (user_id, tenant_id),
  CONSTRAINT memberships_role_check CHECK (role IN ('admin', 'instructor', 'student'))
) STRICT;
CREATE INDEX memberships_tenant_idx ON memberships (tenant_id);

CREATE TABLE page_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT REFERENCES tenants (id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  referrer TEXT,
  device TEXT NOT NULL DEFAULT 'escritorio',
  visitor TEXT,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at))
) STRICT;
CREATE INDEX page_views_created_idx ON page_views (created_at DESC);
CREATE INDEX page_views_tenant_idx ON page_views (tenant_id, created_at DESC);
CREATE INDEX page_views_user_idx ON page_views (user_id);

CREATE TABLE payouts (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  instructor_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  note TEXT NOT NULL DEFAULT '',
  paid_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (paid_at IS strftime('%Y-%m-%dT%H:%M:%fZ', paid_at)),
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT payouts_amount_cents_check CHECK (amount_cents > 0),
  CONSTRAINT payouts_note_check CHECK (length(note) <= 500)
) STRICT;
CREATE INDEX payouts_instructor_idx ON payouts (tenant_id, instructor_id);

CREATE TABLE reviews (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  rating INTEGER NOT NULL,
  comment TEXT NOT NULL DEFAULT '',
  author_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', updated_at)),
  PRIMARY KEY (user_id, course_id),
  CONSTRAINT reviews_comment_check CHECK (length(comment) <= 2000),
  CONSTRAINT reviews_rating_check CHECK (rating BETWEEN 1 AND 5)
) STRICT;
CREATE INDEX reviews_course_idx ON reviews (course_id);

CREATE TABLE sales_leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT REFERENCES tenants (id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  company TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  employees TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'nuevo',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  CONSTRAINT sales_leads_company_check CHECK (length(company) BETWEEN 2 AND 120),
  CONSTRAINT sales_leads_country_check CHECK (length(country) <= 60),
  CONSTRAINT sales_leads_email_check CHECK (((email LIKE '%_@_%._%' AND email NOT LIKE '%@%@%' AND instr(email, ' ') = 0 AND instr(email, char(9)) = 0 AND instr(email, char(10)) = 0 AND instr(email, char(13)) = 0) AND (length(email) <= 200))),
  CONSTRAINT sales_leads_employees_check CHECK (employees IN ('', '1-20', '21-100', '101-500', '500+')),
  CONSTRAINT sales_leads_message_check CHECK (length(message) <= 2000),
  CONSTRAINT sales_leads_name_check CHECK (length(name) BETWEEN 2 AND 100),
  CONSTRAINT sales_leads_notes_check CHECK (length(notes) <= 2000),
  CONSTRAINT sales_leads_phone_check CHECK (length(phone) <= 40),
  CONSTRAINT sales_leads_status_check CHECK (status IN ('nuevo', 'contactado', 'cerrado'))
) STRICT;
CREATE INDEX sales_leads_created_idx ON sales_leads (created_at DESC);
CREATE INDEX sales_leads_email_idx ON sales_leads (lower(email), created_at DESC);
CREATE INDEX sales_leads_tenant_idx ON sales_leads (tenant_id);

CREATE TABLE sections (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  course_id TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  CONSTRAINT sections_title_check CHECK (length(title) BETWEEN 1 AND 120)
) STRICT;
CREATE INDEX sections_course_idx ON sections (course_id, "position");

CREATE TABLE tenant_domains (
  domain TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  CONSTRAINT tenant_domains_domain_check CHECK (domain = lower(domain))
) STRICT;
CREATE INDEX tenant_domains_tenant_idx ON tenant_domains (tenant_id);

CREATE TABLE application_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id TEXT NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  actor TEXT REFERENCES users (id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at))
) STRICT;
CREATE INDEX application_events_actor_idx ON application_events (actor);
CREATE INDEX application_events_app_idx ON application_events (application_id, created_at);

CREATE TABLE application_files (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  application_id TEXT NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  path TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  CONSTRAINT application_files_kind_check CHECK (kind IN ('id_document', 'registration', 'selfie', 'authorization_letter', 'sample_lesson', 'other')),
  CONSTRAINT application_files_name_check CHECK (length(name) <= 200),
  CONSTRAINT application_files_path_check CHECK (length(path) <= 400)
) STRICT;
CREATE INDEX application_files_app_idx ON application_files (application_id);

CREATE TABLE certificates (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  code TEXT NOT NULL,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  course_id TEXT REFERENCES courses (id) ON DELETE SET NULL,
  course_title TEXT NOT NULL,
  modality TEXT NOT NULL,
  hours INTEGER,
  issued_at TEXT NOT NULL DEFAULT (date('now')) CHECK (issued_at IS date(issued_at)),
  expires_at TEXT NOT NULL DEFAULT (date('now', '+2 years')) CHECK (expires_at IS date(expires_at)),
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  UNIQUE (code),
  CONSTRAINT certificates_modality_check CHECK (modality IN ('teorico', 'teorico-practico'))
) STRICT;
CREATE INDEX certificates_course_idx ON certificates (course_id);
CREATE INDEX certificates_tenant_idx ON certificates (tenant_id);
CREATE INDEX certificates_user_idx ON certificates (user_id);

CREATE TABLE coupons (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  course_id TEXT REFERENCES courses (id) ON DELETE CASCADE,
  percent_off INTEGER,
  amount_off_cents INTEGER,
  max_uses INTEGER,
  uses INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%fZ', expires_at)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  CONSTRAINT coupons_amount_off_cents_check CHECK (amount_off_cents > 0),
  CONSTRAINT coupons_code_check CHECK (length(code) BETWEEN 3 AND 30 AND code NOT GLOB '*[^A-Z0-9_-]*'),
  CONSTRAINT coupons_max_uses_check CHECK ((max_uses IS NULL) OR (max_uses > 0)),
  CONSTRAINT coupons_note_check CHECK (length(note) <= 200),
  CONSTRAINT coupons_one_discount CHECK ((percent_off IS NULL) <> (amount_off_cents IS NULL)),
  CONSTRAINT coupons_percent_off_check CHECK (percent_off BETWEEN 1 AND 100),
  CONSTRAINT coupons_uses_check CHECK (uses >= 0)
) STRICT;
CREATE UNIQUE INDEX coupons_tenant_code_key ON coupons (tenant_id, code);

CREATE TABLE course_licenses (
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  seats INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  PRIMARY KEY (tenant_id, course_id),
  CONSTRAINT course_licenses_seats_check CHECK ((seats IS NULL) OR (seats > 0))
) STRICT;
CREATE INDEX course_licenses_course_idx ON course_licenses (course_id);

CREATE TABLE exam_attempts (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  exam_id TEXT NOT NULL REFERENCES exams (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (started_at IS strftime('%Y-%m-%dT%H:%M:%fZ', started_at)),
  deadline TEXT NOT NULL CHECK (deadline IS strftime('%Y-%m-%dT%H:%M:%fZ', deadline)),
  submitted_at TEXT CHECK (submitted_at IS strftime('%Y-%m-%dT%H:%M:%fZ', submitted_at)),
  score INTEGER,
  passed INTEGER CHECK (passed IN (0, 1)),
  answers TEXT CHECK (json_valid(answers)),
  certificate_code TEXT,
  question_ids TEXT CHECK (json_type(question_ids) = 'array')
) STRICT;
CREATE INDEX exam_attempts_exam_idx ON exam_attempts (exam_id);
CREATE INDEX exam_attempts_user_idx ON exam_attempts (user_id, exam_id);

CREATE TABLE exam_questions (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  exam_id TEXT NOT NULL REFERENCES exams (id) ON DELETE CASCADE,
  "position" INTEGER NOT NULL DEFAULT 1,
  prompt TEXT NOT NULL,
  options TEXT NOT NULL CHECK (json_valid(options)),
  correct_index INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  CONSTRAINT exam_questions_check CHECK (correct_index < json_array_length(options)),
  CONSTRAINT exam_questions_correct_index_check CHECK (correct_index >= 0),
  CONSTRAINT exam_questions_options_check CHECK (((json_type(options) = 'array') AND ((json_array_length(options) >= 2) AND (json_array_length(options) <= 8)))),
  CONSTRAINT exam_questions_prompt_check CHECK ((length(trim(prompt)) > 0))
) STRICT;
CREATE INDEX exam_questions_exam_idx ON exam_questions (exam_id, "position");

CREATE TABLE group_courses (
  group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  PRIMARY KEY (group_id, course_id)
) STRICT;
CREATE INDEX group_courses_course_idx ON group_courses (course_id);

CREATE TABLE group_members (
  group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  PRIMARY KEY (group_id, user_id)
) STRICT;
CREATE INDEX group_members_user_idx ON group_members (user_id);

CREATE TABLE lessons (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  course_id TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  "position" INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  video_url TEXT,
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  section_id TEXT REFERENCES sections (id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'video',
  file_path TEXT,
  file_name TEXT,
  duration_minutes INTEGER,
  is_preview INTEGER NOT NULL DEFAULT 0 CHECK (is_preview IN (0, 1)),
  live_at TEXT CHECK (live_at IS strftime('%Y-%m-%dT%H:%M:%fZ', live_at)),
  due_at TEXT CHECK (due_at IS strftime('%Y-%m-%dT%H:%M:%fZ', due_at)),
  CONSTRAINT lessons_duration_check CHECK ((duration_minutes IS NULL) OR (duration_minutes BETWEEN 1 AND 1440)),
  CONSTRAINT lessons_kind_check CHECK (kind IN ('video', 'texto', 'archivo', 'en_vivo', 'tarea'))
) STRICT;
CREATE INDEX lessons_course_idx ON lessons (course_id);
CREATE INDEX lessons_section_idx ON lessons (section_id);

CREATE TABLE payments (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  tenant_id TEXT NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  course_id TEXT REFERENCES courses (id) ON DELETE SET NULL,
  course_title TEXT NOT NULL DEFAULT '',
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  instructor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  provider TEXT NOT NULL DEFAULT 'paypal',
  provider_order_id TEXT NOT NULL,
  provider_capture_id TEXT,
  status TEXT NOT NULL DEFAULT 'created',
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  instructor_share INTEGER NOT NULL DEFAULT 0,
  instructor_cents INTEGER NOT NULL DEFAULT 0,
  platform_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  completed_at TEXT CHECK (completed_at IS strftime('%Y-%m-%dT%H:%M:%fZ', completed_at)),
  refunded_at TEXT CHECK (refunded_at IS strftime('%Y-%m-%dT%H:%M:%fZ', refunded_at)),
  coupon_id TEXT REFERENCES coupons (id) ON DELETE SET NULL,
  list_price_cents INTEGER,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT CHECK (checked_at IS strftime('%Y-%m-%dT%H:%M:%fZ', checked_at)),
  reference TEXT NOT NULL DEFAULT '',
  handled_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT payments_amount_cents_check CHECK (amount_cents >= 0),
  CONSTRAINT payments_reference_check CHECK (length(reference) <= 100),
  CONSTRAINT payments_refunded_check CHECK ((refunded_cents >= 0) AND (refunded_cents <= amount_cents)),
  CONSTRAINT payments_status_check CHECK (status IN ('created', 'pending', 'completed', 'refunded', 'failed', 'cancelled'))
) STRICT;
CREATE UNIQUE INDEX payments_capture_course_key ON payments (provider_capture_id, course_id);
CREATE INDEX payments_instructor_idx ON payments (instructor_id, created_at DESC);
CREATE UNIQUE INDEX payments_one_open_order ON payments (user_id, course_id) WHERE (status = 'created');
CREATE UNIQUE INDEX payments_one_pending_transfer ON payments (user_id, course_id) WHERE (status = 'pending');
CREATE UNIQUE INDEX payments_order_course_key ON payments (provider_order_id, course_id);
CREATE INDEX payments_tenant_idx ON payments (tenant_id, created_at DESC);
CREATE INDEX payments_user_idx ON payments (user_id);

CREATE TABLE progress (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  lesson_id TEXT NOT NULL REFERENCES lessons (id) ON DELETE CASCADE,
  completed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (completed_at IS strftime('%Y-%m-%dT%H:%M:%fZ', completed_at)),
  PRIMARY KEY (user_id, lesson_id)
) STRICT;
CREATE INDEX progress_lesson_idx ON progress (lesson_id);

CREATE TABLE assignment_submissions (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  lesson_id TEXT NOT NULL REFERENCES lessons (id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body TEXT NOT NULL DEFAULT '',
  file_path TEXT,
  file_name TEXT,
  submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (submitted_at IS strftime('%Y-%m-%dT%H:%M:%fZ', submitted_at)),
  grade INTEGER,
  feedback TEXT NOT NULL DEFAULT '',
  graded_at TEXT CHECK (graded_at IS strftime('%Y-%m-%dT%H:%M:%fZ', graded_at)),
  graded_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  UNIQUE (lesson_id, user_id),
  CONSTRAINT assignment_submissions_body_check CHECK (length(body) <= 20000),
  CONSTRAINT assignment_submissions_feedback_check CHECK (length(feedback) <= 5000),
  CONSTRAINT assignment_submissions_grade_check CHECK ((grade IS NULL) OR (grade BETWEEN 0 AND 100))
) STRICT;
CREATE INDEX assignment_submissions_course_idx ON assignment_submissions (course_id);
CREATE INDEX assignment_submissions_graded_by_idx ON assignment_submissions (graded_by);
CREATE INDEX assignment_submissions_user_idx ON assignment_submissions (user_id);

CREATE TABLE lesson_questions (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  lesson_id TEXT NOT NULL REFERENCES lessons (id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  CONSTRAINT lesson_questions_body_check CHECK (length(body) BETWEEN 3 AND 4000)
) STRICT;
CREATE INDEX lesson_questions_course_idx ON lesson_questions (course_id);
CREATE INDEX lesson_questions_lesson_idx ON lesson_questions (lesson_id, created_at DESC);
CREATE INDEX lesson_questions_user_idx ON lesson_questions (user_id);

CREATE TABLE lesson_answers (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))),
  question_id TEXT NOT NULL REFERENCES lesson_questions (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  is_instructor INTEGER NOT NULL DEFAULT 0 CHECK (is_instructor IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  CONSTRAINT lesson_answers_body_check CHECK (length(body) BETWEEN 1 AND 4000)
) STRICT;
CREATE INDEX lesson_answers_question_idx ON lesson_answers (question_id, created_at);
CREATE INDEX lesson_answers_user_idx ON lesson_answers (user_id);

-- Registro de los archivos guardados en R2 con la clave `<bucket>/<path>`: sustituye a storage.objects de Supabase.
-- Quién puede verlos, subirlos y borrarlos está en src/lib/d1/archivos.ts.
CREATE TABLE stored_files (
  bucket TEXT NOT NULL CHECK (bucket IN ('course-files', 'submissions', 'application-files', 'academic-files', 'tenant-logos')),
  path TEXT NOT NULL CHECK (length(path) BETWEEN 3 AND 400),
  size INTEGER NOT NULL DEFAULT 0 CHECK (size >= 0),
  type TEXT NOT NULL DEFAULT '',
  owner_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  PRIMARY KEY (bucket, path)
) STRICT;
CREATE INDEX stored_files_owner_idx ON stored_files (owner_id);
