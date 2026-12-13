"use client";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { FieldShell, fieldControlClassName, getFieldErrorId, getFieldHelpId } from "./FieldShell";
import { WidgetProps } from "./types";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/orm_service";
import type { ConfigOption } from "@/components/types/config";
import { Input } from "@/components/ui/input";
import { searchRelations } from "@/lib/relation-service";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";

export const SelectWidget = ({ field, value, onChange, readonly, disabled, error, density = "comfortable", appearance }: WidgetProps) => {
  const [relationOptions, setRelationOptions] = useState<ConfigOption[]>([]);
  const [relationError, setRelationError] = useState<string>();
  const [reloadChoices, setReloadChoices] = useState(0);
  const [query, setQuery] = useState("");
  const searched = useDebouncedValue(query, 250);
  useEffect(() => {
    if (!field.relation) return;
    let cancelled = false;
    const relation = field.relation;
    const headers = { "Content-Type": "application/json", ...(relation.contextCompanyId
      ? { "X-Company-Id": relation.contextCompanyId } : {}) };
    if ((relation.companyContextField || relation.companyField) && !relation.contextCompanyId) return;
    void (async () => {
      const records = await searchRelations({ ...relation, limit: relation.limit ?? 200 }, relation.searchable ? searched : "");
      const options = records.map(record => ({ value: String(record._id), label: String(record[relation.labelField]) }));
      if (value && !options.some(option => option.value === value)) {
        const existing = await apiFetch({ url: `${relation.apiBase ?? `/api/${relation.model}`}/read`, method: "POST", headers, payload: JSON.stringify({ id: value }), suppressGlobalError: true });
        if (existing?.ok) { const record = await existing.json(); options.push({ value: String(value), label: record ? `${record[relation.labelField]}${record.active === false ? " (inactive)" : ""}` : "Unavailable record" }); }
        else options.push({ value: String(value), label: "Unavailable record" });
      }
      if (!cancelled) { setRelationOptions(options); setRelationError(undefined); }
    })().catch(() => {
      if (!cancelled) { setRelationOptions([]); setRelationError("Choices could not be loaded."); }
    });
    return () => { cancelled = true; };
  }, [field.relation, value, reloadChoices, searched]);
  const options = field.relation ? relationOptions : field.options;
  return (
  <FieldShell field={field} appearance={appearance} density={density} error={error || relationError} disabled={disabled}>
    {field.relation?.searchable && !readonly && !disabled && <Input
      type="search" className="mb-1.5 h-8 text-sm" aria-label={`Search ${field.label}`}
      placeholder={`Search ${field.label.toLowerCase()}…`} maxLength={150}
      value={query} onChange={(event) => setQuery(event.target.value)} />}
    <Select value={value || (field.emptyLabel ? "__empty__" : "")} disabled={readonly || disabled} onValueChange={(selectedValue) => {
      onChange?.(selectedValue === "__empty__" ? null : selectedValue);
      setQuery("");
    }}>
      <SelectTrigger
        id={field.name}
        aria-required={field.required}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? getFieldErrorId(field.name) : field.helpText ? getFieldHelpId(field.name) : undefined}
        className={cn(
          fieldControlClassName,
          appearance === "form"
            ? density === "compact" ? "h-9 min-h-9" : "h-11 min-h-11"
            : "h-10 min-h-10",
          "cursor-pointer",
        )}
      >
        <SelectValue placeholder={`Select ${field.label}`} />
      </SelectTrigger>
      <SelectContent className="border-border/70 bg-popover bg-white dark:bg-gray-900 shadow-xl">
        <SelectGroup>
          {field.emptyLabel && <SelectItem value="__empty__" className="cursor-pointer">{field.emptyLabel}</SelectItem>}
          {options?.map((item) => (
            <SelectItem key={item.value} value={item.value} className="cursor-pointer">{item.label}</SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
    {field.relation?.manageHref && <div className="mt-1 flex flex-wrap gap-3 text-xs text-muted-foreground">
      <a href={field.relation.manageHref} target="_blank" rel="noopener noreferrer" className="underline">Manage {field.label.toLowerCase()} (new tab)</a>
      <button type="button" className="cursor-pointer underline" onClick={() => setReloadChoices(value => value + 1)}>Refresh choices</button>
    </div>}
  </FieldShell>
  );
};
