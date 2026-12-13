import type { MetadataRoute } from "next";
import { websiteRoutes } from "@/config/website-navigation";
import { configuredWebsiteOrigin } from "@/lib/website-origin";

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = configuredWebsiteOrigin();
  if (!origin) return [];
  return [
    websiteRoutes.home,
    websiteRoutes.journalIndex,
    websiteRoutes.contact,
  ].map((path) => ({ url: origin + path }));
}
