"use server";

import { parseArea, requireCourseEditor } from "@/lib/auth";
import { createBunnyUpload } from "@/lib/bunny";

/** Prepara la subida de un video protegido. Solo quien puede editar el curso. */
export async function prepareVideoUpload(courseId: string, area: string, title: string) {
  await requireCourseEditor(courseId, parseArea(area));
  return createBunnyUpload(title);
}
