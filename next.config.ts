import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Páginas dinámicas por defecto (usan la sesión del usuario vía cookies).
  cacheComponents: false,
  // Cabeceras de seguridad para todas las páginas.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Nadie puede mostrar el sitio dentro de un marco de otra página (evita engaños de "clickjacking").
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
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
