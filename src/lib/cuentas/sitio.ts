// Une las cuentas de D1 con las páginas: cookies, correos y claves. Solo se usa en Cloudflare con DATA_BACKEND=d1.
import { getAuthStateVerificationIdentifier } from "@better-auth/core/utils/state";
import { cookies, headers } from "next/headers";
import { after } from "next/server";
import { cache } from "react";
import { fromBinding, type D1Binding } from "@/lib/d1/conexion";
import { sendEmail } from "@/lib/email";
import { currentOrigin } from "@/lib/tenant";
import { CODE_MINUTES, LINK_MINUTES, createAccounts, type Accounts, type Mail } from "./motor";
import { createSession, sentCookies, type Cookie } from "./sesion";

function secretKey() {
  const secret = process.env.AUTH_SECRET ?? "";
  if (secret.length < 32) throw new Error("Falta AUTH_SECRET (32 letras o más)");
  return secret;
}

async function sendMail(origin: string, { to, kind, value }: Mail) {
  const link = `${origin}/auth/confirm?type=recovery&token_hash=${encodeURIComponent(value)}&next=/nueva-contrasena`;
  const [subject, text] =
    kind === "codigo"
      ? [`${value} es tu código de verificación`, `Tu código para activar la cuenta es: ${value}\n\nVence en ${CODE_MINUTES} minutos. Si no creaste una cuenta en ${new URL(origin).host}, ignora este correo.`]
      : ["Elige una contraseña nueva", `Abre este enlace para elegir una contraseña nueva:\n${link}\n\nVence en ${LINK_MINUTES} minutos y sirve una sola vez. Si no lo pediste, ignora este correo: tu contraseña no cambió.`];
  const { error } = await sendEmail(to, subject, text);
  if (error) console.error("account mail failed", kind, error);
}

/** Termina el trabajo después de responder. Fuera de una visita, se hace en el momento. */
function background(task: Promise<unknown>) {
  try {
    after(() => task);
  } catch {
    task.catch((e) => console.error("account task failed", e));
  }
}

let last: { binding: D1Binding; origin: string; accounts: Accounts } | null = null;
function accountsFor(binding: D1Binding, origin: string): Accounts {
  if (last?.binding !== binding || last.origin !== origin) {
    const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = process.env;
    // Google solo acepta direcciones registradas: todos los sitios de las empresas vuelven por el dominio principal.
    const main = (process.env.NEXT_PUBLIC_SITE_URL || origin).replace(/\/$/, "");
    const google = clientId && clientSecret ? { clientId, clientSecret, redirectURI: `${main}/api/auth/callback/google` } : undefined;
    last = { binding, origin, accounts: createAccounts({ binding, origin, secret: secretKey(), google, background, send: (mail) => sendMail(origin, mail) }) };
  }
  return last.accounts;
}

const googleEnabled = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

/** Las cuentas de esta visita. Dentro de una misma página se reutiliza, para no buscar la sesión varias veces. */
export const siteSession = cache(async (binding: D1Binding) => {
  const [store, sent, origin] = await Promise.all([cookies(), headers(), currentOrigin()]);
  return createSession({
    accounts: accountsFor(binding, origin),
    db: fromBinding(binding),
    secret: secretKey(),
    ip: sent.get("cf-connecting-ip") ?? "",
    googleEnabled: googleEnabled(),
    jar: {
      getAll: () => store.getAll(),
      set(list) {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // Llamado desde una página, que no puede guardar cookies: la sesión se renueva en src/proxy.ts.
        }
      },
    },
  });
});

/** Alarga la sesión de quien sigue visitando el sitio. Devuelve las cookies que hay que guardar. */
export async function renewSession(binding: D1Binding, request: Request): Promise<Cookie[]> {
  if (!request.headers.get("cookie")?.includes("better-auth.session_token")) return [];
  const { headers: sent } = await accountsFor(binding, new URL(request.url).origin).api.getSession({ headers: request.headers, returnHeaders: true });
  return sentCookies(sent);
}

/** Vuelta de Google. Llega siempre al dominio principal y de allí sigue al sitio donde la persona empezó. */
export async function oauthCallback(binding: D1Binding, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const accounts = accountsFor(binding, url.origin);
  const state = url.searchParams.get("state");
  if (state) {
    const { internalAdapter } = await accounts.$context;
    const saved = await internalAdapter.findVerificationValue(getAuthStateVerificationIdentifier(state));
    // La dirección la guardó el propio sitio al empezar; no viene de quien visita.
    const started = saved && new URL((JSON.parse(saved.value) as { callbackURL: string }).callbackURL).origin;
    if (started && started !== url.origin) return Response.redirect(`${started}${url.pathname}${url.search}`, 302);
  }
  return accounts.handler(request);
}
