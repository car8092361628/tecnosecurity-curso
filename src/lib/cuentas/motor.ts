// Cuentas en D1 con Better Auth: registro, contraseñas, códigos por correo, sesiones y Google. Lo usa sesion.ts.
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { emailOTP } from "better-auth/plugins";
import { compare } from "bcryptjs";
import * as z from "zod";
import { fromBinding, type D1Binding } from "../d1/conexion.ts";

export type Mail = { to: string; kind: "codigo" | "clave"; value: string };
export type AccountsConfig = {
  /** La base de D1 (`env.DB`). */
  binding: D1Binding;
  /** Dirección del sitio que se visita, sin "/" al final. */
  origin: string;
  /** Clave que firma las sesiones y cifra las apps autenticadoras. */
  secret: string;
  send: (mail: Mail) => Promise<void>;
  /** Para enviar el correo sin hacer esperar: si tardara más cuando la cuenta existe, se notaría. */
  background?: (task: Promise<unknown>) => void;
  google?: { clientId: string; clientSecret: string; redirectURI: string };
};

export const CODE_MINUTES = 15;
export const LINK_MINUTES = 60;
const DAY = 24 * 60 * 60;

/** Las contraseñas traídas de Supabase están en bcrypt; las nuevas, en scrypt. */
const isOldHash = (hash: string) => hash.startsWith("$2");

/** Entrar con el enlace de "olvidé mi contraseña". No tiene dirección web: solo se llama desde el servidor. */
const recovery = {
  id: "recuperacion",
  endpoints: {
    enterWithResetToken: createAuthEndpoint.serverOnly({ method: "POST", body: z.object({ token: z.string().min(1).max(200) }) }, async (ctx) => {
      const { internalAdapter } = ctx.context;
      const link = await internalAdapter.consumeVerificationValue(`reset-password:${ctx.body.token}`);
      const user = link && new Date(link.expiresAt) > new Date() ? await internalAdapter.findUserById(link.value) : null;
      if (!user) throw new APIError("BAD_REQUEST", { message: "El enlace venció o ya se usó", code: "INVALID_TOKEN" });
      // Abrir el enlace demuestra que el correo es suyo.
      if (!user.emailVerified) await internalAdapter.updateUser(user.id, { emailVerified: true });
      const session = await internalAdapter.createSession(user.id, false, { recovery: true }, true);
      await setSessionCookie(ctx, { session, user });
      return ctx.json({ userId: user.id });
    }),
  },
} satisfies BetterAuthPlugin;

const text = { type: "string", required: false, returned: true } as const;
const flag = { type: "boolean", required: false, input: false, defaultValue: false } as const;
const times = { createdAt: "created_at", updatedAt: "updated_at" };

export function createAccounts({ binding, origin, secret, send, background, google }: AccountsConfig) {
  return betterAuth({
    appName: "TecnoSecurity",
    baseURL: origin,
    basePath: "/api/auth",
    secret,
    database: binding as never,
    trustedOrigins: [origin],
    // Esa página muestra el aviso de que no se pudo entrar.
    onAPIError: { errorURL: `${origin}/auth/confirm` },
    telemetry: { enabled: false },
    logger: { level: "error" },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      autoSignIn: false,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: LINK_MINUTES * 60,
      sendResetPassword: ({ user, token }) => send({ to: user.email, kind: "clave", value: token }),
      password: { hash: hashPassword, verify: ({ hash, password }) => (isOldHash(hash) ? compare(password, hash) : verifyPassword({ hash, password })) },
    },
    emailVerification: { autoSignInAfterVerification: true, sendOnSignIn: false },
    socialProviders: google && {
      google: {
        ...google,
        prompt: "select_account",
        mapProfileToUser: (p) => ({ first_name: (p.given_name ?? p.name ?? "").slice(0, 80), last_name: (p.family_name ?? "").slice(0, 80) }),
      },
    },
    user: {
      modelName: "users",
      fields: { emailVerified: "email_verified", ...times },
      additionalFields: { first_name: text, last_name: text, company_name: text, signup_tenant: text },
    },
    session: {
      modelName: "sessions",
      fields: { userId: "user_id", expiresAt: "expires_at", ipAddress: "ip_address", userAgent: "user_agent", ...times },
      additionalFields: { mfa: flag, recovery: flag },
      expiresIn: 30 * DAY,
      updateAge: DAY,
    },
    account: {
      modelName: "accounts",
      fields: {
        userId: "user_id", accountId: "account_id", providerId: "provider_id", accessToken: "access_token", refreshToken: "refresh_token", idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at", refreshTokenExpiresAt: "refresh_token_expires_at", ...times,
      },
      // De Google solo interesa quién es: sus claves no se guardan.
      updateAccountOnSignIn: false,
      // Google ya comprobó el correo, así que sirve también para una cuenta que no escribió su código (ver el aviso de abajo).
      accountLinking: { requireLocalEmailVerified: false },
    },
    // El código del enlace de contraseña se guarda cifrado: leer la base no basta para usarlo.
    verification: { storeIdentifier: "hashed", modelName: "verifications", fields: { expiresAt: "expires_at", ...times } },
    databaseHooks: {
      account: {
        create: {
          before: async (account) => {
            // Alguien pudo registrar antes ese correo sin ser suyo: su contraseña nunca confirmada deja de servir.
            if (account.providerId !== "credential") {
              const sql = `DELETE FROM accounts WHERE user_id = ?1 AND provider_id = 'credential'
                AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND email_verified = 0 AND last_sign_in_at IS NULL)`;
              await fromBinding(binding).batch([{ sql, params: [account.userId] }]);
            }
            return {
              data: { ...account, accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null },
            };
          },
        },
      },
    },
    advanced: {
      database: { generateId: () => crypto.randomUUID() },
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      ...(background ? { backgroundTasks: { handler: background } } : {}),
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: CODE_MINUTES * 60,
        allowedAttempts: 5,
        storeOTP: "hashed",
        disableSignUp: true,
        overrideDefaultEmailVerification: true,
        sendVerificationOnSignUp: true,
        sendVerificationOTP: ({ email, otp }) => send({ to: email, kind: "codigo", value: otp }),
      }),
      recovery,
    ],
  });
}
export type Accounts = ReturnType<typeof createAccounts>;
