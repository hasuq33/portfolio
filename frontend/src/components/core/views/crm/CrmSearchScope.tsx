"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { UrlViewSearchProvider } from "@/context/ViewSearchContext";
import { crmConfigs } from "@/config/crm-models";
import { defaultViewSearchConfig } from "@/components/web/search-status-bar.types";

export function CrmSearchScope({ children }: { children: ReactNode }) {
  const segment = usePathname()?.split("/").filter(Boolean)[2] ?? "";
  const config = Object.hasOwn(crmConfigs, segment) ? crmConfigs[segment].search : defaultViewSearchConfig;
  return <UrlViewSearchProvider config={config}>{children}</UrlViewSearchProvider>;
}
