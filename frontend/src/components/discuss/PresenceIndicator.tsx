import { cn } from "@/lib/utils";

export function PresenceIndicator({
  online,
  label,
  className,
}: {
  online: boolean;
  label?: string;
  className?: string;
}) {
  const accessibleLabel = label ?? (online ? "Online" : "Offline");
  return (
    <span
      role="img"
      aria-label={accessibleLabel}
      title={accessibleLabel}
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full ring-2 ring-background",
        online ? "bg-emerald-500" : "bg-muted-foreground/45",
        className,
      )}
    />
  );
}
