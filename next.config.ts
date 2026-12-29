import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Páginas dinámicas por defecto (usan la sesión del usuario vía cookies).
  cacheComponents: false,
  // No anuncia con qué está hecho el sitio.
  poweredByHeader: false,
  // Cabeceras de seguridad para todas las páginas.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Nadie puede mostrar el sitio dentro de un marco de otra página (evita engaños de "clickjacking").
          // La política de contenido (CSP) cambia en cada visita: la pone src/proxy.ts.
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
