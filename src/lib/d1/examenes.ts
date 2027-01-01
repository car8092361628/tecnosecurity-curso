// Empezar y entregar un examen, y el certificado de quien lo aprueba. Equivale a start_exam_attempt y submit_exam_attempt.
import { insertBatch, updateBatch } from "./escritura.ts";
import { enrolled } from "./permisos.ts";
import { byId, now } from "./solicitudes.ts";
import type { Transaction } from "./transaccion.ts";

const MINUTE = 60_000;
/** Tiempo de más para que llegue una entrega hecha en el último segundo. */
const GRACE = 2 * MINUTE;

/** Número al azar de 0 a `limit` - 1, sin favorecer a ninguno. */
function randomBelow(limit: number): number {
  const top = Math.floor(2 ** 32 / limit) * limit;
  for (;;) {
    const [n] = crypto.getRandomValues(new Uint32Array(1));
    if (n < top) return n % limit;
  }
}
function shuffle<T>(list: readonly T[]): T[] {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// Sin letras ni números que se confunden: I, L, O, 0 y 1.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function newCertificateCode(prefix: string): string {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[randomBelow(ALPHABET.length)]).join("");
  return `${prefix}-${part()}-${part()}`;
}

type Exam = {
  course_id: string; published: number; course_published: number; time_limit_minutes: number; max_attempts: number; requires_lessons: number;
  questions_per_attempt: number | null; pass_score: number; modality: string; hours: number | null; course_title: string; tenant_id: string; cert_prefix: string;
};
async function examOf(tx: Transaction, id: string): Promise<Exam | undefined> {
  const own = ["course_id", "published", "time_limit_minutes", "max_attempts", "requires_lessons", "questions_per_attempt", "pass_score", "modality", "hours"];
  const columns = {
    ...Object.fromEntries(own.map((c) => [c, `x.${c}`])),
    course_published: "c.published", course_title: "c.title", tenant_id: "c.tenant_id", cert_prefix: "t.cert_prefix",
  };
  const [exam] = await tx.read<Exam>(columns, "exams x JOIN courses c ON c.id = x.course_id JOIN tenants t ON t.id = c.tenant_id WHERE x.id = ?3", id);
  return exam;
}
const count = async (tx: Transaction, from: string, ...values: string[]) => (await tx.read<{ n: number }>({ n: "count(*)" }, from, ...values))[0].n;

export async function startExamAttempt(tx: Transaction, { p_exam }: { p_exam: string }): Promise<string> {
  const user = tx.userId;
  if (!user) return tx.fail("Debes iniciar sesión");
  const exam = await examOf(tx, p_exam);
  if (!exam) return tx.fail("Examen no encontrado");
  if (!(exam.published && exam.course_published)) tx.fail("Este examen no está disponible");
  if (!(await tx.holds(enrolled("?3"), exam.course_id))) tx.fail("Inscripción válida requerida");
  const questions = await tx.read<{ id: string }>(["id"], "exam_questions WHERE exam_id = ?3 ORDER BY id", p_exam);
  if (!questions.length) tx.fail("El examen todavía no tiene preguntas");
  const attempts = await tx.read<{ id: string; passed: number | null; submitted_at: string | null; deadline: string }>(
    ["id", "passed", "submitted_at", "deadline"], "exam_attempts WHERE exam_id = ?3 AND user_id = ?1 ORDER BY started_at DESC, id", p_exam,
  );
  if (attempts.some((a) => a.passed)) tx.fail("Ya aprobaste este examen");
  // Si hay un intento abierto y con tiempo, se continúa ese.
  const open = attempts.find((a) => !a.submitted_at && Date.parse(a.deadline) > Date.now());
  if (open) return open.id;
  if (exam.requires_lessons) {
    const total = await count(tx, "lessons WHERE course_id = ?3", exam.course_id);
    const done = await count(tx, "progress p JOIN lessons l ON l.id = p.lesson_id WHERE p.user_id = ?1 AND l.course_id = ?3", exam.course_id);
    if (done < total) tx.fail("Primero completa todas las lecciones del curso");
  }
  if (attempts.length >= exam.max_attempts) tx.fail("Ya usaste todos tus intentos");

  const id = crypto.randomUUID();
  const started = Date.now();
  // Preguntas al azar del banco, en orden aleatorio; todas si el examen no fija una cantidad.
  const question_ids = shuffle(questions.map((q) => q.id)).slice(0, exam.questions_per_attempt ?? 1000);
  const deadline = new Date(started + exam.time_limit_minutes * MINUTE);
  tx.write(insertBatch("exam_attempts", [{ id, exam_id: p_exam, user_id: user, started_at: new Date(started), deadline, question_ids }], tx.writer));
  return id;
}

/** El certificado vigente del alumno en el curso, o uno nuevo. */
async function certificateFor(tx: Transaction, user: string, exam: Exam): Promise<string> {
  const [current] = await tx.read<{ code: string }>(
    ["code"], "certificates WHERE user_id = ?1 AND course_id = ?3 AND revoked = 0 ORDER BY issued_at DESC, id LIMIT 1", exam.course_id,
  );
  if (current) return current.code;
  const [profile] = await tx.read<{ first_name: string; last_name: string }>(["first_name", "last_name"], "profiles WHERE id = ?1");
  let code: string;
  do code = newCertificateCode(exam.cert_prefix);
  while (await tx.holds("EXISTS (SELECT 1 FROM certificates WHERE code = ?3)", code));
  tx.write(
    insertBatch("certificates", [{
      code, user_id: user, first_name: profile?.first_name || "Alumno", last_name: profile?.last_name ?? "", course_id: exam.course_id,
      course_title: exam.course_title, modality: exam.modality, hours: exam.hours, tenant_id: exam.tenant_id,
    }], tx.writer),
  );
  return code;
}

type Result = { score: number | null; passed: boolean | null; certificate_code: string | null };
/** Corrige el intento. `p_answers` lleva, por pregunta, el número de la opción elegida. */
export async function submitExamAttempt(tx: Transaction, { p_attempt, p_answers }: { p_attempt: string; p_answers: unknown }): Promise<Result[]> {
  const [attempt] = await tx.read<{
    exam_id: string; deadline: string; submitted_at: string | null; question_ids: string | null; score: number | null; passed: number | null; certificate_code: string | null;
  }>(["exam_id", "deadline", "submitted_at", "question_ids", "score", "passed", "certificate_code"], "exam_attempts WHERE id = ?3 AND user_id = ?1", p_attempt);
  if (!attempt) return tx.fail("Intento no encontrado");
  if (attempt.submitted_at) {
    return [{ score: attempt.score, passed: attempt.passed === null ? null : attempt.passed === 1, certificate_code: attempt.certificate_code }];
  }
  const late = Date.now() > Date.parse(attempt.deadline) + GRACE;
  const given = p_answers !== null && typeof p_answers === "object" && !Array.isArray(p_answers) && !late;
  const answers = given ? (p_answers as Record<string, unknown>) : {};
  const exam = await examOf(tx, attempt.exam_id);
  if (!exam?.published || !(await tx.holds(enrolled("?3"), exam.course_id))) return tx.fail("Inscripción válida requerida");

  const asked: string[] | null = attempt.question_ids === null ? null : JSON.parse(attempt.question_ids);
  const questions = (
    await tx.read<{ id: string; correct_index: number }>(["id", "correct_index"], "exam_questions WHERE exam_id = ?3 ORDER BY id", attempt.exam_id)
  ).filter((q) => !asked || asked.includes(q.id));
  const correct = questions.filter((q) => {
    const answer = Object.hasOwn(answers, q.id) ? answers[q.id] : null;
    return (typeof answer === "number" || typeof answer === "string") && /^\d+$/.test(String(answer)) && Number(answer) === q.correct_index;
  }).length;
  const score = questions.length ? Math.round((correct * 100) / questions.length) : 0;
  const passed = score >= exam.pass_score;
  const certificate_code = passed ? await certificateFor(tx, tx.userId!, exam) : null;
  tx.write(updateBatch("exam_attempts", { submitted_at: now(), score, passed, answers, certificate_code }, byId(p_attempt), tx.writer));
  return [{ score, passed, certificate_code }];
}
