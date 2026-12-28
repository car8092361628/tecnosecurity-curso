import Link from "next/link";
import { getCurrentUser, getMyInstructor } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { isGuideRole, type GuideRole } from "@/lib/guide";
import { HelpCenter } from "@/components/help-center";

export const metadata = { title: "Ayuda", description: "Guía paso a paso de la plataforma para alumnos, maestros y empresas." };

export default async function HelpPage({ searchParams }: PageProps<"/ayuda">) {
  const { rol } = await searchParams;
  const ctx = isSupabaseConfigured() ? await getCurrentUser() : null;
  let role: GuideRole = "alumno";
  if (isGuideRole(rol)) role = rol;
  else if (ctx?.isTenantAdmin) role = "empresa";
  else if (ctx?.user && (await getMyInstructor())) role = "maestro";

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <p className="text-sm font-semibold uppercase tracking-wide text-brand-600">Centro de ayuda</p>
      <h1 className="mt-1 text-3xl font-extrabold">¿Cómo funciona la plataforma?</h1>
      <p className="mt-2 text-slate-600">
        Elija su rol y siga los pasos. Puede marcar cada paso al terminarlo; su avance queda guardado en este navegador.
        {ctx?.user && (
          <>
            {" "}Para ver lo que falta en su cuenta, abra <Link className="font-semibold text-brand-700 hover:underline" href="/primeros-pasos">Primeros pasos</Link>.
          </>
        )}
      </p>
      <div className="mt-8">
        <HelpCenter initialRole={role} loggedIn={Boolean(ctx?.user)} />
      </div>
    </div>
  );
}
