import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/postcss";
import vinext from "vinext";
import { defineConfig } from "vite";

// Compilación para Cloudflare Workers (npm run build:vinext). Vercel sigue usando next.config.ts.
// El navegador necesita saber si los archivos se suben a este sitio (DATA_BACKEND=d1) o a Supabase.
process.env.NEXT_PUBLIC_DATA_BACKEND = process.env.DATA_BACKEND === "d1" ? "d1" : "";

export default defineConfig({
  css: { postcss: { plugins: [tailwindcss()] } },
  plugins: [vinext(), cloudflare({ viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] } })],
});
