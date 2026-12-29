import { TranslationEditor } from "@/components/translation-editor";

export const metadata = { title: "Idiomas del curso" };

export default async function InstructorTranslationsPage({ params, searchParams }: PageProps<"/instructor/cursos/[id]/idiomas">) {
  const { id } = await params;
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <TranslationEditor courseId={id} area="instructor" sp={await searchParams} />
    </div>
  );
}
