import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Páginas dinámicas por defecto (usan la sesión del usuario vía cookies).
  cacheComponents: false,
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
