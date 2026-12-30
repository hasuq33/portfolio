import { UsersRound } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  getUserAvatarColor,
  getUserAvatarUrl,
  getUserInitial,
} from "@/lib/user-avatar";
import { cn } from "@/lib/utils";
import { PresenceIndicator } from "./PresenceIndicator";

export interface DiscussAvatarUser {
  id: string;
  name?: string;
  login?: string;
  hasAvatar?: boolean;
  updatedAt?: string;
}

export function getDiscussAvatarSrc(user?: DiscussAvatarUser) {
  if (!user?.id || !user.hasAvatar) return undefined;
  const parsed = user.updatedAt ? new Date(user.updatedAt).getTime() : undefined;
  const version = parsed && !Number.isNaN(parsed) ? parsed : undefined;
  return getUserAvatarUrl(user.id, version);
}

export function DiscussAvatar({
  user,
  isGroup = false,
  size = "md",
  online,
  showPresence = false,
  className,
}: {
  user?: DiscussAvatarUser;
  isGroup?: boolean;
  size?: "sm" | "md" | "lg";
  online?: boolean;
  showPresence?: boolean;
  className?: string;
}) {
  const dimension =
    size === "sm" ? "size-7 text-[11px]" : size === "lg" ? "size-11 text-sm" : "size-10 text-xs";

  if (isGroup) {
    return (
      <span
        className={cn(
          "relative inline-flex shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground",
          dimension,
          className,
        )}
        aria-hidden="true"
      >
        <UsersRound className={size === "sm" ? "size-3.5" : "size-[18px]"} />
      </span>
    );
  }

  const displayName = user?.name?.trim() || user?.login?.trim() || "User";
  const src = getDiscussAvatarSrc(user);

  return (
    <span className="relative inline-flex shrink-0">
      <Avatar className={cn(dimension, className)} aria-label={displayName}>
        {src && <AvatarImage src={src} alt={`${displayName} avatar`} className="object-cover" />}
        <AvatarFallback
          className={cn(
            getUserAvatarColor(user?.name, user?.login),
            "font-medium",
          )}
          aria-hidden="true"
        >
          {getUserInitial(user?.name, user?.login)}
        </AvatarFallback>
      </Avatar>
      {showPresence && typeof online === "boolean" && (
        <PresenceIndicator
          online={online}
          className="absolute -bottom-0.5 -right-0.5 size-3"
        />
      )}
    </span>
  );
}
