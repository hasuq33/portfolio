import type { MetadataRoute } from "next";
import { configuredWebsiteOrigin } from "@/lib/website-origin";

export default function robots(): MetadataRoute.Robots {
  const origin = configuredWebsiteOrigin();
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/web", "/web/"] },
    ...(origin && { sitemap: origin + "/sitemap.xml" }),
  };
}
