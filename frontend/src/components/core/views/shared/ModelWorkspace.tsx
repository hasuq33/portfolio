"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArchiveRestore, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useViewSearch } from "@/context/ViewSearchContext";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { apiFetch } from "@/lib/orm_service";
import { filtersToDomain, type ViewDomainCondition } from "@/components/web/search-status-bar.types";
import { FormView, FormViewSkeleton } from "./FormView";
import { ListView } from "./ListView";
import { KanbanView } from "./KanbanView";
import { ActivityWidget } from "@/components/communication/ActivityWidget";
import { PaginationControls } from "./PaginationControls";
import type { ListColumn, ModelRecord } from "./types";
import type { ModelListField, ModelRecordAction, ModelViewConfig } from "./model-view-config";
import { RecordActions, type RecordActionResult } from "./RecordActions";
import { useUser } from "@/context/UserContext";
import { Chatter } from "@/components/communication/Chatter";
import { getCrudAccess } from "@/types/access";
import { slugify } from "@/lib/slug";
import { isHexColor } from "@/lib/color";
import { relationValueId } from "@/lib/relation-service";

interface ModelWorkspaceProps {
  alternateListView?: React.ReactNode;
  renderCard?: (record: ModelRecord) => React.ReactNode;
  config: ModelViewConfig;
  recordId?: string;
  readonly?: boolean;
  embedded?: boolean;
  initialValues?: Record<string, unknown>;
  onCreated?: (record: ModelRecord) => void;
  onCancel?: () => void;
  listDomain?: ViewDomainCondition[];
  workspaceQuery?: string;
  accessCompanyId?: string;
  renderSummary?: (record: ModelRecord, dirty: boolean) => React.ReactNode;
  renderCell?: (record: ModelRecord, field: ModelListField) => React.ReactNode | undefined;
  extraActions?: (record: ModelRecord, dirty: boolean) => React.ReactNode;
}
const emptyDomain: ViewDomainCondition[] = [];

interface SearchResponse {
  records: ModelRecord[];
  total: number;
  limit: number;
  offset: number;
}

interface ApiErrorResponse {
  message?: string | string[];
  errors?: Array<{ field?: string; message?: string }>;
  fields?: string[];
}

const recordValue = (record: ModelRecord, fieldName: string) =>
  record[fieldName];

const imageEndpoint = (endpoint: string, id: string) => endpoint.replace("{id}", id);
const normalizeRecord = (config: ModelViewConfig, record: ModelRecord): ModelRecord => {
  const result = { ...config.form.defaults, ...record } as ModelRecord;
  const fields = [...config.form.sections.flatMap(s => s.fields), ...(config.form.notebooks ?? []).flatMap(n => n.sections.flatMap(s => s.fields))];
  for (const field of fields) {
    const value = result[field.name];
    if (field.widget === "many2many" && Array.isArray(value)) result[field.name] = [...new Set(value.map(item => relationValueId(item, field.relation?.valueField)).filter(Boolean))];
    if (field.widget === "date" && typeof value === "string") result[field.name] = value.slice(0, 10);
    if (field.relation && value && typeof value === "object" && "_id" in value) result[field.name] = String(value._id);
  }
  for (const image of config.images ?? []) {
    result[image.field] = record[image.presentField]
      ? `${process.env.NEXT_PUBLIC_BACKEND_URL ?? ""}${imageEndpoint(image.endpoint, record._id)}?v=${encodeURIComponent(String(record.updatedAt ?? ""))}` : null;
  }
  return result;
};

const renderListValue = (record: ModelRecord, field: ModelListField) => {
  const value = recordValue(record, field.name);
  if (field.kind === "image") return value && field.imageEndpoint
    ? <img src={`${process.env.NEXT_PUBLIC_BACKEND_URL ?? ""}${imageEndpoint(field.imageEndpoint, record._id)}?v=${encodeURIComponent(String(record.updatedAt ?? ""))}`} alt="Cover" className="h-10 w-16 rounded-md object-cover" />
    : <span className="text-muted-foreground">—</span>;
  if (field.kind === "relation") return <span className="text-muted-foreground">{value && typeof value === "object" && "name" in value ? String(value.name) : "—"}</span>;
  if (field.kind === "date") return <span className="whitespace-nowrap text-muted-foreground">{value ? new Date(String(value)).toLocaleDateString() : "—"}</span>;
  if (field.kind === "status") {
    if (field.choices) {
      const choice = field.choices[String(value)];
      const tone = choice?.tone;
      return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${tone === "success" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : tone === "danger" ? "bg-red-500/10 text-red-700 dark:text-red-400" : "bg-muted text-muted-foreground"}`}>{choice?.label ?? String(value ?? "—")}</span>;
    }
    const active = Boolean(value);
    return (
      <span className={active
        ? "inline-flex items-center rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400"
        : "inline-flex items-center rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground"}
      >
        <span className={`mr-1.5 size-1.5 rounded-full ${active ? "bg-emerald-500" : "bg-muted-foreground"}`} />
        {active ? field.trueLabel ?? "Active" : field.falseLabel ?? "Archived"}
      </span>
    );
  }
  if (field.kind === "count") {
    const count = Array.isArray(value) ? value.length : 0;
    return <span className="text-muted-foreground">{count}</span>;
  }
  const display = value === null || value === undefined || value === "" ? "—" : String(value);
  return <span className={field.primary ? "font-medium text-foreground" : "text-muted-foreground"}>{display}</span>;
};

const parseApiErrors = async (response: Response) => {
  let payload: ApiErrorResponse = {};
  try {
    payload = await response.json() as ApiErrorResponse;
  } catch {
    // The caller will use the generic fallback.
  }

  const fieldErrors = Object.fromEntries(
    (payload.errors ?? [])
      .filter((error): error is { field: string; message: string } => Boolean(error.field && error.message))
      .map((error) => [error.field, error.message]),
  );
  const responseMessage = Array.isArray(payload.message)
    ? payload.message.join("\n")
    : payload.message;
  for (const field of payload.fields ?? []) {
    fieldErrors[field] = responseMessage ?? "This value is already in use.";
  }

  return { fieldErrors, message: responseMessage };
};

export function ModelWorkspace({ config, recordId, readonly = false, embedded = false, initialValues, onCreated, onCancel, alternateListView,
  listDomain = emptyDomain, workspaceQuery, accessCompanyId, renderSummary, renderCell, renderCard, extraActions }: ModelWorkspaceProps) {
  const apiBase = config.apiBase ?? `/api/${config.model}`;
  const router = useRouter();
  const workspaceHref = useCallback((path: string, destination?: ModelRecord) => {
    const params = new URLSearchParams(workspaceQuery);
    if (destination) {
      for (const [key, field] of Object.entries(config.routeContextFields ?? {})) {
        const id = relationValueId(destination[field]);
        if (id) params.set(key, id);
        else params.delete(key);
      }
    }
    const query = params.toString();
    return query ? `${path}?${query}` : path;
  }, [workspaceQuery, config.routeContextFields]);
  const { user: currentUser, loading: userLoading } = useUser();
  const currentUserId = currentUser?._id ?? null;
  const currentCompany = currentUser?.access?.currentCompanyId ??
    (currentUser?.companyIds.length === 1 ? currentUser.companyIds[0] : null);
  const userPermissions = getCrudAccess(currentUser?.access, config.accessKey);
  const [serverPermissions, setServerPermissions] = useState<typeof userPermissions>();
  const [serverAccessError, setServerAccessError] = useState(false);
  const permissions = config.serverAccess ? serverPermissions ?? { ...userPermissions, create: false, write: false, delete: false } : userPermissions;
  const accessLoading = userLoading || Boolean(config.serverAccess && userPermissions.read && !serverPermissions && !serverAccessError);
  const canRead = permissions.read;
  const canCreate = permissions.create;
  const { state: searchState, configure, reset } = useViewSearch();
  const showingAlternate = Boolean(alternateListView && (searchState.view ?? config.search.defaultView) === 'kanban');
  useEffect(() => {
    if (!config.serverAccess || userLoading || !userPermissions.read) return;
    let ignore = false;
    setServerPermissions(undefined);
    setServerAccessError(false);
    void apiFetch({ url: `${apiBase}/access`, method: 'POST', suppressGlobalError: true,
      headers: accessCompanyId ? { "X-Company-Id": accessCompanyId } : undefined })
      .then(async response => {
        if (!response?.ok) throw new Error('Access could not be loaded');
        const access = await response.json();
        if (!ignore) setServerPermissions(access);
      }).catch(() => { if (!ignore) setServerAccessError(true); });
    return () => { ignore = true; };
  }, [apiBase, config.serverAccess, userLoading, userPermissions.read, currentUser?._id, accessCompanyId]);
  const debouncedQuery = useDebouncedValue(searchState.query, 300);
  const [records, setRecords] = useState<ModelRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(config.list.pageSize ?? 24);
  const [order, setOrder] = useState(config.list.order ?? `${config.labelField} asc`);
  const actionPending = useRef(false);
  const [loading, setLoading] = useState(!recordId);
  const [listError, setListError] = useState<string>();
  const [reloadKey, setReloadKey] = useState(0);
  const [formLoading, setFormLoading] = useState(Boolean(recordId));
  const [formData, setFormData] = useState<ModelRecord | null>(null);
  const recordAccess = (config.recordPermissionsField ? formData?.[config.recordPermissionsField] : undefined) as { write?: boolean; delete?: boolean } | undefined;
  const canWrite = permissions.write && (!recordAccess || Boolean(recordAccess.write));
  const canDelete = permissions.delete && (!recordAccess || Boolean(recordAccess.delete));
  const formReadonly = readonly || (recordId === "new" ? !canCreate : !canWrite);
  const [originalFormData, setOriginalFormData] = useState<ModelRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [slugTouched, setSlugTouched] = useState(recordId !== "new");
  const [slugHint, setSlugHint] = useState<string>();
  const [categoryPathSegment, setCategoryPathSegment] = useState("");
  const slugValue = config.slug && formData ? String(formData[config.slug.field] ?? "") : "";
  const debouncedSlug = useDebouncedValue(slugValue, 450);
  const publicCategoryValue = config.publicPath?.categoryField && formData
    ? formData[config.publicPath.categoryField]
    : null;
  const publicCategoryId = publicCategoryValue && typeof publicCategoryValue === "object" && "_id" in publicCategoryValue
    ? String(publicCategoryValue._id)
    : publicCategoryValue ? String(publicCategoryValue) : "";

  useEffect(() => {
    const path = config.publicPath;
    if (!path?.categoryModel || !path.categorySlugField || !publicCategoryId) {
      setCategoryPathSegment("");
      return;
    }
    setCategoryPathSegment("");
    let ignore = false;
    void apiFetch({
      url: `/api/${path.categoryModel}/read`,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      payload: JSON.stringify({ id: publicCategoryId }),
      suppressGlobalError: true,
    }).then(async response => {
      if (!response?.ok || ignore) return;
      const category = await response.json() as ModelRecord;
      if (!ignore) setCategoryPathSegment(String(category[path.categorySlugField!] ?? ""));
    });
    return () => { ignore = true; };
  }, [config.publicPath, publicCategoryId]);

  useEffect(() => {
    const endpoint = config.slug?.availabilityEndpoint;
    if (!endpoint || !debouncedSlug || !canRead || accessLoading || !recordId) { setSlugHint(undefined); return; }
    let ignore = false;
    const params = new URLSearchParams({ slug: debouncedSlug });
    if (formData?._id && formData._id !== "new") params.set("excludeId", formData._id);
    void apiFetch({ url: `${endpoint}?${params}`, suppressGlobalError: true }).then(async response => {
      if (!response?.ok || ignore) return;
      const result = await response.json() as { available: boolean };
      if (!ignore) setSlugHint(result.available ? "URL available" : slugTouched ? "This URL is already in use." : "A numbered URL will be generated on save.");
    });
    return () => { ignore = true; };
  }, [accessLoading, canRead, config.slug, debouncedSlug, formData?._id, recordId, slugTouched]);

  const listColumns = useMemo<ListColumn<ModelRecord>[]>(
    () => config.list.fields.map((field) => ({
      id: field.name,
      label: field.label,
      className: field.className,
      render: (record) => field.kind === "activity"
        ? <ActivityWidget recordId={record._id} name={String(record[config.labelField] ?? config.singularTitle)} />
        : renderCell?.(record, field) ?? renderListValue(record, field),
    })),
    [config.list.fields, config.labelField, config.singularTitle, renderCell],
  );

  const apiFields = useMemo(
    () => ["_id", ...new Set(config.list.fields.filter(field => field.kind !== "activity").map(field => field.name)), "createdAt", "updatedAt"],
    [config.list.fields],
  );

  useEffect(() => {
    if (embedded) return;
    configure(config.search);
    return reset;
  }, [config.search, configure, reset, embedded]);

  useEffect(() => {
    setOffset(0);
  }, [debouncedQuery, searchState.filters, searchState.searchField, listDomain]);

  useEffect(() => {
    if (recordId || showingAlternate || accessLoading || !canRead) {
      if (!accessLoading && !canRead) setLoading(false);
      return;
    }
    let ignore = false;

    const loadRecords = async () => {
      setLoading(true);
      setListError(undefined);
      const searchFields = searchState.searchField
        ? [searchState.searchField]
        : config.search.searchableFields?.map((field) => field.name) ?? [];
      const response = await apiFetch({
        url: `${apiBase}/search`,
        method: "POST",
        headers: { "Content-Type": "application/json", ...(accessCompanyId && { "X-Company-Id": accessCompanyId }) },
        payload: JSON.stringify({
          fields: apiFields,
          order,
          limit,
          offset,
          domain: [...(config.baseDomain ?? []), ...listDomain, ...filtersToDomain(searchState.filters)],
          search: { query: debouncedQuery, fields: searchFields },
          withCount: true,
          ...(config.apiBase && searchState.groupBy ? { groupBy: searchState.groupBy } : {}),
        }),
        suppressGlobalError: true,
      });

      if (!ignore && response?.ok) {
        const result = await response.json() as SearchResponse;
        setRecords(result.records);
        setTotal(result.total);
        if (result.total > 0 && offset >= result.total) {
          setOffset(Math.floor((result.total - 1) / limit) * limit);
        }
      }
      if (!ignore) {
        if (!response?.ok) setListError(`${config.title} could not be loaded. Please try again.`);
        setLoading(false);
      }
    };

    void loadRecords();
    return () => { ignore = true; };
  }, [accessLoading, accessCompanyId, apiFields, apiBase, canRead, config.apiBase, config.baseDomain, config.search.searchableFields, config.title, listDomain, order, debouncedQuery, limit, offset, recordId, reloadKey, searchState.filters, searchState.searchField, searchState.groupBy, showingAlternate]);

  const applyLoadedRecord = useRef<(record: ModelRecord) => boolean>(() => false);
  useEffect(() => {
    // Keep navigation context current without reloading or resetting the form
    // when only the workspace URL has changed.
    applyLoadedRecord.current = (record) => {
      const destination = config.recordRoutes?.routes[String(record[config.recordRoutes.field])];
      if (destination && destination !== config.route) {
        router.replace(workspaceHref(`${destination}/${record._id}`, record));
        return false;
      }
      const normalized = normalizeRecord(config, record);
      setSlugTouched(true);
      setFormData(normalized);
      setOriginalFormData(normalized);
      return true;
    };
  }, [config, router, workspaceHref]);
  const companyDefaultField = config.contextDefaults?.companyField;
  const userDefaultField = config.contextDefaults?.userField;
  const formLabelField = config.labelField;

  useEffect(() => {
    if (accessLoading) return;
    if (!recordId) {
      setFormData(null);
      setOriginalFormData(null);
      setFormLoading(false);
      return;
    }

    if (!canRead || (recordId === "new" && !canCreate)) {
      setFormData(null);
      setOriginalFormData(null);
      setFormLoading(false);
      return;
    }

    if (recordId === "new") {
      setSlugTouched(false);
      const draft = { _id: "new", ...config.form.defaults } as ModelRecord;
      if (companyDefaultField) draft[companyDefaultField] = currentCompany;
      if (userDefaultField) draft[userDefaultField] = currentUserId;
      Object.assign(draft, initialValues);
      setFormData(draft);
      setOriginalFormData(initialValues ? { ...draft, [formLabelField]: "" } : draft);
      setFieldErrors({});
      setFormError(undefined);
      setFormLoading(false);
      return;
    }

    let ignore = false;
    const loadRecord = async () => {
      setFormLoading(true);
      setFieldErrors({});
      setFormError(undefined);
      const response = await apiFetch({
        url: `${apiBase}/read`,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        payload: JSON.stringify({ id: recordId }),
        suppressGlobalError: true,
      });
      if (!ignore && response?.ok) {
        const record = await response.json() as ModelRecord;
        if (!applyLoadedRecord.current(record)) return;
      } else if (!ignore) {
        setFormData(null);
      }
      if (!ignore) setFormLoading(false);
    };

    void loadRecord();
    return () => { ignore = true; };
  }, [accessLoading, canCreate, canRead, companyDefaultField, config.form.defaults, apiBase,
    currentCompany, currentUserId, formLabelField, initialValues, recordId, userDefaultField]);

  const dirty = useMemo(
    () => Boolean(formData && originalFormData && (
      JSON.stringify(formData) !== JSON.stringify(originalFormData) ||
      (config.images ?? []).some(image => formData[image.field] !== originalFormData[image.field])
    )),
    [config.images, formData, originalFormData],
  );

  const configuredFields = useMemo(
    () => [
      ...config.form.sections.flatMap((section) => section.fields),
      ...(config.form.notebooks ?? []).flatMap((page) => page.sections.flatMap((section) => section.fields)),
    ],
    [config.form.notebooks, config.form.sections],
  );

  const formSections = useMemo(() => config.form.sections.map(section => ({
    ...section,
    fields: section.fields.map(field => {
      if (embedded && field.name === config.contextDefaults?.companyField && initialValues?.[field.name]) return { ...field, readonly: true };
      if (field.name !== config.slug?.field) return field;
      const base = config.publicPath?.base.replace(/\/$/, "");
      return { ...field,
        ...(base ? { prefix: `${base}/${categoryPathSegment ? `${categoryPathSegment}/` : ""}` } : {}),
        ...(slugHint ? { helpText: slugHint } : {}),
      };
    }),
  })), [config.form.sections, config.slug, config.publicPath, config.contextDefaults, categoryPathSegment, slugHint, embedded, initialValues]);

  const validate = () => {
    if (!formData) return {};
    const errors: Record<string, string> = {};
    for (const field of configuredFields) {
      if (field.invisible) continue;
      const value = formData[field.name];
      if (field.widget === "color" && value && !isHexColor(value)) errors[field.name] = "Enter a six-digit HEX color, such as #3b82f6.";
      if (field.required && (
        value === null ||
        value === undefined ||
        (typeof value === "string" && !value.trim()) ||
        (Array.isArray(value) && value.length === 0)
      )) {
        errors[field.name] = `${field.label} is required.`;
        continue;
      }
      if (field.widget === "email" && typeof value === "string" && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        errors[field.name] = "Please enter a valid email address.";
      }
      if (field.widget === "number" && value !== undefined && value !== "" && value !== null && (typeof value !== "number" || !Number.isFinite(value) || (field.min !== undefined && value < field.min) || (field.max !== undefined && value > field.max))) {
        errors[field.name] = `Enter a number${field.min !== undefined ? ` from ${field.min}` : ""}${field.max !== undefined ? ` to ${field.max}` : ""}.`;
      }
      if (field.widget === "url" && typeof value === "string" && value) {
        try {
          const parsed = new URL(value);
          if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error();
        } catch {
          errors[field.name] = "Please enter a valid HTTP or HTTPS URL.";
        }
      }
    }
    return errors;
  };

  const saveRecord = async () => {
    if (!formData || formReadonly || saving) return;
    const validationErrors = validate();
    if (Object.keys(validationErrors).length) {
      setFieldErrors(validationErrors);
      setFormError(undefined);
      requestAnimationFrame(() => document.getElementById(Object.keys(validationErrors)[0])?.focus());
      return;
    }

    setSaving(true);
    setFieldErrors({});
    setFormError(undefined);
    try {
      const { _id, createdAt, updatedAt, __v, ...rawPayload } = formData;
      const payload: Record<string, unknown> = config.writableFields
        ? Object.fromEntries(config.writableFields.map(field => [field, rawPayload[field]])) : rawPayload;
      const isCreate = formData._id === "new";
      if (!isCreate) for (const field of config.createOnlyFields ?? []) delete payload[field];
      if (!isCreate && config.versionField && originalFormData) {
        for (const field of Object.keys(payload))
          if (JSON.stringify(payload[field]) === JSON.stringify(originalFormData[field])) delete payload[field];
        payload[config.versionField] = originalFormData[config.versionField];
      }
      if (config.slug && isCreate) payload.autoSlug = !slugTouched;
      for (const image of config.images ?? []) { delete payload[image.field]; delete payload[image.presentField]; }
      const response = await apiFetch({
        url: isCreate ? apiBase : `${apiBase}/${formData._id}`,
        method: isCreate ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        payload: JSON.stringify(payload),
        suppressGlobalError: true,
      });

      if (!response) {
        setFormError(`The ${config.singularTitle.toLowerCase()} could not be saved because the server is unavailable.`);
        return;
      }
      if (!response.ok) {
        const parsed = await parseApiErrors(response);
        setFieldErrors(parsed.fieldErrors);
        if (Object.keys(parsed.fieldErrors).length) {
          requestAnimationFrame(() => document.getElementById(Object.keys(parsed.fieldErrors)[0])?.focus());
        } else {
          setFormError(parsed.message ?? `The ${config.singularTitle.toLowerCase()} could not be saved.`);
        }
        return;
      }

      let saved = await response.json() as ModelRecord;
      const failedImages: Record<string, unknown> = {};
      for (const image of config.images ?? []) {
        const value = formData[image.field];
        const isFile = typeof File !== "undefined" && value instanceof File;
        if (!isFile && !(value === null && originalFormData?.[image.presentField])) continue;
        const upload = new FormData();
        if (isFile) upload.append("file", value);
        const imageResponse = await apiFetch({ url: imageEndpoint(image.endpoint, saved._id), method: isFile ? "PUT" : "DELETE", payload: isFile ? upload : undefined, suppressGlobalError: true });
        if (imageResponse?.ok) saved = await imageResponse.json() as ModelRecord;
        else failedImages[image.field] = value;
      }
      const normalized = normalizeRecord(config, saved);
      setFormData({ ...normalized, ...failedImages });
      setOriginalFormData(normalized);
      setSlugTouched(true);
      if (Object.keys(failedImages).length) {
        setFormError("The record was saved, but an image change failed. Your image selection is preserved; save again to retry.");
      } else if (onCreated) onCreated(saved);
      else if (recordId === "new") router.replace(workspaceHref(`${config.route}/${saved._id}`));
    } finally {
      setSaving(false);
    }
  };

  const archiveReadonlyRecord = async (archiveField: string) => {
    if (!formData || recordId === "new" || !canDelete) return;
    setSaving(true);
    setFieldErrors({});
    setFormError(undefined);
    try {
      const response = await apiFetch({
        url: `${apiBase}/${recordId}`,
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        payload: JSON.stringify({ [archiveField]: false, ...(config.versionField && { [config.versionField]: formData[config.versionField] }) }),
        suppressGlobalError: true,
      });
      if (!response) {
        setFormError(`The ${config.singularTitle.toLowerCase()} could not be archived because the server is unavailable.`);
        return;
      }
      if (!response.ok) {
        const parsed = await parseApiErrors(response);
        setFormError(parsed.message ?? `The ${config.singularTitle.toLowerCase()} could not be archived.`);
        return;
      }
      const saved = await response.json() as ModelRecord;
      const normalized = { ...config.form.defaults, ...saved } as ModelRecord;
      setFormData(normalized);
      setOriginalFormData(normalized);
    } finally {
      setSaving(false);
    }
  };

  const runAction = async (action: ModelRecordAction, values: Record<string, unknown>): Promise<RecordActionResult> => {
    if (!formData || recordId === "new" || dirty || saving || actionPending.current || readonly || !(action.permission === "delete" ? canDelete : canWrite)) return { ok: false };
    actionPending.current = true;
    setSaving(true);
    setFormError(undefined);
    try {
      const response = await apiFetch({ url: action.endpoint.replace("{id}", formData._id), method: action.method ?? "POST",
        headers: { "Content-Type": "application/json" }, payload: JSON.stringify({
          ...action.payload, ...values,
          ...(config.versionField && { [config.versionField]: formData[config.versionField] }),
        }), suppressGlobalError: true });
      if (!response?.ok) {
        const error = response ? await parseApiErrors(response) : null;
        return { ok: false, message: error?.message ?? "The server is unavailable.", fieldErrors: error?.fieldErrors };
      }
      if (action.method === "DELETE") { router.push(workspaceHref(config.route)); return { ok: true }; }
      const saved = await response.json() as ModelRecord;
      const normalized = normalizeRecord(config, saved);
      setFormData(normalized); setOriginalFormData(normalized); setFieldErrors({});
      const destination = config.recordRoutes?.routes[String(saved[config.recordRoutes.field])];
      if (destination && destination !== config.route) router.replace(workspaceHref(`${destination}/${saved._id}`, saved));
      return { ok: true };
    } catch {
      return { ok: false, message: "The action could not be completed. Reload and try again." };
    } finally { actionPending.current = false; setSaving(false); }
  };

  if (!accessLoading && (!canRead || (recordId === "new" && !canCreate))) {
    return (
      <main className="mx-auto w-full max-w-4xl p-6">
        <div className="rounded-xl border border-dashed bg-card px-6 py-16 text-center">
          <p className="font-medium">Access denied</p>
          <p className="mt-1 text-sm text-muted-foreground">You do not have permission to open {config.title.toLowerCase()}.</p>
          {onCancel && <Button type="button" variant="outline" className="mt-4" onClick={onCancel}>Close</Button>}
        </div>
      </main>
    );
  }

  if (recordId) {
    const label = String(formData?.[config.labelField] || config.singularTitle);
    const subtitle = config.subtitleField && formData?.[config.subtitleField]
      ? String(formData[config.subtitleField])
      : undefined;
    const archiveField = config.archiveField;
    const active = archiveField ? Boolean(formData?.[archiveField]) : true;
    const history = config.historyField ? formData?.[config.historyField] : null;
    const discussion = config.form.chatter && !embedded && !formLoading && recordId !== "new" && formData;

    return (
      <main className={discussion
        ? "grid min-w-0 items-start gap-4 p-2 sm:p-4 xl:grid-cols-[minmax(0,1fr)_minmax(340px,32%)] [&>form]:min-w-0"
        : "mx-auto w-full max-w-7xl p-3 sm:p-5 lg:p-6"}>
        {formLoading ? <FormViewSkeleton /> : formData ? (
          <FormView
            key={`${config.model}:${recordId}`}
            data={formData}
            title={recordId === "new" ? `New ${config.singularTitle}` : label}
            description={recordId === "new" ? `Create a ${config.singularTitle.toLowerCase()}` : subtitle}
            sections={formSections}
            notebooks={config.form.notebooks}
            readonly={formReadonly}
            dirty={dirty}
            saving={saving}
            errors={fieldErrors}
            formError={formError}
            summary={renderSummary?.(formData, dirty) ?? (config.summaryFields && recordId !== "new" && (
              <dl className="flex flex-wrap gap-x-6 gap-y-2 rounded-lg border bg-card px-4 py-2.5 text-sm">
                {config.summaryFields.map((item) => {
                  const value = formData[item.name];
                  const display = value === null || value === undefined || value === "" ? "—" :
                    `${typeof value === "number" ? value.toLocaleString() : String(value)}${item.suffix ?? ""}${item.suffixField && formData[item.suffixField] ? ` ${String(formData[item.suffixField])}` : ""}`;
                  return <div key={item.name} className="min-w-0"><dt className="text-xs text-muted-foreground">{item.label}</dt>
                    <dd className={item.highlight ? "mt-0.5 inline-flex rounded-md bg-primary/10 px-2 py-0.5 font-semibold text-foreground" : "font-medium tabular-nums"}>{display}</dd></div>;
                })}
              </dl>
            ))}
            history={Array.isArray(history) && history.length > 0 && (
              <details className="rounded-lg border bg-card px-4 py-3 text-sm">
                <summary className="cursor-pointer font-medium">Recent changes</summary>
                <ol className="mt-2 divide-y">
                  {history.slice(-15).reverse().map((entry, index) => <li key={`${entry.at}:${index}`} className="py-2">
                    <p className="font-medium capitalize">{String(entry.event)}</p>
                    <p className="text-xs text-muted-foreground">{new Date(String(entry.at)).toLocaleString()}</p>
                    {(entry.reason || entry.notes) && <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
                      {[entry.reason, entry.notes].filter(Boolean).join(" — ")}
                    </p>}
                  </li>)}
                </ol>
              </details>
            )}
            allowDensityToggle
            onChange={(fieldName, value) => {
              if (fieldName === config.slug?.field) setSlugTouched(true);
              setFormData((current) => {
                if (!current) return current;
                const next = { ...current, [fieldName]: value };
                for (const resetField of configuredFields.find((field) => field.name === fieldName)?.clearOnChange ?? []) next[resetField] = null;
                if (current._id === "new" && config.slug && !slugTouched && fieldName === config.slug.source) next[config.slug.field] = slugify(String(value ?? ""));
                return next;
              });
              setFieldErrors((current) => {
                if (!current[fieldName]) return current;
                const next = { ...current };
                delete next[fieldName];
                return next;
              });
              setFormError(undefined);
            }}
            onSave={saveRecord}
            onDiscard={() => {
              if (originalFormData) setFormData(originalFormData);
              setSlugTouched(originalFormData?._id !== "new");
              setFieldErrors({});
              setFormError(undefined);
            }}
            onClose={() => onCancel ? onCancel() : router.push(workspaceHref(config.route))}
            breadcrumbs={embedded ? [] : [
              ...(config.breadcrumbs ?? [{ label: "Settings", href: "/web/settings" }]),
              { label: config.title, href: workspaceHref(config.route) },
              { label: recordId === "new" ? `New ${config.singularTitle}` : label },
            ]}
            actions={<>{recordId !== "new" && extraActions?.(formData, dirty)}
              {recordId !== "new" && !readonly && <RecordActions actions={(config.actions ?? []).filter(action =>
              (action.permission === "delete" ? canDelete : canWrite) && Object.entries(action.when ?? {}).every(([field, expected]) => (Array.isArray(expected) ? expected : [expected]).includes(String(formData[field]))))}
              disabled={saving} dirty={dirty} record={formData} onRun={runAction} />}{archiveField && recordId !== "new" && ((active && canDelete) || (!active && canWrite)) ? (
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                className="cursor-pointer"
                title={active && !canWrite
                  ? `Archive this ${config.singularTitle.toLowerCase()}`
                  : `${active ? "Archive" : "Restore"} this ${config.singularTitle.toLowerCase()}; save to apply`}
                onClick={() => {
                  if (active && !canWrite) {
                    void archiveReadonlyRecord(archiveField);
                    return;
                  }
                  setFormData((current) => current ? { ...current, [archiveField]: !active } : current);
                }}
              >
                {active ? <Archive /> : <ArchiveRestore />}
                <span className="hidden sm:inline">{active ? "Archive" : "Restore"}</span>
              </Button>
            ) : null}</>}
          />
        ) : (
          <div className="rounded-xl border border-dashed bg-card px-6 py-16 text-center">
            <p className="font-medium">{config.singularTitle} could not be loaded</p>
            <Button variant="outline" className="mt-4 cursor-pointer" onClick={() => router.push(workspaceHref(config.route))}>Back to {config.title.toLowerCase()}</Button>
          </div>
        )}
        {discussion && <Chatter key={"thread:" + config.model + ":" + discussion._id}
          model={config.model} recordId={discussion._id}
          readonly={formReadonly || discussion.active === false}
          recordVersion={config.versionField ? String(discussion[config.versionField]) : undefined}/>}
      </main>
    );
  }

  if (showingAlternate && !accessLoading) return <>{alternateListView}</>;

  return (
    <main className="mx-auto w-full max-w-[1600px] space-y-5 p-3 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{config.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{config.description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
        {config.list.sortOptions && <label className="flex items-center gap-2 text-sm text-muted-foreground">Sort
          <select aria-label="Sort records" className="h-9 rounded-md border bg-background px-2" value={order} onChange={event => { setOrder(event.target.value); setOffset(0); }}>{config.list.sortOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
        </label>}
        {canCreate && (
          <Button className="cursor-pointer" onClick={() => router.push(workspaceHref(`${config.route}/new`))}>
            <Plus /> New {config.singularTitle}
          </Button>
        )}
        </div>
      </div>

      {loading ? (
        <div className="space-y-2 rounded-xl border p-4" aria-label={`Loading ${config.title.toLowerCase()}`} aria-busy="true">
          {Array.from({ length: 6 }).map((_, index) => <div key={index} className="h-14 animate-pulse rounded-lg bg-muted" />)}
        </div>
      ) : listError ? (
        <div role="alert" className="rounded-xl border border-dashed p-8 text-center">
          <p className="text-sm text-muted-foreground">{listError}</p>
          <Button variant="outline" className="mt-4 cursor-pointer" onClick={() => setReloadKey(key => key + 1)}>Try again</Button>
        </div>
      ) : renderCard && searchState.view === "kanban" ? (
        <KanbanView records={records} getRecordId={record => record._id} renderCard={renderCard}
          onOpenRecord={record => router.push(workspaceHref(`${config.route}/${record._id}`))}
          emptyTitle={`No ${config.title.toLowerCase()} found`} />
      ) : config.apiBase && searchState.groupBy && records.length ? (
        [...new Set(records.map(record => String(record[searchState.groupBy!])))].map((group) => (
          <details open key={group} className="rounded-lg border p-2">
            <summary className="cursor-pointer px-2 py-1 font-medium capitalize">{group}</summary>
            <ListView records={records.filter(record => String(record[searchState.groupBy!]) === group)}
              getRecordId={record => record._id} columns={listColumns}
              onOpenRecord={record => router.push(workspaceHref(`${config.route}/${record._id}`))} />
          </details>
        ))
      ) : (
        <ListView
          records={records}
          columns={listColumns}
          getRecordId={(record) => record._id}
          onOpenRecord={(record) => router.push(workspaceHref(`${config.route}/${record._id}`))}
          emptyTitle={`No ${config.title.toLowerCase()} found`}
          emptyDescription={`Create your first ${config.singularTitle.toLowerCase()} or change the current search.`}
        />
      )}

      {!loading && !listError && (
        <PaginationControls
          offset={offset}
          limit={limit}
          total={total}
          onOffsetChange={setOffset}
          onLimitChange={(nextLimit) => {
            setLimit(nextLimit);
            setOffset(0);
          }}
        />
      )}
    </main>
  );
}
