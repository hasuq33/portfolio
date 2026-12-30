import { Suspense, type ReactNode } from "react";
import "./discuss.css";

export default function DiscussLayout({ children }: { children: ReactNode }) {
  return (
    <div className="h-full min-h-0 overflow-hidden">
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
        {children}
      </Suspense>
    </div>
  );
}
