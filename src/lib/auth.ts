import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Profile = {
  id: string;
  first_name: string;
  last_name: string;
  is_admin: boolean;
};

export async function getCurrentUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { supabase, user: null, profile: null as Profile | null };
  const { data: profile } = await supabase
    .from("profiles")
    .select("id, first_name, last_name, is_admin")
    .eq("id", user.id)
    .maybeSingle<Profile>();
  return { supabase, user, profile };
}

export async function requireUser(next = "/") {
  const ctx = await getCurrentUser();
  if (!ctx.user) redirect(`/login?next=${encodeURIComponent(next)}`);
  return ctx as typeof ctx & { user: NonNullable<typeof ctx.user> };
}

export async function requireAdmin() {
  const ctx = await requireUser("/admin");
  if (!ctx.profile?.is_admin) redirect("/");
  return ctx;
}
