import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { signOut } from "@/app/login/actions";

export async function Header() {
  const { user, profile } = isSupabaseConfigured()
    ? await getCurrentUser()
    : { user: null, profile: null };

  return (
    <header className="bg-ink-900 text-white">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4">
        <Link href="/" className="flex items-center gap-2 text-lg font-bold">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-500 text-ink-900">TS</span>
          TecnoSecurity
        </Link>
        <nav className="flex items-center gap-4 text-sm">
          <Link href="/#cursos" className="hover:text-brand-100">Cursos</Link>
          <Link href="/verificar" className="hover:text-brand-100">Verificar</Link>
          {profile?.is_admin && <Link href="/admin" className="hover:text-brand-100">Administrar</Link>}
          {user ? (
            <>
              <Link href="/mi-cuenta" className="hover:text-brand-100">Mi cuenta</Link>
              <form action={signOut}>
                <button className="rounded-lg border border-white/30 px-3 py-1 hover:bg-white/10">Salir</button>
              </form>
            </>
          ) : (
            <Link href="/login" className="rounded-lg bg-brand-500 px-3 py-1 font-semibold text-ink-900 hover:bg-brand-100">
              Entrar
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
