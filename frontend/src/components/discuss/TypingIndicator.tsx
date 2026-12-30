import { typingSummary } from "@/lib/discuss-format";

export function TypingIndicator({ names }: { names: string[] }) {
  const summary = typingSummary(names);
  if (!summary) return null;
  return (
    <div
      className="flex min-h-6 items-center gap-2 px-4 text-xs text-muted-foreground sm:px-5"
      aria-live="polite"
      aria-atomic="true"
    >
      <span className="discuss-typing-dots inline-flex items-center gap-0.5" aria-hidden="true">
        <span className="discuss-typing-dot size-1 rounded-full bg-current" />
        <span className="discuss-typing-dot size-1 rounded-full bg-current" />
        <span className="discuss-typing-dot size-1 rounded-full bg-current" />
      </span>
      <span className="truncate">{summary}</span>
    </div>
  );
}
