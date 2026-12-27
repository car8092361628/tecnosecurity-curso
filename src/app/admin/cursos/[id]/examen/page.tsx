import { ExamEditor } from "@/components/exam-editor";

export const metadata = { title: "Examen del curso" };

export default async function ExamAdminPage({ params, searchParams }: PageProps<"/admin/cursos/[id]/examen">) {
  const { id } = await params;
  return <ExamEditor courseId={id} area="admin" sp={await searchParams} />;
}
