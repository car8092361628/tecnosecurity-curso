import { Gradebook } from "@/components/gradebook";

export const metadata = { title: "Calificaciones del curso" };

export default async function AdminGradebookPage({ params, searchParams }: PageProps<"/admin/cursos/[id]/calificaciones">) {
  const { id } = await params;
  return <Gradebook courseId={id} area="admin" sp={await searchParams} />;
}
