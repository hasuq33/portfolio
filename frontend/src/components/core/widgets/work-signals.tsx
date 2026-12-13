"use client";

import { useRef, useState } from "react";
import { Flag, Star } from "lucide-react";
import type { WidgetProps } from "./types";
import { cn } from "@/lib/utils";

interface SignalProps<T> {
  value: T;
  onChange?: (next: T) => void | Promise<void>;
  readonly?: boolean;
  disabled?: boolean;
  compact?: boolean;
  loading?: boolean;
}
function useOptimisticValue<T>({
  value,
  onChange,
  disabled,
  readonly,
  loading,
}: SignalProps<T>) {
  const [pending, setPending] = useState<{ value: T }>();
  const lock = useRef(false);
  const [error, setError] = useState("");
  const send = async (next: T) => {
    if (lock.current || disabled || readonly || !onChange) return;
    lock.current = true;
    setPending({ value: next });
    setError("");
    try {
      await onChange(next);
    } catch (e) {
      setError((e as Error).message || "Change could not be saved.");
    } finally {
      lock.current = false;
      setPending(undefined);
    }
  };
  return {
    value: pending?.value ?? value,
    send,
    disabled: !!(pending || disabled || loading || readonly || !onChange),
    error,
  };
}
const iconClass =
  "inline-flex min-h-8 min-w-8 cursor-pointer items-center justify-center gap-1 rounded-md text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:cursor-default";
export function FavoriteWidget(props: SignalProps<boolean>) {
  const state = useOptimisticValue(props);
  const label = state.value
    ? "Remove from my favorites"
    : "Add to my favorites";
  return (
    <span>
      <button
        type="button"
        title={label}
        aria-label={label}
        aria-pressed={state.value}
        disabled={state.disabled}
        onClick={() => void state.send(!state.value)}
        className={iconClass}
      >
        <Star
          className={cn(
            "size-4",
            state.value
              ? "fill-amber-400 text-amber-600 dark:text-amber-300"
              : "text-muted-foreground",
          )}
        />
      </button>
      {state.error && <small role="alert">{state.error}</small>}
    </span>
  );
}
export function UrgencyWidget(props: SignalProps<boolean>) {
  const state = useOptimisticValue(props);
  const label = state.value ? "Urgent" : "Normal";
  return (
    <span>
      <button
        type="button"
        title={label}
        aria-label={"Urgency: " + label}
        aria-pressed={state.value}
        disabled={state.disabled}
        onClick={() => void state.send(!state.value)}
        className={cn(
          iconClass,
          state.value
            ? "text-red-700 dark:text-red-300"
            : "text-muted-foreground",
        )}
      >
        <Flag className={cn("size-4", state.value && "fill-current")} />
        {(!props.compact || state.value) && label}
      </button>
      {state.error && <small role="alert">{state.error}</small>}
    </span>
  );
}
export function PriorityWidget(props: SignalProps<number>) {
  const state = useOptimisticValue(props);
  const levels = ["Normal", "Low", "High", "Very high"];
  return (
    <span
      className="inline-flex items-center"
      role="group"
      aria-label={"Priority: " + levels[state.value]}
    >
      {[1, 2, 3].map((level) => (
        <button
          type="button"
          key={level}
          className={cn(iconClass, "min-w-6")}
          title={levels[level] + " priority · click selected level to clear"}
          aria-label={levels[level] + " priority"}
          aria-pressed={state.value === level}
          disabled={state.disabled}
          onClick={() => void state.send(state.value === level ? 0 : level)}
        >
          <Star
            className={cn(
              "size-3.5",
              level <= state.value
                ? "fill-primary text-primary"
                : "text-muted-foreground",
            )}
          />
        </button>
      ))}
      {state.error && <small role="alert">{state.error}</small>}
    </span>
  );
}
export function SignalField({
  field,
  value,
  onChange,
  readonly,
  disabled,
}: WidgetProps) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span>{field.label}</span>
      {field.widget === "urgency" ? (
        <UrgencyWidget
          value={!!value}
          onChange={onChange}
          readonly={readonly}
          disabled={disabled}
        />
      ) : (
        <PriorityWidget
          value={Number(value)}
          onChange={onChange}
          readonly={readonly}
          disabled={disabled}
        />
      )}
    </div>
  );
}
