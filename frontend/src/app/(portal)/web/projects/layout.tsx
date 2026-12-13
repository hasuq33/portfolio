import { Suspense, type ReactNode } from "react";
import { ProjectShell } from "@/components/core/views/projects/ProjectShell";
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={<div className="h-24 animate-pulse rounded-lg bg-muted" />}
    >
      <ProjectShell>{children}</ProjectShell>
    </Suspense>
  );
}
