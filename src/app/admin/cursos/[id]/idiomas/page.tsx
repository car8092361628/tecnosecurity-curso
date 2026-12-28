import { TranslationEditor } from "@/components/translation-editor";

export const metadata = { title: "Idiomas del curso" };

export default async function AdminTranslationsPage({ params, searchParams }: PageProps<"/admin/cursos/[id]/idiomas">) {
  const { id } = await params;
  return <TranslationEditor courseId={id} area="admin" sp={await searchParams} />;
}
