import { notFound } from "next/navigation";
import { requireInstructor } from "@/lib/auth";
import { CourseEditor, type EditableCourse } from "@/components/course-editor";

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
  const { data: lessons } = await supabase.from("lessons").select("id, position, title, video_url, content").eq("course_id", id).order("position");
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <CourseEditor course={course} lessons={lessons ?? []} area="instructor" sp={sp} />
    </div>
  );
}
