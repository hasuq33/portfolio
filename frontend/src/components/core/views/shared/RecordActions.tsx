"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ModelRecordAction } from "./model-view-config";
import WidgetRenderer from "@/components/core/widgets/WidgetRenderer";
import { resolveFormField } from "./FormView";

export interface RecordActionResult {
  ok: boolean;
  message?: string;
  fieldErrors?: Record<string, string>;
}

export function RecordActions({
  actions,
  disabled,
  dirty,
  record,
  onRun,
}: {
  actions: ModelRecordAction[];
  disabled: boolean;
  dirty: boolean;
  record: Record<string, unknown>;
  onRun: (action: ModelRecordAction, payload: Record<string, unknown>) => Promise<RecordActionResult>;
}) {
  const [selected, setSelected] = useState<ModelRecordAction>();
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [failure, setFailure] = useState<RecordActionResult>();
  const fields = useMemo(() => (selected?.fields ?? []).map((field) => ({
    ...resolveFormField(field, { ...record, ...values }),
    readonly: field.readonly || Boolean(field.readonlyUnless && !record[field.readonlyUnless]),
  })), [record, selected, values]);
  return (
    <>
      {actions.map((action) => (
        <Button
          key={action.id}
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || dirty}
          title={dirty ? "Save or discard your changes first" : action.label}
          className="cursor-pointer"
          onClick={() => {
            setValues(Object.fromEntries((action.prefill ?? []).map((key) => [key, record[key] ?? null])));
            setFailure(undefined);
            setSelected(action);
          }}
        >
          {action.label}
        </Button>
      ))}
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open && !disabled) setSelected(undefined);
        }}
      >
        <DialogContent className="bg-background">
          <DialogHeader>
            <DialogTitle>{selected?.label}</DialogTitle>
            <DialogDescription>{selected?.confirmation}</DialogDescription>
          </DialogHeader>
          {fields.map((field) => (
            <WidgetRenderer key={field.name} widget={field.widget}
              field={{ ...field, name: `action-${field.name}` }}
              value={values[field.name] ?? ""} readonly={field.readonly}
              disabled={disabled || field.disabled} error={failure?.fieldErrors?.[field.name]}
              appearance="form" density="compact" onChange={(value) => {
                setFailure(undefined);
                setValues((current) => ({ ...current, [field.name]: value,
                  ...Object.fromEntries((field.clearOnChange ?? []).map((key) => [key, null])) }));
              }} />
          ))}
          {selected?.reasonField && (
            <div className="space-y-2">
              <label
                htmlFor="record-action-reason"
                className="text-sm font-medium"
              >
                {selected.reasonField.label} (optional)
              </label>
              <textarea
                id="record-action-reason"
                maxLength={2000}
                rows={3}
                value={String(values[selected.reasonField.name] ?? "")}
                onChange={(event) => setValues((previous) => ({ ...previous, [selected.reasonField!.name]: event.target.value }))}
                disabled={disabled}
                className="w-full rounded-md border bg-background p-3 text-sm"
              />
            </div>
          )}
          {failure?.message && <p role="alert" className="text-sm text-destructive">{failure.message}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => setSelected(undefined)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant={selected?.destructive ? "destructive" : "default"}
              disabled={disabled || dirty}
              onClick={async () => {
                if (!selected) return;
                const result = await onRun(selected, values);
                if (result.ok) setSelected(undefined);
                else setFailure(result);
              }}
            >
              {disabled ? "Working..." : selected?.label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
