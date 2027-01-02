-- Cuentas: lo que en Supabase guarda el esquema auth. Las personas están en `users` (0001).
-- sessions, accounts y verifications las maneja Better Auth (src/lib/cuentas); nadie las lee desde el sitio.
-- Se aplica después de traer los datos, como 0002.

CREATE TABLE sessions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%fZ', expires_at)),
  ip_address TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  updated_at TEXT NOT NULL CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', updated_at)),
  -- Ya escribió el código de su app autenticadora en esta sesión.
  mfa INTEGER NOT NULL DEFAULT 0 CHECK (mfa IN (0, 1)),
  -- Entró con el enlace de "olvidé mi contraseña": puede elegir una nueva sin saber la anterior.
  recovery INTEGER NOT NULL DEFAULT 0 CHECK (recovery IN (0, 1))
) STRICT;
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- Cómo entra cada persona: provider_id 'credential' (contraseña) o 'google'.
CREATE TABLE accounts (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  password TEXT,
  access_token TEXT,
  refresh_token TEXT,
  id_token TEXT,
  access_token_expires_at TEXT,
  refresh_token_expires_at TEXT,
  scope TEXT,
  created_at TEXT NOT NULL CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  updated_at TEXT NOT NULL CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', updated_at)),
  UNIQUE (provider_id, account_id)
) STRICT;
CREATE INDEX accounts_user_idx ON accounts (user_id);

-- Códigos y enlaces de un solo uso que se envían por correo, y el paso por Google.
CREATE TABLE verifications (
  id TEXT PRIMARY KEY NOT NULL,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%fZ', expires_at)),
  created_at TEXT NOT NULL CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at)),
  updated_at TEXT NOT NULL CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', updated_at))
) STRICT;
CREATE INDEX verifications_identifier_idx ON verifications (identifier);
CREATE INDEX verifications_expires_idx ON verifications (expires_at);

-- Apps autenticadoras. La clave va cifrada; last_step evita que un mismo código sirva dos veces.
CREATE TABLE mfa_factors (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  secret TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
  last_step INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at))
) STRICT;
CREATE INDEX mfa_factors_user_idx ON mfa_factors (user_id);

-- Cuántas veces se intentó algo (entrar, pedir un código...) en un rato.
CREATE TABLE attempts (
  key TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL,
  expires_at TEXT NOT NULL CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%fZ', expires_at))
) STRICT, WITHOUT ROWID;

-- Equivale a handle_new_user: perfil y, si la empresa tiene registro libre, su inscripción como alumno.
CREATE TRIGGER users_cuenta_nueva AFTER INSERT ON users
BEGIN
  INSERT INTO profiles (id, first_name, last_name) VALUES (NEW.id, NEW.first_name, NEW.last_name) ON CONFLICT DO NOTHING;
  INSERT INTO memberships (user_id, tenant_id)
    SELECT NEW.id, t.id FROM tenants t WHERE t.id = NEW.signup_tenant AND t.active = 1 AND t.open_signup = 1
    ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER sessions_ultimo_acceso AFTER INSERT ON sessions
BEGIN
  UPDATE users SET last_sign_in_at = NEW.created_at WHERE id = NEW.user_id;
END;
