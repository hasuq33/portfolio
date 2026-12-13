"use client";
import { use } from "react";
import { notFound } from "next/navigation";
import { ModelWorkspace } from "@/components/core/views/shared/ModelWorkspace";
import { crmConfigs } from "@/config/crm-models";
import { CrmRecordsWorkspace } from "@/components/core/views/crm/CrmRecordsWorkspace";
import { SalesTeamOverview } from "@/components/core/views/crm/SalesTeamOverview";
import { useSearchParams } from "next/navigation";
import { crmId } from "@/components/core/views/crm/crm-workspace-query";
import { useMemo } from "react";

export default function CrmListPage({
  params,
}: {
  params: Promise<{ entity: string }>;
}) {
  const { entity } = use(params);
  const searchParams = useSearchParams();
  const company = crmId(searchParams.get("company"));
  const domain = useMemo(() => company ? [["companyId", "=", company] as [string, "=", string]] : [], [company]);
  const config = Object.hasOwn(crmConfigs, entity)
    ? crmConfigs[entity]
    : undefined;
  if (!config) notFound();
  if (entity === "leads" || entity === "opportunities")
    return <CrmRecordsWorkspace config={config} key={entity} opportunity={entity === "opportunities"} />;
  return <ModelWorkspace key={entity} config={config} listDomain={domain} workspaceQuery={searchParams.toString()}
    alternateListView={entity === "sales-teams" ? <SalesTeamOverview /> : undefined} />;
}
