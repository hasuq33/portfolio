import { apiFetch } from "./orm_service";

export class RecordError extends Error {
  constructor(
    message: string,
    public status: number,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}
export async function recordApi<T>(
  url: string,
  body?: object,
  method: "GET" | "POST" | "PUT" = body ? "POST" : "GET",
  company?: string,
): Promise<T> {
  const file = body instanceof FormData;
  const response = await apiFetch({
    url,
    method,
    payload: body ? (file ? body : JSON.stringify(body)) : undefined,
    headers: {
      ...(!file && { "Content-Type": "application/json" }),
      ...(company && { "X-Company-Id": company }),
    },
    suppressGlobalError: true,
  });
  if (!response)
    throw new RecordError("The server is unavailable. Please retry.", 0);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const fields = Object.fromEntries(
      (data?.errors ?? []).map((e: { field: string; message: string }) => [
        e.field,
        e.message,
      ]),
    );
    throw new RecordError(
      data?.errors?.[0]?.message ??
        data?.message ??
        "The operation could not be completed.",
      response.status,
      fields,
    );
  }
  return data as T;
}
