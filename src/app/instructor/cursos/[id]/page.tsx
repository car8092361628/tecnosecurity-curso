import { notFound } from "next/navigation";
import { requireInstructor } from "@/lib/auth";
import { CourseEditor, LESSON_FIELDS, type EditableCourse, type EditorLesson } from "@/components/course-editor";

export const metadata = { title: "Editar curso" };

export default async function InstructorCourse({ params, searchParams }: PageProps<"/instructor/cursos/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const { supabase, user, tenant } = await requireInstructor();
  const { data: course } = await supabase
    .from("courses")
    .select("*")
    .eq("id", id)
    .eq("tenant_id", tenant.id)
    .eq("instructor_id", user.id)
    .maybeSingle<EditableCourse>();
  if (!course) notFound();
  const [{ data: lessons }, { data: sections }, { data: categories }] = await Promise.all([
    supabase.from("lessons").select(LESSON_FIELDS).eq("course_id", id).order("position").returns<EditorLesson[]>(),
    supabase.from("sections").select("id, title, position").eq("course_id", id).order("position"),
    supabase.from("categories").select("id, name").eq("tenant_id", tenant.id).order("position").order("name"),
  ]);
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <CourseEditor course={course} lessons={lessons ?? []} sections={sections ?? []} area="instructor" sp={sp} categories={categories ?? []} />
    </div>
  );
}
