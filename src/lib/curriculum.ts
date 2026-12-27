export type LessonKind = "video" | "texto" | "archivo" | "en_vivo" | "tarea";

export const KIND_LABEL: Record<LessonKind, string> = {
  video: "Video",
  texto: "Lectura",
  archivo: "Descargable",
  en_vivo: "Clase en vivo",
  tarea: "Tarea",
};
export const KIND_ICON: Record<LessonKind, string> = { video: "▶", texto: "📄", archivo: "⬇", en_vivo: "●", tarea: "✎" };

export type SectionRow = { id: string; title: string; position: number };
export type LessonRow = { id: string; position: number; section_id: string | null };

/**
 * Ordena el temario: primero las lecciones sin sección, luego cada sección en su orden.
 * Devuelve los grupos para mostrar y la lista plana en el orden en que se ven las lecciones.
 */
export function orderCurriculum<S extends SectionRow, L extends LessonRow>(sections: S[], lessons: L[]) {
  const sortedSections = [...sections].sort((a, b) => a.position - b.position);
  const byPos = (a: L, b: L) => a.position - b.position;
  const known = new Set(sortedSections.map((s) => s.id));
  const loose = lessons.filter((l) => !l.section_id || !known.has(l.section_id)).sort(byPos);
  const groups: { section: S | null; lessons: L[] }[] = [];
  if (loose.length || sortedSections.length === 0) groups.push({ section: null, lessons: loose });
  for (const s of sortedSections) groups.push({ section: s, lessons: lessons.filter((l) => l.section_id === s.id).sort(byPos) });
  return { groups, flat: groups.flatMap((g) => g.lessons) };
}

export const formatMinutes = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim() : `${m} min`);

/** Fila de la función course_syllabus: el temario sin el contenido de las lecciones. */
export type SyllabusRow = { id: string; title: string; position: number; section_id: string | null; kind: LessonKind; duration_minutes: number | null; is_preview: boolean };
