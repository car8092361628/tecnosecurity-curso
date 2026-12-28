import { getT } from "@/i18n/server";
import { getCurrentUser } from "@/lib/auth";
import { acceptInvitation } from "@/app/invitaciones/actions";

type Invitation = { tenant_id: string; tenant_slug: string; tenant_name: string };

/**
 * Sitio de una empresa (no la academia pública) visto por alguien con cuenta que no es miembro:
 * si la empresa lo invitó, puede aceptar aquí; si no, se le explica que el sitio es privado.
 */
export async function InvitationBar() {
  const { supabase, user, tenant, isMember, profile } = await getCurrentUser();
  if (!user || !tenant.id || isMember || profile?.is_super_admin) return null;
  const { t } = await getT();
  const { data } = await supabase.rpc("my_invitations");
  const invitation = ((data ?? []) as Invitation[]).find((i) => i.tenant_id === tenant.id);
  if (!invitation) {
    return (
      <div className="bg-amber-50 px-4 py-2 text-center text-sm text-amber-900">
        {t("El sitio de {name} es privado: para tomar sus cursos necesitas una invitación de la empresa.", { name: tenant.name })}
      </div>
    );
  }
  return (
    <form action={acceptInvitation} className="flex flex-wrap items-center justify-center gap-3 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">
      <input type="hidden" name="tenant_id" value={invitation.tenant_id} />
      <input type="hidden" name="next" value="/" />
      <span>{t("{name} te invitó a su sitio de cursos. Al aceptar, la empresa verá tu nombre, tu correo y tu avance.", { name: invitation.tenant_name })}</span>
      <button className="btn px-3 py-1 text-xs">{t("Aceptar invitación")}</button>
    </form>
  );
}
