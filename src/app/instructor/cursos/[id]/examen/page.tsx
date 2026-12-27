import { ExamEditor } from "@/components/exam-editor";

export const metadata = { title: "Examen del curso" };

export default async function InstructorExamPage({ params, searchParams }: PageProps<"/instructor/cursos/[id]/examen">) {
  const { id } = await params;
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <ExamEditor courseId={id} area="instructor" sp={await searchParams} />
    </div>
  );
}
