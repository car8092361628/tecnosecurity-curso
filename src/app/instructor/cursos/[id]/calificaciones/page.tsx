import { Gradebook } from "@/components/gradebook";

export const metadata = { title: "Calificaciones del curso" };

export default async function InstructorGradebookPage({ params, searchParams }: PageProps<"/instructor/cursos/[id]/calificaciones">) {
  const { id } = await params;
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <Gradebook courseId={id} area="instructor" sp={await searchParams} />
    </div>
  );
}
