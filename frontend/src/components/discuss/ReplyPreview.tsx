import { Reply, X } from "lucide-react";

export function ReplyPreview({
  senderName,
  excerpt,
  onCancel,
}: {
  senderName: string;
  excerpt: string;
  onCancel: () => void;
}) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs">
      <Reply className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-medium leading-5 text-foreground">
          Replying to {senderName}
        </p>
        <p className="break-words leading-5 text-muted-foreground [overflow-wrap:anywhere]">
          {excerpt}
        </p>
      </div>
      <button
        type="button"
        onClick={onCancel}
        aria-label="Cancel reply"
        title="Cancel reply"
        className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
