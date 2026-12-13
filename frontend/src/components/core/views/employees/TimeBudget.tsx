"use client";
import { useEffect, useState } from "react";
import { recordApi } from "@/lib/record-api";
import { formatDuration } from "@/lib/duration";
import { useLive } from "@/components/communication/live";

type Budget = {
  managed: boolean;
  enabled: boolean;
  minutes: number;
  estimatedMinutes: number;
};
export function useBudget(
  task: boolean,
  id: string,
  enabled: boolean,
  version?: number,
) {
  const model = task ? "TaskTime" : "ProjectTime";
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((n) => n + 1);
  const [result, setResult] = useState<Budget & { key: string }>();
  const key = model + "/" + id;
  useEffect(() => {
    if (!enabled) return;
    let ignore = false;
    void recordApi<Budget>("/hr/time/budget/" + key)
      .then((data) => {
        if (!ignore) setResult({ ...data, key });
      })
      .catch(() => {
        if (!ignore) setResult(undefined);
      });
    return () => {
      ignore = true;
    };
  }, [key, revision, enabled, version]);
  useLive(
    model,
    id,
    (e) => {
      if (e.event === "revoked") setResult(undefined);
      if (e.event === "ready" || e.event === "timesheets.updated") refresh();
    },
    enabled,
  );
  return {
    budget:
      enabled && result?.key === key && (result.enabled || result.minutes)
        ? result
        : undefined,
    refresh,
  };
}

export function TimeBudget({ budget }: { budget: Budget }) {
  const { minutes, estimatedMinutes: estimate, managed, enabled } = budget;
  const labels = [
    ["Estimate", estimate ? formatDuration(estimate) : "—"],
    [managed ? "Logged" : "My time", formatDuration(minutes)],
    [
      "Remaining",
      estimate ? formatDuration(Math.max(0, estimate - minutes)) : "—",
    ],
    [
      "Overrun",
      estimate ? formatDuration(Math.max(0, minutes - estimate)) : "—",
    ],
    ["Consumed", estimate ? Math.round((100 * minutes) / estimate) + "%" : "—"],
  ];
  return (
    <div className="flex w-full flex-wrap items-center gap-x-5 gap-y-1 border-t pt-2 text-xs tabular-nums">
      <span className="font-semibold">
        Time budget{!managed ? " · My entries only" : ""}
        {!enabled ? " · History" : ""}
      </span>
      {labels.map(([key, value]) => (
        <span key={key}>
          <span className="text-muted-foreground">{key} </span>
          {value}
        </span>
      ))}
    </div>
  );
}
