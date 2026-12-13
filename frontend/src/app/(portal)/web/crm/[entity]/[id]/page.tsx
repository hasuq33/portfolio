"use client";
import { use, useMemo } from "react";
import { notFound, useSearchParams } from "next/navigation";
import { ModelWorkspace } from "@/components/core/views/shared/ModelWorkspace";
import { crmConfigs } from "@/config/crm-models";
import { crmId } from "@/components/core/views/crm/crm-workspace-query";
import { OpportunityProjectAction } from "@/components/core/views/projects/OpportunityProjectAction";

export default function CrmFormPage({
  params,
}: {
  params: Promise<{ entity: string; id: string }>;
}) {
  const { entity, id } = use(params);
  const search = useSearchParams();
  const company = crmId(search.get("company"));
  const team = crmId(search.get("team"));
  const stage = crmId(search.get("presetStage")) || crmId(search.get("stage"));
  const config = Object.hasOwn(crmConfigs, entity)
    ? crmConfigs[entity]
    : undefined;
  const initialValues = useMemo(() => {
    if (id !== "new" || !company) return undefined;
    return {
      companyId: company,
      ...(team && ["opportunities", "leads"].includes(entity) ? { salesTeamId: team, userId: undefined } : {}),
      ...(entity === "opportunities" && stage ? { stageId: stage } : {}),
    };
  }, [company, entity, id, stage, team]);
  if (!config || (id !== "new" && !/^[a-f\d]{24}$/i.test(id))) notFound();
  const workspace = new URLSearchParams(search);
  workspace.delete("presetStage");
  return <ModelWorkspace key={`${entity}:${id}`} config={config} recordId={id} initialValues={initialValues} workspaceQuery={workspace.toString()}
    extraActions={entity === "opportunities" ? (record, dirty) => <OpportunityProjectAction id={record._id} dirty={dirty}/> : undefined}/>;
}
