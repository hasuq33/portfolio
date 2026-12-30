import { Suspense } from "react";
import { DiscussWorkspace } from "@/components/discuss/DiscussWorkspace";

export default function DiscussPage() {
  return (
    <Suspense
      fallback={
        <div
          data-workspace
          className="discuss-root flex h-full min-h-0 items-center justify-center bg-background text-foreground"
          role="status"
          aria-label="Loading Discuss"
        >
          <div className="size-6 animate-spin rounded-full border-2 border-muted border-t-primary" />
        </div>
      }
    >
      <DiscussWorkspace />
    </Suspense>
  );
}
