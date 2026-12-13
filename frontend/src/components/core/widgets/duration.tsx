"use client";
import { useState } from "react";
import { formatDuration, parseDuration } from "@/lib/duration";
import {
  FieldShell,
  fieldControlClassName,
  getFieldErrorId,
  getFieldHelpId,
} from "./FieldShell";
import type { WidgetProps } from "./types";

export function DurationWidget({
  field,
  value,
  onChange,
  readonly,
  disabled,
  density,
  appearance,
  error,
  inline,
}: WidgetProps & { inline?: boolean }) {
  const [touched, setTouched] = useState(false);
  const text =
    typeof value === "number" ? formatDuration(value) : String(value ?? "");
  const message =
    error ||
    (!readonly && touched && parseDuration(text) === null
      ? "Use HH:MM, from 00:01 to 24:00."
      : undefined);
  if (inline && readonly)
    return (
      <span className="whitespace-nowrap font-medium tabular-nums">
        {text || "—"}
      </span>
    );
  return (
    <FieldShell
      field={field}
      error={message}
      density={density}
      appearance={appearance}
      disabled={disabled}
    >
      <input
        type="text"
        id={field.name}
        value={text}
        required={!!field.required}
        disabled={disabled}
        readOnly={readonly}
        autoComplete="off"
        className={
          fieldControlClassName +
          " tabular-nums " +
          (density === "compact" ? "h-9" : "h-11")
        }
        placeholder="HH:MM"
        aria-invalid={!!message}
        aria-describedby={
          message
            ? getFieldErrorId(field.name)
            : field.helpText
              ? getFieldHelpId(field.name)
              : undefined
        }
        onBlur={() => setTouched(true)}
        onChange={(event) => {
          const raw = event.target.value;
          onChange?.(parseDuration(raw) ?? raw);
        }}
      />
    </FieldShell>
  );
}
