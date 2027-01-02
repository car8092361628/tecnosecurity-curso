// Registro, entrada, contraseñas, segundo paso y Google sobre el motor de D1. No envía correos ni sale a internet.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { hashSync } from "bcryptjs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { createAccounts } from "../src/lib/cuentas/motor.ts";
import { cleanAccounts } from "../src/lib/cuentas/limpieza.ts";
import { createSession } from "../src/lib/cuentas/sesion.ts";
import { callRead } from "../src/lib/d1/consultas.ts";
import { fromBinding } from "../src/lib/d1/conexion.ts";
import { authorizeWithCode } from "../src/lib/mfa.ts";

const SECRET = "clave-de-prueba-de-mas-de-treinta-y-dos-letras";
const ORIGIN = "https://cursos.ejemplo.com";
const OPEN = "00000002-0000-4000-8000-000000000000";
const CLOSED = "00000002-0000-4000-8000-000000000001";
const PASSWORD = "una clave larga";
let mf;
let binding;
let db;
let mails = [];

before(async () => {
  mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: "export default {}", compatibilityDate: "2026-12-31", d1Databases: { DB: "cuentas" } }));
  binding = await mf.getD1Database("DB");
  for (const file of readdirSync("d1/migrations").sort()) {
    const sql = readFileSync(`d1/migrations/${file}`, "utf8").replace(/^\s*--.*$/gm, "");
    await binding.batch(sql.match(/\s*CREATE TRIGGER[\s\S]*?\nEND;|[\s\S]+?;[ \t]*$/gm).map((s) => binding.prepare(s)));
  }
  await binding.batch([
    binding.prepare("INSERT INTO tenants (id, slug, name, open_signup) VALUES (?, 'abierta', 'Abierta', 1)").bind(OPEN),
    binding.prepare("INSERT INTO tenants (id, slug, name, open_signup) VALUES (?, 'cerrada', 'Cerrada', 0)").bind(CLOSED),
  ]);
  db = fromBinding(binding);
});
after(() => mf?.dispose());
beforeEach(async () => {
  mails = [];
  await binding.prepare("DELETE FROM attempts").run();
});

const google = { clientId: "cliente", clientSecret: "secreto", redirectURI: `${ORIGIN}/api/auth/callback/google` };
const accounts = (origin = ORIGIN) => createAccounts({ binding, origin, secret: SECRET, google, send: async (mail) => void mails.push(mail) });
/** Un navegador: guarda sus cookies entre visitas. */
function browser(ip = "203.0.113.5", origin = ORIGIN) {
  const cookies = new Map();
  const jar = {
    getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
    set: (list) => list.forEach((c) => (c.options.maxAge === 0 ? cookies.delete(c.name) : cookies.set(c.name, c.value))),
  };
  const engine = accounts(origin);
  // Cada llamada es una visita nueva, como en el sitio.
  const visit = () => createSession({ accounts: engine, db, secret: SECRET, jar, ip, googleEnabled: true });
  return { cookies, jar, engine, get auth() { return visit().auth; }, actor: () => visit().actor() };
}
const one = (sql, ...values) => binding.prepare(sql).bind(...values).first();
const ok = ({ data, error }) => (assert.equal(error, null, JSON.stringify(error)), data);
const level = async (b) => ok(await b.auth.mfa.getAuthenticatorAssuranceLevel());

async function join(email, data = {}) {
  const b = browser();
  ok(await b.auth.signUp({ email, password: PASSWORD, options: { data: { first_name: "Ana", last_name: "Peña", tenant_id: OPEN, ...data } } }));
  ok(await b.auth.verifyOtp({ email, token: mails.at(-1).value, type: "email" }));
  return b;
}
const codeFor = (shown, shift = 0) => createOTP(base32.decode(shown).buffer, { digits: 6 }).hotp(Math.floor(Date.now() / 30_000) + shift);
async function withApp(email) {
  const b = await join(email);
  const { id, totp } = ok(await b.auth.mfa.enroll({ factorType: "totp" }));
  ok(await b.auth.mfa.challengeAndVerify({ factorId: id, code: await codeFor(totp.secret, -1) }));
  return { b, id, shown: totp.secret };
}

test("una cuenta nueva espera su código, y al confirmarla queda con perfil y en la academia abierta", async () => {
  const b = browser();
  ok(await b.auth.signUp({ email: "Ana@Ejemplo.com ", password: PASSWORD, options: { data: { first_name: "Ana", last_name: "Peña", company_name: "Demo", tenant_id: OPEN } } }));
  assert.equal(b.cookies.size, 0);
  assert.deepEqual(mails.map((m) => [m.to, m.kind, /^\d{6}$/.test(m.value)]), [["ana@ejemplo.com", "codigo", true]]);
  assert.equal((await b.auth.signInWithPassword({ email: "ana@ejemplo.com", password: PASSWORD })).error.code, "email_not_confirmed");
  const wrong = mails[0].value === "000000" ? "111111" : "000000";
  assert.equal((await b.auth.verifyOtp({ email: "ana@ejemplo.com", token: wrong, type: "email" })).error.code, "otp_expired");
  ok(await b.auth.verifyOtp({ email: "ana@ejemplo.com", token: mails[0].value, type: "email" }));
  const { user } = ok(await b.auth.getUser());
  assert.deepEqual([user.email, user.user_metadata.company_name], ["ana@ejemplo.com", "Demo"]);
  assert.deepEqual(await one("SELECT first_name, last_name, is_super_admin FROM profiles WHERE id = ?", user.id), { first_name: "Ana", last_name: "Peña", is_super_admin: 0 });
  assert.deepEqual(await one("SELECT tenant_id, role FROM memberships WHERE user_id = ?", user.id), { tenant_id: OPEN, role: "student" });
  assert.ok((await one("SELECT last_sign_in_at AS x FROM users WHERE id = ?", user.id)).x);
  assert.deepEqual(await b.actor(), { userId: user.id, mfa: false });
  assert.equal(await callRead(db, "my_email_verified", {}, await b.actor()), true);
  // El código no sirve otra vez.
  assert.equal((await browser().auth.verifyOtp({ email: "ana@ejemplo.com", token: mails[0].value, type: "email" })).error.code, "otp_expired");
});

test("quien se registra no puede darse permisos ni entrar a una empresa cerrada", async () => {
  await join("cerrada@ejemplo.com", { tenant_id: CLOSED, is_super_admin: "true", email_verified: "true" });
  const row = await one("SELECT p.is_super_admin AS s, (SELECT count(*) FROM memberships m WHERE m.user_id = p.id) AS n FROM profiles p JOIN users u ON u.id = p.id WHERE u.email = 'cerrada@ejemplo.com'");
  assert.deepEqual(row, { s: 0, n: 0 });
});

test("registrarse con un correo que ya existe no lo revela ni cambia la cuenta", async () => {
  await join("repetida@ejemplo.com");
  await binding.prepare("DELETE FROM attempts").run();
  const before = await one("SELECT password FROM accounts a JOIN users u ON u.id = a.user_id WHERE u.email = 'repetida@ejemplo.com'");
  mails = [];
  ok(await browser().auth.signUp({ email: "repetida@ejemplo.com", password: "otra clave larga", options: { data: { first_name: "Mala" } } }));
  assert.deepEqual(mails, []);
  assert.deepEqual(await one("SELECT password FROM accounts a JOIN users u ON u.id = a.user_id WHERE u.email = 'repetida@ejemplo.com'"), before);
});

test("una contraseña traída de Supabase sirve y pasa al formato nuevo", async () => {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await binding.batch([
    binding.prepare("INSERT INTO users (id, email, email_verified) VALUES (?, 'antigua@ejemplo.com', 1)").bind(id),
    binding.prepare("INSERT INTO accounts (id, user_id, provider_id, account_id, password, created_at, updated_at) VALUES (?1, ?1, 'credential', ?1, ?2, ?3, ?3)").bind(id, hashSync("vieja clave", 10), now),
  ]);
  const b = browser();
  assert.equal((await b.auth.signInWithPassword({ email: "antigua@ejemplo.com", password: "vieja clav" })).error.code, "invalid_credentials");
  ok(await b.auth.signInWithPassword({ email: "antigua@ejemplo.com", password: "vieja clave" }));
  assert.doesNotMatch((await one("SELECT password FROM accounts WHERE id = ?", id)).password, /^\$2/);
  ok(await browser().auth.signInWithPassword({ email: "ANTIGUA@ejemplo.com", password: "vieja clave" }));
});

test("olvidé mi contraseña: el enlace sirve una vez, cierra las otras sesiones y no salta el segundo paso", async () => {
  const { b: old } = await withApp("olvido@ejemplo.com");
  await binding.prepare("DELETE FROM attempts").run();
  mails = [];
  ok(await browser().auth.resetPasswordForEmail("nadie@ejemplo.com"));
  assert.deepEqual(mails, []);
  ok(await browser().auth.resetPasswordForEmail("olvido@ejemplo.com"));
  const token_hash = mails[0].value;
  const b = browser();
  ok(await b.auth.verifyOtp({ token_hash, type: "recovery" }));
  assert.equal((await browser().auth.verifyOtp({ token_hash, type: "recovery" })).error.code, "otp_expired");
  assert.deepEqual(await level(b), { currentLevel: "aal1", nextLevel: "aal2", currentAuthenticationMethods: [] });
  assert.equal((await b.auth.updateUser({ password: "corta" })).error.code, "weak_password");
  ok(await b.auth.updateUser({ password: "la clave nueva" }));
  assert.equal((await b.auth.updateUser({ password: "otra clave nueva" })).error.code, "reauthentication_needed");
  assert.equal((await old.auth.getUser()).data.user, null);
  assert.ok((await b.auth.getUser()).data.user);
  assert.equal((await browser().auth.signInWithPassword({ email: "olvido@ejemplo.com", password: PASSWORD })).error.code, "invalid_credentials");
  ok(await browser().auth.signInWithPassword({ email: "olvido@ejemplo.com", password: "la clave nueva" }));
});

test("sin el enlace del correo no se cambia la contraseña", async () => {
  const b = await join("directo@ejemplo.com");
  assert.equal((await b.auth.updateUser({ password: "la clave nueva" })).error.code, "reauthentication_needed");
});

test("segundo paso: activar, entrar con código, no repetirlo y quitarlo", async () => {
  const other = await join("doble@ejemplo.com");
  const b = browser();
  ok(await b.auth.signInWithPassword({ email: "doble@ejemplo.com", password: PASSWORD }));
  const { id, totp } = ok(await b.auth.mfa.enroll({ factorType: "totp" }));
  assert.match(totp.qr_code, /^data:image\/svg\+xml/);
  assert.doesNotMatch((await one("SELECT secret FROM mfa_factors WHERE id = ?", id)).secret, new RegExp(totp.secret));
  assert.equal((await level(b)).nextLevel, "aal1");
  const code = await codeFor(totp.secret);
  ok(await b.auth.mfa.challengeAndVerify({ factorId: id, code }));
  assert.equal((await b.actor()).mfa, true);
  // La otra sesión, que entró solo con la contraseña, se cerró.
  assert.equal((await other.auth.getUser()).data.user, null);

  const c = browser();
  ok(await c.auth.signInWithPassword({ email: "doble@ejemplo.com", password: PASSWORD }));
  assert.deepEqual([(await level(c)).currentLevel, (await c.actor()).mfa], ["aal1", false]);
  assert.equal((await c.auth.mfa.challengeAndVerify({ factorId: id, code })).error.code, "mfa_verification_failed");
  // Sin el código no puede quitar la app ni agregar otra suya.
  assert.equal((await c.auth.mfa.unenroll({ factorId: id })).error.code, "insufficient_aal");
  assert.equal((await c.auth.mfa.enroll({ factorType: "totp" })).error.code, "insufficient_aal");
  const next = await codeFor(totp.secret, 1);
  const both = await Promise.all([1, 2].map(() => c.auth.mfa.challengeAndVerify({ factorId: id, code: next })));
  assert.equal(both.filter((r) => !r.error).length, 1);
  assert.equal((await level(c)).currentLevel, "aal2");

  ok(await b.auth.mfa.unenroll({ factorId: id }));
  assert.deepEqual([(await b.actor()).mfa, (await c.actor()).mfa], [false, false]);
});

test("nadie usa ni quita la app de otra persona", async () => {
  const { id, shown } = await withApp("duena@ejemplo.com");
  await binding.prepare("DELETE FROM attempts").run();
  const b = await join("ajena@ejemplo.com");
  assert.equal((await b.auth.mfa.challengeAndVerify({ factorId: id, code: await codeFor(shown, 1) })).error.code, "mfa_verification_failed");
  assert.equal((await b.auth.mfa.unenroll({ factorId: id })).error.code, "mfa_factor_not_found");
});

test("devolver dinero pide un código nuevo aunque la sesión ya esté verificada", async () => {
  const { b, shown } = await withApp("reembolsos@ejemplo.com");
  assert.equal((await level(b)).currentLevel, "aal2");
  assert.match(await authorizeWithCode(b, null), /6 dígitos/);
  // El código con el que se activó la app ya se usó.
  assert.match(await authorizeWithCode(b, await codeFor(shown, -1)), /ya se usó/);
  const code = await codeFor(shown, 1);
  assert.equal(await authorizeWithCode(b, code), null);
  assert.match(await authorizeWithCode(b, code), /ya se usó/);
});

test("los intentos tienen un límite y no dejan a otros sin entrar", async () => {
  const { id, b } = await withApp("limite@ejemplo.com");
  const bad = browser("198.51.100.1");
  for (let n = 0; n < 10; n++) assert.equal((await bad.auth.signInWithPassword({ email: "limite@ejemplo.com", password: "no es" })).error.code, "invalid_credentials");
  assert.equal((await bad.auth.signInWithPassword({ email: "limite@ejemplo.com", password: PASSWORD })).error.code, "over_request_rate_limit");
  ok(await browser("198.51.100.2").auth.signInWithPassword({ email: "limite@ejemplo.com", password: PASSWORD }));
  const codes = [];
  for (let n = 0; n < 7; n++) codes.push((await b.auth.mfa.challengeAndVerify({ factorId: id, code: "abc" })).error.code);
  assert.equal(codes.at(-1), "over_request_rate_limit");
  ok(await bad.auth.resetPasswordForEmail("limite@ejemplo.com").then((r) => (r.error?.status === 429 ? { data: {}, error: null } : r)));
  assert.equal((await bad.auth.resetPasswordForEmail("limite@ejemplo.com")).error.code, "over_request_rate_limit");
});

test("un código de registro se bloquea tras varios intentos", async () => {
  const b = browser();
  ok(await b.auth.signUp({ email: "adivina@ejemplo.com", password: PASSWORD }));
  const real = mails[0].value;
  for (let n = 0; n < 6; n++) await b.auth.verifyOtp({ email: "adivina@ejemplo.com", token: real === "000000" ? "111111" : "000000", type: "email" });
  assert.equal((await b.auth.verifyOtp({ email: "adivina@ejemplo.com", token: real, type: "email" })).error.code, "otp_expired");
});

test("salir cierra la sesión en la base, y una cookie inventada no entra", async () => {
  const b = await join("salir@ejemplo.com");
  const copy = browser();
  for (const [k, v] of b.cookies) copy.cookies.set(k, v);
  assert.ok((await copy.auth.getUser()).data.user);
  ok({ data: 1, ...(await b.auth.signOut()) });
  assert.equal((await copy.auth.getUser()).data.user, null);
  const fake = browser();
  const { token } = await one("SELECT token FROM sessions LIMIT 1");
  fake.cookies.set("__Secure-better-auth.session_token", `${token}.firmafalsa`);
  assert.equal((await fake.auth.getUser()).data.user, null);
});

/** Hace de Google: devuelve la identidad que se le diga. */
async function throughGoogle(b, profile, next = "/mi-cuenta") {
  const { url } = ok(await b.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${ORIGIN}/auth/confirm?next=${encodeURIComponent(next)}` } }));
  const ask = new URL(url);
  assert.equal(ask.searchParams.get("redirect_uri"), google.redirectURI);
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const id_token = `${part({ alg: "RS256" })}.${part({ iss: "https://accounts.google.com", aud: "cliente", iat: now, exp: now + 600, nonce: ask.searchParams.get("nonce") ?? undefined, ...profile })}.x`;
  const real = globalThis.fetch;
  globalThis.fetch = async (to) => {
    assert.match(String(to?.url ?? to), /^https:\/\/oauth2\.googleapis\.com\/token/);
    return Response.json({ access_token: "a", id_token, token_type: "Bearer", expires_in: 600, scope: "openid email" });
  };
  try {
    const request = new Request(`${ORIGIN}/api/auth/callback/google?code=c&state=${ask.searchParams.get("state")}`, { headers: { cookie: b.jar.getAll().map((c) => `${c.name}=${c.value}`).join("; ") } });
    const response = await b.engine.handler(request);
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(";");
      const at = pair.indexOf("=");
      if (/max-age=0/i.test(header)) b.cookies.delete(pair.slice(0, at));
      else b.cookies.set(pair.slice(0, at), decodeURIComponent(pair.slice(at + 1)));
    }
    return response.headers.get("location");
  } finally {
    globalThis.fetch = real;
  }
}

test("entrar con Google crea la cuenta, se une a la que ya existe y no guarda sus claves", async () => {
  const b = browser();
  const person = { sub: "g-1", email: "gmail@ejemplo.com", email_verified: true, given_name: "Gema", family_name: "Ruiz", name: "Gema Ruiz" };
  assert.equal(await throughGoogle(b, person), `${ORIGIN}/mi-cuenta`);
  const { user } = ok(await b.auth.getUser());
  assert.deepEqual(await one("SELECT first_name, last_name FROM profiles WHERE id = ?", user.id), { first_name: "Gema", last_name: "Ruiz" });
  assert.deepEqual(await one("SELECT access_token, refresh_token, id_token FROM accounts WHERE user_id = ?", user.id), { access_token: null, refresh_token: null, id_token: null });

  const { b: owner } = await withApp("conclave@ejemplo.com");
  const mine = ok(await owner.auth.getUser()).user.id;
  const c = browser();
  await throughGoogle(c, { ...person, sub: "g-2", email: "conclave@ejemplo.com" });
  assert.equal(ok(await c.auth.getUser()).user.id, mine);
  // Google no salta el segundo paso.
  assert.deepEqual([(await level(c)).currentLevel, (await level(c)).nextLevel], ["aal1", "aal2"]);
});

test("quien registró antes un correo ajeno, sin confirmarlo, no se queda con la cuenta", async () => {
  const signUp = (b, email, password, first_name) => b.auth.signUp({ email, password, options: { data: { first_name, tenant_id: OPEN } } });
  ok(await signUp(browser(), "previa@ejemplo.com", "clave del otro", "Otro"));
  await binding.prepare("DELETE FROM attempts").run();
  // La dueña se registra: recibe un código y vale su contraseña, no la anterior.
  const b = browser();
  ok(await signUp(b, "previa@ejemplo.com", PASSWORD, "Dueña"));
  assert.equal(mails.length, 2);
  ok(await b.auth.verifyOtp({ email: "previa@ejemplo.com", token: mails[1].value, type: "email" }));
  assert.equal((await one("SELECT p.first_name FROM profiles p JOIN users u ON u.id = p.id WHERE u.email = 'previa@ejemplo.com'")).first_name, "Dueña");
  assert.equal((await browser().auth.signInWithPassword({ email: "previa@ejemplo.com", password: "clave del otro" })).error.code, "invalid_credentials");
  // Con Google pasa lo mismo.
  ok(await signUp(browser(), "previa2@ejemplo.com", "clave del otro", "Otro"));
  const c = browser();
  assert.equal(await throughGoogle(c, { sub: "g-4", email: "previa2@ejemplo.com", email_verified: true, name: "Dueña" }), `${ORIGIN}/mi-cuenta`);
  assert.ok((await c.auth.getUser()).data.user);
  assert.equal((await browser().auth.signInWithPassword({ email: "previa2@ejemplo.com", password: "clave del otro" })).error.code, "invalid_credentials");
});

test("un correo que Google no confirmó no entra en la cuenta de otra persona", async () => {
  await join("victima@ejemplo.com");
  const b = browser();
  const to = await throughGoogle(b, { sub: "g-3", email: "victima@ejemplo.com", email_verified: false, name: "X" });
  assert.match(to, /\/auth\/confirm\?.*error=/);
  assert.equal((await b.auth.getUser()).data.user, null);
});

test("la vuelta de Google solo vale en el navegador que la pidió", async () => {
  const b = browser();
  const { url } = ok(await b.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${ORIGIN}/auth/confirm?next=/` } }));
  const res = await accounts().handler(new Request(`${ORIGIN}/api/auth/callback/google?code=c&state=${new URL(url).searchParams.get("state")}`));
  assert.match(res.headers.get("location"), /error=/);
});

test("la limpieza diaria borra solo lo vencido", async () => {
  const b = await join("limpia@ejemplo.com");
  await binding.prepare("INSERT INTO attempts VALUES ('viejo', 1, '2020-01-01T00:00:00.000Z')").run();
  await cleanAccounts(db);
  assert.equal((await one("SELECT count(*) AS n FROM attempts WHERE key = 'viejo'")).n, 0);
  assert.ok((await b.auth.getUser()).data.user);
});
