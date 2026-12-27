import type { MetadataRoute } from "next";
import { currentOrigin } from "@/lib/tenant";

export default async function robots(): Promise<MetadataRoute.Robots> {
  const origin = await currentOrigin();
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/admin", "/instructor", "/mi-cuenta", "/calendario", "/api", "/login", "/nueva-contrasena", "/recuperar"] },
    sitemap: `${origin}/sitemap.xml`,
  };
}
