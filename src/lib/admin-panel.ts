export type Overview = Record<
  | "users" | "users_7d" | "users_30d" | "active_7d" | "tenants" | "tenants_active"
  | "courses_published" | "courses_draft" | "courses_review" | "instructors_approved" | "instructors_pending"
  | "enrollments" | "enrollments_30d" | "lessons_done_7d" | "certificates" | "certificates_30d"
  | "exam_attempts_30d" | "exam_passed_30d" | "views_today" | "views_7d" | "visitors_7d" | "errors_24h" | "errors_open",
  number
>;

export type DailyRow = { day: string; views: number; visitors: number; signups: number; enrollments: number; lessons_done: number; errors: number };

export type Traffic = {
  pages: { path: string; views: number; visitors: number }[];
  referrers: { referrer: string; views: number }[];
  devices: { device: string; views: number }[];
  tenants: { name: string; views: number; visitors: number }[];
  courses: { title: string; tenant: string; enrollments: number; recent: number }[];
};

export type AppError = {
  id: number;
  source: "navegador" | "servidor";
  message: string;
  digest: string | null;
  path: string | null;
  stack: string | null;
  user_agent: string | null;
  resolved: boolean;
  created_at: string;
  tenants: { name: string } | null;
};

export const num = (n: number | null | undefined) => (n ?? 0).toLocaleString("es");
export const pct = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0);

export const DEVICE_LABEL: Record<string, string> = { escritorio: "Computadora", movil: "Celular", tableta: "Tableta" };

/** Días permitidos en los filtros de periodo. */
export function parseDays(value: string | string[] | undefined, fallback = 7) {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return [7, 30, 90].includes(n) ? n : fallback;
}
