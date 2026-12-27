import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { CourseEditor, LESSON_FIELDS, type EditableCourse, type EditorLesson } from "@/components/course-editor";

export default async function EditCourse({ params, searchParams }: PageProps<"/admin/cursos/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const { supabase, tenant } = await requireAdmin();
  const { data: course } = await supabase.from("courses").select("*").eq("id", id).eq("tenant_id", tenant.id).maybeSingle<EditableCourse>();
  if (!course) notFound();
  const [{ data: lessons }, { data: sections }, { data: instructor }, { data: categories }] = await Promise.all([
    supabase.from("lessons").select(LESSON_FIELDS).eq("course_id", id).order("position").returns<EditorLesson[]>(),
    supabase.from("sections").select("id, title, position").eq("course_id", id).order("position"),
    course.instructor_id
      ? supabase.from("instructors").select("display_name").eq("user_id", course.instructor_id).eq("tenant_id", tenant.id).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from("categories").select("id, name").eq("tenant_id", tenant.id).order("position").order("name"),
  ]);
  return <CourseEditor course={course} lessons={lessons ?? []} sections={sections ?? []} area="admin" sp={sp} instructorName={instructor?.display_name} categories={categories ?? []} />;
}
