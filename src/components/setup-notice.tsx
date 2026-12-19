export function SetupNotice() {
  return (
    <div className="mx-auto my-10 max-w-2xl rounded-2xl border border-amber-300 bg-amber-50 p-6 text-amber-900">
      <h2 className="text-lg font-bold">Falta conectar la base de datos</h2>
      <p className="mt-2 text-sm">
        Crea un proyecto gratis en Supabase, ejecuta <code>supabase/schema.sql</code> y copia
        <code> .env.example</code> como <code>.env.local</code> con tu URL y clave. Los pasos están en el README.
      </p>
    </div>
  );
}
