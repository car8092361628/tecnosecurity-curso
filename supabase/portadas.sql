-- Portadas de los dos cursos de la academia principal (slug tecnosecurity).
-- Ejecutar DESPUÉS de publicar las imágenes de public/portadas/.
-- Solo rellena cursos sin imagen: no pisa una portada puesta a mano.
-- Para deshacer: Administrar → Cursos → abrir el curso → borrar "Imagen (URL)".
update public.courses c
set image_url = '/portadas/' || c.slug || '.jpg'
from public.tenants t
where t.id = c.tenant_id
  and t.slug = 'tecnosecurity'
  and c.slug in ('ciberseguridad-basica', 'como-usar-la-plataforma')
  and coalesce(c.image_url, '') = '';
