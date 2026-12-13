"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  FolderKanban,
  ListTodo,
  SquareCheckBig,
  Tags,
  Layers3,
  Columns3,
} from "lucide-react";
import {
  projectConfig,
  projectSearch,
  taskSearch,
} from "@/config/project-models";
import { recordApi } from "@/lib/record-api";
import { UrlViewSearchProvider } from "@/context/ViewSearchContext";
import { useUser } from "@/context/UserContext";
import { SearchStatusBar } from "@/components/web/SearchStatusBar";
import { Button } from "@/components/ui/button";
import SideBar from "@/components/web/SideBar";
import { ModelWorkspace } from "../shared/ModelWorkspace";
import { WorkCollection } from "./WorkCollection";
import { WorkForm } from "./WorkForm";
import { asId, type Options, type WorkEntity, workspaceRoot } from "./types";

const WorkContext = createContext<{
  options: Options;
  refresh: () => void;
} | null>(null);
export function useWork() {
  return useContext(WorkContext)!;
}
export function ProjectShell({ children }: { children: ReactNode }) {
  const { user, loading } = useUser();
  const pathname = usePathname();
  const [options, setOptions] = useState<Options>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  useEffect(() => {
    if (!user?.access.modelAccess.projects?.read) return;
    let ignore = false;
    void recordApi<Options>("/work/options")
      .then((result) => {
        if (!ignore) {
          setOptions(result);
          setError("");
        }
      })
      .catch((e) => {
        if (!ignore) setError(e.message);
      });
    return () => {
      ignore = true;
    };
  }, [user, revision, pathname]);
  const section = pathname.slice(workspaceRoot.length + 1).split("/");
  const reference =
    section[0] === "configuration" ? projectConfig[section[1]] : undefined;
  const search =
    reference?.search ??
    (["tasks", "my-tasks"].includes(section[0]) ? taskSearch : projectSearch);
  if (
    loading ||
    (!options && !error && user?.access.modelAccess.projects?.read)
  )
    return (
      <div
        role="status"
        className="m-4 h-32 animate-pulse rounded-lg bg-muted"
      />
    );
  if (!user?.access.modelAccess.projects?.read || !options)
    return (
      <div className="p-6" role="alert">
        {error || "Project access is required."}{" "}
        {error && <Button onClick={refresh}>Retry</Button>}
      </div>
    );
  const menus = [
    {
      name: "Projects",
      href: workspaceRoot,
      icon: <FolderKanban className="size-5" />,
    },
    ...(user.access.modelAccess.project_tasks?.read
      ? [
          {
            name: "My Tasks",
            href: workspaceRoot + "/my-tasks",
            icon: <SquareCheckBig className="size-5" />,
          },
          {
            name: "All Tasks",
            href: workspaceRoot + "/tasks",
            icon: <ListTodo className="size-5" />,
          },
        ]
      : []),
    ...Object.values(projectConfig)
      .filter((config) => options.configuration[config.model])
      .map((config) => ({
        name: config.title,
        href: config.route,
        section: "Configuration",
        icon:
          config.model === "ProjectStage" ? (
            <Layers3 className="size-5" />
          ) : config.model === "TaskStage" ? (
            <Columns3 className="size-5" />
          ) : (
            <Tags className="size-5" />
          ),
      })),
  ].map((menu, index) => ({ ...menu, key: "projects", sequence: index + 1 }));
  return (
    <WorkContext.Provider value={{ options, refresh }}>
      <UrlViewSearchProvider config={search}>
        <div data-workspace className="flex h-full min-w-0 overflow-hidden">
          <SideBar menus={menus} menuTitle="Projects" compactOnMobile />
          <div className="flex min-w-0 flex-1 flex-col">
            <SearchStatusBar />
            <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
              {reference && !options.configuration[reference.model] ? (
                <p role="alert" className="p-5">
                  Configuration access is required.
                </p>
              ) : (
                children
              )}
            </div>
          </div>
        </div>
      </UrlViewSearchProvider>
    </WorkContext.Provider>
  );
}
export function ProjectPage({
  entity,
  id,
  configKey,
}: {
  entity: WorkEntity;
  id?: string;
  configKey?: string;
}) {
  const params = useSearchParams();
  if (configKey)
    return (
      <ModelWorkspace
        key={configKey + id}
        config={projectConfig[configKey]}
        workspaceQuery={params.toString()}
        recordId={id}
      />
    );
  if (id) return <WorkForm key={entity + id} entity={entity} id={id} />;
  return (
    <WorkCollection
      key={entity + asId(params.get("project"))}
      entity={entity}
    />
  );
}
