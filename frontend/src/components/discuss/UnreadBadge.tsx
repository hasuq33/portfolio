import { cn } from "@/lib/utils";

export function UnreadBadge({
  count,
  className,
}: {
  count: number;
  className?: string;
}) {
  if (!count || count <= 0) return null;
  const label = count > 99 ? "99+" : String(count);
  return (
    <span
      className={cn(
        "inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-semibold leading-none text-primary-foreground",
        className,
      )}
      aria-label={`${count} unread ${count === 1 ? "message" : "messages"}`}
    >
      {label}
    </span>
  );
}
