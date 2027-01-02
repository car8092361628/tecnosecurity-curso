// Las mismas llamadas que `supabase.auth`, respondidas por las cuentas de D1 (motor.ts). Solo lo que el sitio usa.
// No depende de Next: recibe las cookies y la base, para poder probarlo solo.
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { parseSetCookieHeader } from "better-auth/cookies";
import { constantTimeEqual, symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import QRCode from "qrcode";
import type { Database } from "../d1/consultas.ts";
import type { Row, SqlValue } from "../d1/escritura.ts";
import type { Accounts } from "./motor.ts";

export type Cookie = { name: string; value: string; options?: Record<string, unknown> };
export type Jar = { getAll(): { name: string; value: string }[]; set(cookies: Cookie[]): void };
export type SessionContext = {
  accounts: Accounts;
  db: Database;
  secret: string;
  jar: Jar;
  /** Dirección de quien visita, para limitar los intentos. */
  ip: string;
  googleEnabled: boolean;
};

type Fail = { message: string; code: string; status: number };
const fail = (code: string, message: string, status = 400): Fail => ({ code, message, status });
const TOO_MANY = fail("over_request_rate_limit", "Request rate limit reached", 429);
const NO_SESSION = fail("session_not_found", "Auth session missing!", 401);
const NEEDS_CODE = fail("insufficient_aal", "AAL2 required", 403);

const MINUTE = 60_000;
/** Cuántas veces y en cuánto tiempo. Por encima se responde como a un dato incorrecto o se pide esperar. */
const LIMITS = {
  signIn: [10, 15 * MINUTE],
  signInIp: [50, 15 * MINUTE],
  signUpIp: [20, 60 * MINUTE],
  mailMinute: [1, MINUTE],
  mailHour: [6, 60 * MINUTE],
  mailIp: [30, 60 * MINUTE],
  code: [20, 60 * MINUTE],
  codeIp: [50, 15 * MINUTE],
  mfa: [6, 5 * MINUTE],
} as const;
type Limited = [keyof typeof LIMITS, string];

const PERIOD = 30;
const cleanEmail = (email: string) => email.trim().toLowerCase();
const toBuffer = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

/** Las cookies de una respuesta de Better Auth, listas para guardar. */
export const sentCookies = (sent: Headers): Cookie[] =>
  sent.getSetCookie().flatMap((header) =>
    [...parseSetCookieHeader(header)].map(([name, c]) => ({
      name,
      value: c.value,
      options: {
        path: c.path ?? "/", httpOnly: Boolean(c.httponly), secure: Boolean(c.secure), sameSite: c.samesite,
        ...(c["max-age"] === undefined ? {} : { maxAge: Number(c["max-age"]) }),
      },
    })),
  );

export function createSession({ accounts, db, secret, jar, ip, googleEnabled }: SessionContext) {
  const query = async (sql: string, ...params: SqlValue[]): Promise<Row[]> => (await db.batch([{ sql, params }]))[0];
  const headers = () => new Headers({ cookie: jar.getAll().map((c) => `${c.name}=${c.value}`).join("; "), ...(ip ? { "cf-connecting-ip": ip } : {}) });

  /** Llama a Better Auth, guarda las cookies que devuelva y convierte sus errores. */
  async function call<T>(run: (headers: Headers) => Promise<{ headers: Headers; response: T }>): Promise<{ data: T; error: null } | { data: null; error: Fail }> {
    try {
      const { headers: sent, response } = await run(headers());
      save(sent);
      return { data: response, error: null };
    } catch (e) {
      const known = e as { name?: string; statusCode?: number; body?: { code?: string; message?: string } };
      if (known?.name !== "APIError") throw e;
      return { data: null, error: fail(known.body?.code ?? "unknown", known.body?.message ?? "", known.statusCode) };
    }
  }
  function save(sent: Headers) {
    const cookies = sentCookies(sent);
    if (cookies.length) jar.set(cookies);
  }

  /** Suma un intento a cada clave; falso si alguna pasó su límite. */
  async function allow(...keys: Limited[]) {
    if (!keys.length) return true;
    const now = Date.now();
    const counts = await db.batch(
      keys.map(([kind, who]) => ({
        sql: `INSERT INTO attempts (key, count, expires_at) VALUES (?1, 1, ?2) ON CONFLICT (key) DO UPDATE SET
          count = CASE WHEN expires_at <= ?3 THEN 1 ELSE count + 1 END, expires_at = CASE WHEN expires_at <= ?3 THEN excluded.expires_at ELSE expires_at END
          RETURNING count`,
        params: [`${kind}:${who}`, new Date(now + LIMITS[kind][1]).toISOString(), new Date(now).toISOString()],
      })),
    );
    return counts.every(([row], i) => Number(row.count) <= LIMITS[keys[i][0]][0]);
  }
  const byIp = (kind: "signInIp" | "signUpIp" | "mailIp" | "codeIp"): Limited[] => (ip ? [[kind, ip]] : []);
  const mayMail = (email: string) => allow(["mailMinute", email], ["mailHour", email], ...byIp("mailIp"));

  // --- Sesión ---------------------------------------------------------------------------------------

  type Current = NonNullable<Awaited<ReturnType<Accounts["api"]["getSession"]>>>;
  let known: { key: string; value: Promise<Current | null> } | null = null;
  /** La sesión actual. Se recuerda mientras no cambien las cookies. */
  function current(): Promise<Current | null> {
    const sent = headers();
    const key = sent.get("cookie") ?? "";
    if (known?.key !== key) known = { key, value: key ? accounts.api.getSession({ headers: sent, query: { disableRefresh: true } }) : Promise.resolve(null) };
    return known.value;
  }
  const forget = () => void (known = null);

  const toUser = ({ user }: Current) => ({
    id: user.id, email: user.email, aud: "authenticated", role: "authenticated", created_at: user.createdAt.toISOString(),
    app_metadata: {}, user_metadata: { first_name: user.first_name, last_name: user.last_name, company_name: user.company_name },
  });

  /** Quién hace las consultas a la base. */
  const actor = async () => {
    const s = await current();
    return { userId: s?.user.id ?? null, mfa: Boolean(s?.session.mfa) };
  };

  // --- App autenticadora ----------------------------------------------------------------------------

  const factorsOf = (userId: string) => query("SELECT id, verified, created_at FROM mfa_factors WHERE user_id = ?1 ORDER BY created_at, id", userId);
  const asFactor = (f: Row) => ({
    id: String(f.id), factor_type: "totp" as const, status: f.verified ? ("verified" as const) : ("unverified" as const), created_at: String(f.created_at), updated_at: String(f.created_at),
  });

  const mfa = {
    async getAuthenticatorAssuranceLevel() {
      const s = await current();
      if (!s) return { data: { currentLevel: null, nextLevel: null, currentAuthenticationMethods: [] }, error: null };
      const active = (await factorsOf(s.user.id)).some((f) => f.verified);
      return { data: { currentLevel: s.session.mfa ? "aal2" : "aal1", nextLevel: active ? "aal2" : "aal1", currentAuthenticationMethods: [] }, error: null };
    },
    async listFactors() {
      const s = await current();
      if (!s) return { data: null, error: NO_SESSION };
      const all = (await factorsOf(s.user.id)).map(asFactor);
      return { data: { all, totp: all.filter((f) => f.status === "verified"), phone: [] }, error: null };
    },
    async enroll() {
      const s = await current();
      if (!s) return { data: null, error: NO_SESSION };
      // Con una app ya activa, agregar otra exige haber escrito su código.
      if (!s.session.mfa && (await factorsOf(s.user.id)).some((f) => f.verified)) return { data: null, error: NEEDS_CODE };
      const shown = base32.encode(crypto.getRandomValues(new Uint8Array(20)), { padding: false });
      const id = crypto.randomUUID();
      await query(
        "INSERT INTO mfa_factors (id, user_id, secret, created_at) VALUES (?1, ?2, ?3, ?4)",
        id, s.user.id, await symmetricEncrypt({ key: secret, data: shown }), new Date().toISOString(),
      );
      const uri = `otpauth://totp/TecnoSecurity:${encodeURIComponent(s.user.email)}?secret=${shown}&issuer=TecnoSecurity&digits=6&period=${PERIOD}`;
      const svg = await QRCode.toString(uri, { type: "svg", margin: 1 });
      return { data: { id, type: "totp" as const, totp: { qr_code: `data:image/svg+xml;utf-8,${encodeURIComponent(svg)}`, secret: shown, uri } }, error: null };
    },
    async challengeAndVerify({ factorId, code }: { factorId: string; code: string }) {
      const s = await current();
      if (!s) return { data: null, error: NO_SESSION };
      if (!(await allow(["mfa", s.user.id]))) return { data: null, error: TOO_MANY };
      const wrong = { data: null, error: fail("mfa_verification_failed", "Invalid TOTP code entered", 422) };
      const factors = await query("SELECT id, secret, verified FROM mfa_factors WHERE user_id = ?1", s.user.id);
      const factor = factors.find((f) => f.id === factorId);
      if (!factor || !/^\d{6}$/.test(code)) return wrong;
      // Activar otra app exige haber escrito el código de la que ya está.
      if (!factor.verified && !s.session.mfa && factors.some((f) => f.verified)) return { data: null, error: NEEDS_CODE };
      const plain = await symmetricDecrypt({ key: secret, data: String(factor.secret) });
      const otp = createOTP(toBuffer(base32.decode(plain)) as never, { period: PERIOD, digits: 6 });
      const now = Math.floor(Date.now() / 1000 / PERIOD);
      let step = 0;
      for (const t of [now - 1, now, now + 1]) if (constantTimeEqual(code, await otp.hotp(t))) step = t;
      if (!step) return wrong;
      // `last_step < ?2`: el mismo código no sirve dos veces, ni a la vez.
      const [used] = await query("UPDATE mfa_factors SET last_step = ?2, verified = 1 WHERE id = ?1 AND last_step < ?2 RETURNING id", factorId, step);
      if (!used) return wrong;
      await db.batch([
        { sql: "UPDATE sessions SET mfa = 1 WHERE id = ?1", params: [s.session.id] },
        // Al activar la app se cierran las demás sesiones que entraron solo con la contraseña.
        ...(factor.verified ? [] : [{ sql: "DELETE FROM sessions WHERE user_id = ?1 AND id <> ?2 AND mfa = 0", params: [s.user.id, s.session.id] }]),
        { sql: "DELETE FROM attempts WHERE key = ?1", params: [`mfa:${s.user.id}`] },
      ]);
      forget();
      return { data: {}, error: null };
    },
    async unenroll({ factorId }: { factorId: string }) {
      const s = await current();
      if (!s) return { data: null, error: NO_SESSION };
      const mine = (await factorsOf(s.user.id)).find((f) => f.id === factorId);
      if (!mine) return { data: null, error: fail("mfa_factor_not_found", "Factor not found", 404) };
      if (mine.verified && !s.session.mfa) return { data: null, error: NEEDS_CODE };
      await db.batch([
        { sql: "DELETE FROM mfa_factors WHERE id = ?1 AND user_id = ?2", params: [factorId, s.user.id] },
        // Sin ninguna app, ninguna sesión sigue contando como verificada.
        { sql: "UPDATE sessions SET mfa = 0 WHERE user_id = ?1 AND NOT EXISTS (SELECT 1 FROM mfa_factors WHERE user_id = ?1 AND verified = 1)", params: [s.user.id] },
      ]);
      forget();
      return { data: { id: factorId }, error: null };
    },
  };

  // --- Entrar, registrarse y contraseña --------------------------------------------------------------

  const nobody = { user: null, session: null };
  const auth = {
    mfa,
    async getUser() {
      const s = await current();
      return s ? { data: { user: toUser(s) }, error: null } : { data: { user: null }, error: NO_SESSION };
    },
    async signInWithPassword({ email: raw, password }: { email: string; password: string }) {
      const email = cleanEmail(raw);
      // El límite por correo incluye la dirección: así nadie puede dejar a otra persona sin entrar.
      if (!(await allow(["signIn", `${email}|${ip}`], ...byIp("signInIp")))) return { data: nobody, error: TOO_MANY };
      const { data, error } = await call((h) => accounts.api.signInEmail({ body: { email, password }, headers: h, returnHeaders: true }));
      if (error) {
        return { data: nobody, error: error.code === "EMAIL_NOT_VERIFIED" ? fail("email_not_confirmed", "Email not confirmed") : fail("invalid_credentials", "Invalid login credentials") };
      }
      forget();
      await query("DELETE FROM attempts WHERE key = ?1", `signIn:${email}|${ip}`);
      // Las contraseñas traídas de Supabase pasan al formato nuevo la primera vez que se usan.
      const [old] = await query("SELECT id FROM accounts WHERE user_id = ?1 AND provider_id = 'credential' AND password LIKE '$2%'", data.user.id);
      if (old) {
        const { password: hasher } = await accounts.$context;
        await query("UPDATE accounts SET password = ?2, updated_at = ?3 WHERE id = ?1", String(old.id), await hasher.hash(password), new Date().toISOString());
      }
      return { data: { user: data.user, session: {} }, error: null };
    },
    async signUp({ email: raw, password, options }: { email: string; password: string; options?: { data?: Record<string, string> } }) {
      const email = cleanEmail(raw);
      if (!(await allow(...byIp("signUpIp")))) return { data: nobody, error: TOO_MANY };
      if (!(await mayMail(email))) return { data: nobody, error: fail("over_email_send_rate_limit", "For security purposes, wait a minute", 429) };
      const { first_name = "", last_name = "", company_name = "", tenant_id } = options?.data ?? {};
      // Una cuenta que nunca se confirmó no es de nadie todavía: vale el último registro, con un código nuevo.
      const [unused] = await query("SELECT id FROM users WHERE email = ?1 AND email_verified = 0 AND last_sign_in_at IS NULL", email);
      const { error } = await call((h) =>
        accounts.api.signUpEmail({
          body: {
            email, password, name: `${first_name} ${last_name}`.trim().slice(0, 160), first_name: first_name.slice(0, 80), last_name: last_name.slice(0, 80),
            company_name: company_name.slice(0, 80), signup_tenant: tenant_id,
          },
          headers: h,
          returnHeaders: true,
        }),
      );
      if (error) return { data: nobody, error: /^PASSWORD_TOO/.test(error.code) ? fail("weak_password", "Password should be at least 8 characters", 422) : error };
      if (unused) {
        const { password: hasher } = await accounts.$context;
        await db.batch([
          { sql: "UPDATE accounts SET password = ?2 WHERE user_id = ?1 AND provider_id = 'credential'", params: [String(unused.id), await hasher.hash(password)] },
          { sql: "UPDATE profiles SET first_name = ?2, last_name = ?3 WHERE id = ?1", params: [String(unused.id), first_name.slice(0, 80), last_name.slice(0, 80)] },
        ]);
        await accounts.api.sendVerificationOTP({ body: { email, type: "email-verification" } });
      }
      return { data: nobody, error: null };
    },
    /** Código de 6 cifras del registro, o enlace de "olvidé mi contraseña". */
    async verifyOtp(ask: { email: string; token: string; type: string } | { token_hash: string; type: string }) {
      const bad = { data: nobody, error: fail("otp_expired", "Token has expired or is invalid", 403) };
      const byEmail: Limited[] = "email" in ask ? [["code", cleanEmail(ask.email)]] : [];
      if (!(await allow(...byEmail, ...byIp("codeIp")))) return { data: nobody, error: TOO_MANY };
      if ("token_hash" in ask && ask.type !== "recovery") return bad;
      const { error } =
        "token_hash" in ask
          ? await call((h) => accounts.api.enterWithResetToken({ body: { token: ask.token_hash }, headers: h, returnHeaders: true }))
          : await call((h) => accounts.api.verifyEmailOTP({ body: { email: cleanEmail(ask.email), otp: ask.token }, headers: h, returnHeaders: true }));
      if (error) return bad;
      forget();
      return { data: nobody, error: null };
    },
    async resend({ email: raw }: { type: string; email: string }) {
      const email = cleanEmail(raw);
      if (!(await mayMail(email))) return { data: {}, error: TOO_MANY };
      // A una cuenta ya confirmada no se le envía nada; la respuesta es la misma.
      const [pending] = await query("SELECT id FROM users WHERE email = ?1 AND email_verified = 0", email);
      if (pending) await accounts.api.sendVerificationOTP({ body: { email, type: "email-verification" } });
      return { data: {}, error: null };
    },
    async resetPasswordForEmail(raw: string) {
      const email = cleanEmail(raw);
      if (!(await mayMail(email))) return { data: {}, error: TOO_MANY };
      const { error } = await call((h) => accounts.api.requestPasswordReset({ body: { email }, headers: h, returnHeaders: true }));
      return { data: {}, error };
    },
    /** Cambia la contraseña de quien entró con el enlace del correo, y cierra sus demás sesiones. */
    async updateUser({ password }: { password: string }) {
      const s = await current();
      if (!s) return { data: { user: null }, error: NO_SESSION };
      const needsLink = { data: { user: null }, error: fail("reauthentication_needed", "Password update requires a recovery link", 403) };
      if (!s.session.recovery || Date.now() - s.session.createdAt.getTime() > 60 * MINUTE) return needsLink;
      if (password.length < 8 || password.length > 128) return { data: { user: null }, error: fail("weak_password", "Password should be at least 8 characters", 422) };
      const { password: hasher } = await accounts.$context;
      // Se vuelve a mirar `recovery` al guardar: el permiso se gasta al usarlo.
      const unused = "EXISTS (SELECT 1 FROM sessions WHERE id = ?1 AND recovery = 1)";
      const [saved] = await db.batch([
        {
          sql: `INSERT INTO accounts (id, user_id, provider_id, account_id, password, created_at, updated_at)
            SELECT ?2, ?3, 'credential', ?3, ?4, ?5, ?5 WHERE ${unused}
            ON CONFLICT (provider_id, account_id) DO UPDATE SET password = excluded.password, updated_at = excluded.updated_at RETURNING id`,
          params: [s.session.id, crypto.randomUUID(), s.user.id, await hasher.hash(password), new Date().toISOString()],
        },
        { sql: `DELETE FROM sessions WHERE user_id = ?2 AND id <> ?1 AND ${unused}`, params: [s.session.id, s.user.id] },
        { sql: "UPDATE sessions SET recovery = 0 WHERE id = ?1", params: [s.session.id] },
      ]);
      forget();
      return saved.length ? { data: { user: toUser(s) }, error: null } : needsLink;
    },
    async signInWithOAuth({ provider, options }: { provider: string; options: { redirectTo: string } }) {
      if (provider !== "google" || !googleEnabled) return { data: { provider, url: null }, error: fail("provider_disabled", "Unsupported provider") };
      // `redirectTo` es /auth/confirm?next=…: aquí la vuelta de Google ya deja la sesión abierta y va directo a `next`.
      const back = new URL(options.redirectTo);
      const next = new URL(back.searchParams.get("next") ?? "/", back.origin);
      const { data, error } = await call((h) =>
        accounts.api.signInSocial({
          body: { provider: "google", callbackURL: next.origin === back.origin ? next.href : back.origin, errorCallbackURL: back.href, disableRedirect: true },
          headers: h,
          returnHeaders: true,
        }),
      );
      return error ? { data: { provider, url: null }, error } : { data: { provider, url: data.url ?? null }, error: null };
    },
    async signOut() {
      const { error } = await call((h) => accounts.api.signOut({ headers: h, returnHeaders: true }));
      forget();
      return { error };
    },
    /** Lo pregunta el cliente de archivos de Supabase, donde esta sesión no sirve. */
    async getSession() {
      return { data: { session: null }, error: null };
    },
    /** El nivel de la sesión se lee de la base en cada visita: no hay nada que renovar. */
    async refreshSession() {
      forget();
      return { data: {}, error: null };
    },
    /** Solo existe para Supabase: aquí la vuelta de Google la atiende /api/auth/callback. */
    async exchangeCodeForSession() {
      return { data: nobody, error: fail("flow_state_not_found", "Not used") };
    },
  };
  return { auth, actor };
}
