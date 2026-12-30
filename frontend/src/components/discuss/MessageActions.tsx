"use client";

import { useRef } from "react";
import { Check, Copy, Ellipsis, Pencil, Reply, SmilePlus, Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export const QUICK_REACTIONS = [
  ["👍", "Thumbs up"], ["❤️", "Heart"], ["😂", "Laugh"],
  ["😮", "Surprised"], ["🎉", "Celebration"], ["👏", "Clap"],
] as const;

export function MessageActions({
  canReply,
  canCopy,
  onReply,
  onCopy,
  copied = false,
  onEdit,
  onDelete,
  onReact,
  onStar,
  starred,
  own,
}: {
  canReply: boolean;
  canCopy: boolean;
  onReply: () => void;
  onCopy: () => void;
  copied?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  onReact?: (emoji: string) => void;
  onStar?: () => void;
  starred?: boolean;
  own?: boolean;
}) {
  const movingFocus = useRef(false);
  function transferFocus(action: () => void) {
    movingFocus.current = true;
    action();
  }
  if (!canReply && !canCopy) return null;
  return (
    <div
      className={`discuss-message-actions absolute top-0 z-10 flex items-center gap-0.5 rounded-full border border-border bg-card p-0.5 text-foreground opacity-0 shadow-sm transition-opacity duration-150 ${own ? "right-1" : "left-1"}`}
      role="group"
      aria-label="Message actions"
    >
      {canReply && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="discuss-quick-action hidden size-7 rounded-full sm:inline-flex"
          aria-label="Reply to message"
          title="Reply"
          onClick={onReply}
        >
          <Reply className="size-3.5" aria-hidden="true" />
        </Button>
      )}
      {canCopy && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="discuss-quick-action hidden size-7 rounded-full sm:inline-flex"
          aria-label={copied ? "Message copied" : "Copy message text"}
          title={copied ? "Copied" : "Copy text"}
          onClick={onCopy}
        >
          {copied ? (
            <Check className="size-3.5" aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" aria-hidden="true" />
          )}
        </Button>
      )}
      {onReact && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" title="React to message"
              aria-label="React to message" className="discuss-quick-action hidden size-7 rounded-full sm:inline-flex">
              <SmilePlus className="size-3.5" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align={own ? "end" : "start"} className="bg-popover">
            {QUICK_REACTIONS.map(([emoji, name]) => (
              <DropdownMenuItem key={emoji} onSelect={() => onReact(emoji)}>
                <span aria-hidden="true">{emoji}</span>{name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {onStar && (
        <Button type="button" variant="ghost" size="icon-sm" title={starred ? "Unstar message" : "Star message"}
          aria-label={starred ? "Unstar message" : "Star message"} aria-pressed={Boolean(starred)}
          onClick={onStar} className="discuss-quick-action hidden size-7 rounded-full sm:inline-flex">
          <Star className={`size-3.5 ${starred ? "fill-current" : ""}`} aria-hidden="true" />
        </Button>
      )}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-7 rounded-full"
            aria-label="More message actions"
            title="More actions"
          >
            <Ellipsis className="size-3.5" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-44 dark:bg-gray-900 bg-white"
          onCloseAutoFocus={(event) => {
            if (movingFocus.current) {
              event.preventDefault();
              movingFocus.current = false;
            }
          }}
        >
          {canReply && (
            <DropdownMenuItem onSelect={() => transferFocus(onReply)} className="cursor-pointer gap-2">
              <Reply className="size-4" aria-hidden="true" />
              Reply
            </DropdownMenuItem>
          )}
          {canCopy && (
            <DropdownMenuItem onSelect={onCopy} className="cursor-pointer gap-2">
              <Copy className="size-4" aria-hidden="true" />
              Copy text
            </DropdownMenuItem>
          )}
          {onReact && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="gap-2"><SmilePlus className="size-4" /> React</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="bg-popover">
                {QUICK_REACTIONS.map(([emoji, name]) => (
                  <DropdownMenuItem key={emoji} onSelect={() => onReact(emoji)}>
                    <span aria-hidden="true">{emoji}</span>{name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {onStar && <DropdownMenuItem onSelect={onStar}><Star className="size-4" />{starred ? "Unstar message" : "Star message"}</DropdownMenuItem>}
          {(onEdit || onDelete) && <DropdownMenuSeparator />}
          {onEdit && <DropdownMenuItem onSelect={() => transferFocus(onEdit)}><Pencil className="size-4" />Edit message</DropdownMenuItem>}
          {onDelete && <DropdownMenuItem variant="destructive" onSelect={() => transferFocus(onDelete)}><Trash2 className="size-4" />Delete message</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
