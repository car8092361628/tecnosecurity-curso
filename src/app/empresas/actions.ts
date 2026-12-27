"use server";

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";

const str = (f: FormData, k: string, max: number) => String(f.get(k) ?? "").trim().slice(0, max);
const EMPLOYEES = new Set(["", "1-20", "21-100", "101-500", "500+"]);

/** Guarda la solicitud de una empresa interesada. El campo "website" es una trampa para robots. */
export async function submitLead(formData: FormData) {
  const back = (params: Record<string, string>) => redirect(`/empresas?${new URLSearchParams(params)}#contacto`);
  if (str(formData, "website", 200)) back({ ok: "1" });

  const values = {
    p_name: str(formData, "name", 100),
    p_company: str(formData, "company", 120),
    p_email: str(formData, "email", 200),
    p_phone: str(formData, "phone", 40),
    p_country: str(formData, "country", 60),
    p_employees: str(formData, "employees", 10),
    p_message: str(formData, "message", 2000),
  };
  if (values.p_name.length < 2) back({ error: "Escribe tu nombre." });
  if (values.p_company.length < 2) back({ error: "Escribe el nombre de tu empresa." });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(values.p_email)) back({ error: "Revisa tu correo electrónico." });
  if (!EMPLOYEES.has(values.p_employees)) values.p_employees = "";

  const { supabase, tenant } = await getCurrentUser();
  const { error } = await supabase.rpc("submit_sales_lead", { p_tenant: tenant.id, ...values });
  if (error) {
    const known = /Ya recibimos|muchas solicitudes/.test(error.message);
    back({ error: known ? error.message : "No pudimos enviar tu solicitud. Intenta de nuevo en un momento." });
  }
  back({ ok: "1" });
}
