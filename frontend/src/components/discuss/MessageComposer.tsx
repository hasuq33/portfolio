"use client";

import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ImagePlus, Paperclip, SendHorizontal, Smile } from "lucide-react";
import { useDiscuss } from "@/context/DiscussContext";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatMessageExcerpt } from "@/lib/discuss-format";
import { ReplyPreview } from "./ReplyPreview";

export interface ComposerReplyTarget {
  id: string;
  senderId: string;
  senderName: string;
  excerpt: string;
}

const MAX_MESSAGE_LENGTH = 8000;
const MAX_INPUT_HEIGHT = 168;
const EmojiPicker = lazy(() => import("./EmojiPicker"));

export function MessageComposer({
  conversationId,
  replyTarget,
  onCancelReply,
}: {
  conversationId: string;
  replyTarget: ComposerReplyTarget | null;
  onCancelReply: () => void;
}) {
  const { sendMessage, notifyTyping, stopTyping, getDraft, setDraft } = useDiscuss();
  const [text, setText] = useState(() => getDraft(conversationId));
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
  const mountedRef = useRef(true);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const selectionRef = useRef<[number, number]>([0, 0]);
  const caretRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopTyping(conversationId);
    };
  }, [conversationId, stopTyping]);

  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    const next = Math.min(element.scrollHeight, MAX_INPUT_HEIGHT);
    element.style.height = `${Math.max(next, 44)}px`;
    element.style.overflowY =
      element.scrollHeight > MAX_INPUT_HEIGHT ? "auto" : "hidden";
  }, [text]);

  useEffect(() => {
    if (!replyTarget) return;
    const element = textareaRef.current;
    if (!element) return;
    element.focus();
    const length = element.value.length;
    element.setSelectionRange(length, length);
  }, [replyTarget]);

  const trimmed = text.trim();
  const tooLong = text.length > MAX_MESSAGE_LENGTH;
  const canSend = trimmed.length > 0 && !tooLong && !sending;

  const handleSend = async () => {
    if (!canSend) return;
    setSending(true);
    stopTyping(conversationId);
    const payload = text;
    const reply = replyTarget
      ? {
          id: replyTarget.id,
          senderId: replyTarget.senderId,
          senderName: replyTarget.senderName,
          excerpt: formatMessageExcerpt(replyTarget.excerpt),
        }
      : null;
    try {
      const accepted = await sendMessage(conversationId, payload, reply);
      if (accepted && getDraft(conversationId) === payload) {
        setDraft(conversationId, "");
        if (mountedRef.current) setText("");
      }
      if (accepted && mountedRef.current) {
        onCancelReply();
        const element = textareaRef.current;
        if (element) {
          element.style.height = "44px";
          element.focus();
        }
      }
    } finally {
      if (mountedRef.current) setSending(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (composingRef.current || event.nativeEvent.isComposing) return;
    const native = event.nativeEvent as unknown as { keyCode?: number };
    if (native.keyCode === 229) return;
    event.preventDefault();
    void handleSend();
  };

  const handleChange = (value: string) => {
    setText(value);
    setDraft(conversationId, value);
    if (value.trim() && value.length <= MAX_MESSAGE_LENGTH) {
      notifyTyping(conversationId);
    } else {
      stopTyping(conversationId);
    }
  };

  return (
    <div className="shrink-0 border-t bg-card/80 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur sm:px-5">
      {replyTarget && (
        <div className="mb-2">
          <ReplyPreview
            senderName={replyTarget.senderName}
            excerpt={formatMessageExcerpt(replyTarget.excerpt)}
            onCancel={() => {
              onCancelReply();
              textareaRef.current?.focus();
            }}
          />
        </div>
      )}
      <div
        className={cn(
          "flex items-end gap-1.5 rounded-2xl border bg-background p-1.5 shadow-sm transition-shadow focus-within:shadow-md",
          tooLong && "border-destructive focus-within:ring-1 focus-within:ring-destructive",
        )}
      >
        <div className="flex shrink-0 items-center gap-0.5 self-end pb-0.5">
          <div className="hidden items-center sm:flex">
            <ToolbarButton icon={Paperclip} label="Attach file" />
            <ToolbarButton icon={ImagePlus} label="Add image" />
          </div>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Add emoji" title="Add emoji"
            onClick={() => {
              const element = textareaRef.current;
              selectionRef.current = [element?.selectionStart ?? text.length, element?.selectionEnd ?? text.length];
              setEmojiOpen(true);
            }}><Smile className="size-4" aria-hidden="true" /></Button>
        </div>
        <Textarea
          ref={textareaRef}
          value={text}
          onChange={(event) => handleChange(event.target.value)}
          onKeyDown={handleKeyDown}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
          onBlur={() => stopTyping(conversationId)}
          rows={1}
          placeholder="Write a message..."
          aria-label="Message"
          aria-invalid={tooLong}
          aria-describedby="discuss-composer-hint"
          className="max-h-[168px] min-h-11 min-w-0 flex-1 resize-none border-0 bg-transparent px-2 py-2.5 text-base shadow-none focus-visible:ring-0 sm:text-sm dark:bg-transparent"
        />
        <Button
          type="button"
          size="icon"
          onClick={() => void handleSend()}
          disabled={!canSend}
          aria-label="Send message"
          title="Send message"
          className="mb-0.5 size-9 shrink-0 self-end rounded-xl"
        >
          <SendHorizontal className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <Dialog open={emojiOpen} onOpenChange={setEmojiOpen}>
        {emojiOpen && <DialogContent className="sm:max-w-sm" onCloseAutoFocus={(event) => {
          event.preventDefault();
          const element = textareaRef.current;
          element?.focus();
          if (caretRef.current !== null) {
            element?.setSelectionRange(caretRef.current, caretRef.current);
            caretRef.current = null;
          }
        }}>
          <DialogHeader>
            <DialogTitle>Add emoji</DialogTitle>
            <DialogDescription>Insert an emoji into your message.</DialogDescription>
          </DialogHeader>
          <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading emojis…</p>}>
            <EmojiPicker onSelect={(emoji) => {
              const [start, end] = selectionRef.current;
              caretRef.current = start + emoji.length;
              handleChange(text.slice(0, start) + emoji + text.slice(end));
              setEmojiOpen(false);
            }} />
          </Suspense>
        </DialogContent>}
      </Dialog>
      <div
        id="discuss-composer-hint"
        className="mt-1.5 flex items-center justify-between gap-3 px-1 text-[11px] text-muted-foreground"
      >
        <span className="truncate">
          <span className="hidden sm:inline">
            Enter to send · Shift+Enter for a new line
          </span>
          <span className="sm:hidden">Enter sends · Shift+Enter adds a line</span>
        </span>
        <span
          className={cn(
            "shrink-0 tabular-nums",
            tooLong && "font-medium text-destructive",
            text.length > 7000 && !tooLong && "text-foreground",
          )}
          aria-live="polite"
        >
          {tooLong
            ? `${text.length}/${MAX_MESSAGE_LENGTH} · Message is too long`
            : text.length > 7000
              ? `${text.length}/${MAX_MESSAGE_LENGTH}`
              : ""}
        </span>
      </div>
    </div>
  );
}

function ToolbarButton({
  icon: Icon,
  label,
}: {
  icon: typeof Paperclip;
  label: string;
}) {
  return (
    <span title="Coming soon" className="inline-flex">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled
        aria-label={`${label} (Coming soon)`}
        title="Coming soon"
        className="size-8 rounded-lg text-muted-foreground"
      >
        <Icon className="size-4" aria-hidden="true" />
      </Button>
    </span>
  );
}
