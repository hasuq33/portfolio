import { notFound } from "next/navigation";
import { ProjectPage } from "@/components/core/views/projects/ProjectShell";
export default async function Page({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  const { path = [] } = await params;
  const config = path[0] === "configuration";
  const task = path[0] === "tasks" || path[0] === "my-tasks";
  const start = config ? 2 : task ? 1 : 0;
  if (config && !["task-stages", "project-stages", "tags"].includes(path[1]))
    notFound();
  if (
    path.length > start + 1 ||
    (path[start] &&
      path[start] !== "new" &&
      !/^[a-f\d]{24}$/i.test(path[start]))
  )
    notFound();
  return (
    <ProjectPage
      entity={path[0] === "my-tasks" ? "my-tasks" : task ? "tasks" : "projects"}
      configKey={config ? path[1] : undefined}
      id={path[start]}
    />
  );
}
