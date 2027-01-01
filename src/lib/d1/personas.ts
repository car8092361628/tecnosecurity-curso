// Empresas y sus miembros: crear una empresa, entrar, asignar roles, importar e invitar alumnos.
import { bulkBatch, insertBatch, updateBatch, type Row, type Statement } from "./escritura.ts";
import { superAdmin, tenantAdmin } from "./permisos.ts";
import { approveInstructor, byId, now } from "./solicitudes.ts";
import { before, instructorSlug, left, size, trim } from "./textos.ts";
import type { Transaction } from "./transaccion.ts";

const userByEmail = async (tx: Transaction, email: string) =>
  (await tx.read<{ id: string }>(["id"], "users WHERE lower(email) = ?3 ORDER BY id LIMIT 1", email.toLowerCase()))[0]?.id;

/** Registro libre: no hace nada si la empresa no lo permite. */
export async function joinTenant(tx: Transaction, { p_tenant }: { p_tenant: string }): Promise<null> {
  const open = await tx.holds("EXISTS (SELECT 1 FROM tenants WHERE id = ?3 AND active = 1 AND open_signup = 1)", p_tenant);
  if (open && tx.userId) tx.write(insertBatch("memberships", [{ user_id: tx.userId, tenant_id: p_tenant }], tx.writer, "ignore"));
  return null;
}

type NewTenant = { p_name: string; p_slug: string; p_domain: string | null; p_admin_email: string | null };
export async function createTenant(tx: Transaction, { p_name, p_slug, p_domain, p_admin_email }: NewTenant): Promise<string> {
  if (!(await tx.holds(superAdmin))) tx.fail("Sin permiso");
  const id = crypto.randomUUID();
  const name = trim(p_name);
  tx.write(insertBatch("tenants", [{ id, name, slug: trim(p_slug).toLowerCase(), hero_title: `Cursos de ${name}` }], tx.writer));
  const domain = trim(p_domain).toLowerCase();
  if (domain) tx.write(insertBatch("tenant_domains", [{ domain, tenant_id: id }], tx.writer));
  const email = trim(p_admin_email);
  const admin = email && (await userByEmail(tx, email));
  if (admin) tx.write(insertBatch("memberships", [{ user_id: admin, tenant_id: id, role: "admin" }], tx.writer));
  return id;
}

export async function setMemberRole(tx: Transaction, { p_tenant, p_email, p_role }: { p_tenant: string; p_email: string; p_role: string }): Promise<string> {
  if (!(await tx.holds(tenantAdmin("?3"), p_tenant))) tx.fail("Sin permiso");
  if (!["admin", "instructor", "student"].includes(p_role)) tx.fail("Rol inválido");
  const root = await tx.holds(superAdmin);
  const user = await userByEmail(tx, trim(p_email));
  const [member] = user ? await tx.read<{ role: string }>(["role"], "memberships WHERE user_id = ?3 AND tenant_id = ?4", user, p_tenant) : [];
  if (!user || (!member && !root)) {
    return "Esa persona aún no es miembro de tu empresa: invítala desde Alumnos y, cuando acepte la invitación, asígnale el rol.";
  }
  if (user === tx.userId && p_role !== "admin" && !root) return "No puedes quitarte a ti mismo el rol de administrador.";
  const otherAdmin = "EXISTS (SELECT 1 FROM memberships WHERE tenant_id = ?3 AND role = 'admin' AND user_id <> ?4)";
  if (member?.role === "admin" && p_role !== "admin" && !(await tx.holds(otherAdmin, p_tenant, user))) {
    return "La empresa debe tener al menos un administrador.";
  }
  const own = (row: string, bind: (value: unknown) => string) => `${row}.user_id = ${bind(user)} AND ${row}.tenant_id = ${bind(p_tenant)}`;
  tx.write(
    member
      ? updateBatch("memberships", { role: p_role }, own, tx.writer)
      : insertBatch("memberships", [{ user_id: user, tenant_id: p_tenant, role: p_role }], tx.writer),
  );
  if (p_role === "instructor") {
    const [profile] = await tx.read<{ first_name: string; last_name: string }>(["first_name", "last_name"], "profiles WHERE id = ?3", user);
    const name = left(trim(`${profile?.first_name ?? ""} ${profile?.last_name ?? ""}`) || before(trim(p_email), "@"), 80);
    const display_name = size(name) < 2 ? "Instructor" : name;
    // Quien ya tenía perfil conserva su nombre y su dirección.
    await approveInstructor(tx, user, p_tenant, instructorSlug(display_name, user), {}, { display_name });
  } else if (member?.role === "instructor") {
    tx.write(updateBatch("instructors", { status: "rejected", review_note: "Ya no tiene el rol de instructor en la empresa." }, own, tx.writer));
  }
  return "ok";
}

/** La persona entra en la empresa que la invitó. Su correo tiene que estar confirmado. */
export async function acceptInvitation(tx: Transaction, { p_tenant }: { p_tenant: string }): Promise<boolean> {
  const [invitation] = await tx.read<{ id: string; first_name: string; last_name: string; group_id: string | null }>(
    { id: "i.id", first_name: "i.first_name", last_name: "i.last_name", group_id: "i.group_id" },
    `invitations i JOIN users u ON u.id = ?1 AND u.email_verified = 1 AND i.email = lower(u.email) JOIN tenants t ON t.id = i.tenant_id AND t.active = 1
      WHERE i.tenant_id = ?3 AND i.claimed_at IS NULL`, p_tenant,
  );
  const user = tx.userId;
  if (!user || !invitation) return false;
  tx.write(insertBatch("memberships", [{ user_id: user, tenant_id: p_tenant }], tx.writer, "ignore"));
  const [profile] = await tx.read<{ first_name: string; last_name: string }>(["first_name", "last_name"], "profiles WHERE id = ?1");
  if (profile) {
    const names = { first_name: profile.first_name || invitation.first_name, last_name: profile.last_name || invitation.last_name };
    tx.write(updateBatch("profiles", names, byId(user), tx.writer));
  }
  if (invitation.group_id) tx.write(insertBatch("group_members", [{ group_id: invitation.group_id, user_id: user }], tx.writer, "ignore"));
  tx.write(updateBatch("invitations", { claimed_at: now() }, byId(invitation.id), tx.writer));
  return true;
}

type Member = { id: string; email: string; first_name: string; last_name: string };
type Invitation = { email: string; first_name: string; last_name: string; group_id: string | null };
/**
 * Importa una lista de alumnos. A quien ya es miembro le ajusta el grupo; a los demás los invita. Con 2.000 filas no
 * cabe una consulta por fila: se resuelve en memoria y se guarda con una consulta por tabla.
 */
export async function importMembers(tx: Transaction, { p_tenant, p_rows }: { p_tenant: string; p_rows: Row[] }): Promise<{ added: number; invited: number; errors: string[] }> {
  if (!(await tx.holds(tenantAdmin("?3"), p_tenant))) tx.fail("Sin permiso");
  if (!Array.isArray(p_rows)) tx.fail("La lista no es válida");
  if (p_rows.length > 2000) tx.fail("Máximo 2000 filas por archivo");
  const field = (row: Row, name: string) => trim(String(row[name] ?? ""));
  const rows = p_rows.map((row) => ({
    email: field(row, "email").toLowerCase(), first: left(field(row, "first_name"), 80), last: left(field(row, "last_name"), 80), group: left(field(row, "group"), 80),
  }));
  const valid = rows.filter((r) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email));
  const errors = rows.filter((r) => !valid.includes(r)).map((r) => r.email || "(fila sin correo)");

  const groups = new Map(
    (await tx.read<{ name: string; id: string }>(["name", "id"], "groups WHERE tenant_id = ?3 ORDER BY id", p_tenant)).map((g) => [g.name, g.id]),
  );
  const members = new Map(
    (await tx.read<Member>(
      { id: "u.id", email: "lower(u.email)", first_name: "coalesce(p.first_name, '')", last_name: "coalesce(p.last_name, '')" },
      `json_each(?4) j JOIN users u ON lower(u.email) = j.value JOIN memberships m ON m.user_id = u.id AND m.tenant_id = ?3
        LEFT JOIN profiles p ON p.id = u.id ORDER BY u.id`, p_tenant, JSON.stringify([...new Set(valid.map((r) => r.email))]),
    )).map((m) => [m.email, m]),
  );
  const newGroups: { id: string; name: string }[] = [];
  const groupMembers: { group_id: string; user_id: string }[] = [];
  const renamed = new Set<Member>();
  const invitations = new Map<string, Invitation>();
  let added = 0;
  for (const { email, first, last, group } of valid) {
    if (group && !groups.has(group)) {
      const id = crypto.randomUUID();
      groups.set(group, id);
      newGroups.push({ id, name: group });
    }
    const group_id = groups.get(group) ?? null;
    const member = members.get(email);
    if (!member) {
      invitations.set(email, { email, first_name: first, last_name: last, group_id: group_id ?? invitations.get(email)?.group_id ?? null });
      continue;
    }
    added++;
    if ((first && !member.first_name) || (last && !member.last_name)) renamed.add(member);
    member.first_name ||= first;
    member.last_name ||= last;
    if (group_id) groupMembers.push({ group_id, user_id: member.id });
  }

  const from = (list: unknown[], sql: string): Statement[] => (list.length ? [{ sql, params: [JSON.stringify(list)] }] : []);
  const column = (name: string) => `json_extract(j.value, '$.${name}')`;
  const forTenant = (statements: Statement[]) => statements.map(({ sql, params }) => ({ sql, params: [...params, p_tenant] }));
  tx.write(
    bulkBatch([
      ...forTenant(from(newGroups, `INSERT INTO groups (id, tenant_id, name) SELECT ${column("id")}, ?2, ${column("name")} FROM json_each(?1) j`)),
      ...from([...renamed], `UPDATE profiles SET first_name = ${column("first_name")}, last_name = ${column("last_name")} FROM json_each(?1) j WHERE profiles.id = ${column("id")}`),
      ...from(groupMembers, `INSERT INTO group_members (group_id, user_id) SELECT ${column("group_id")}, ${column("user_id")} FROM json_each(?1) j WHERE true ON CONFLICT DO NOTHING`),
      ...forTenant(from([...invitations.values()], `INSERT INTO invitations (tenant_id, email, first_name, last_name, group_id)
        SELECT ?2, ${column("email")}, ${column("first_name")}, ${column("last_name")}, ${column("group_id")} FROM json_each(?1) j WHERE true
        ON CONFLICT (tenant_id, email) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name,
          group_id = coalesce(excluded.group_id, invitations.group_id), claimed_at = NULL`)),
    ], tx.writer),
  );
  return { added, invited: valid.length - added, errors };
}
