"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Plus, Star } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUser } from "@/context/UserContext";
import { cn } from "@/lib/utils";
import {
  opportunityRoute,
  pipelineRequest,
  type OpportunityCardData,
} from "./pipeline-api";
import { withCrmQuery } from "./crm-workspace-query";

type Priority = OpportunityCardData["priority"];
const priorities = ["low", "medium", "high"] as const;

export function PriorityStars({
  value,
  onChange,
  disabled,
}: {
  value: Priority;
  onChange?: (priority: Priority) => void;
  disabled?: boolean;
}) {
  return (
    <div
      className="relative z-10 inline-flex items-center"
      role="group"
      aria-label="Opportunity priority"
    >
      {priorities.map((priority, index) => {
        const label = `${priority[0].toUpperCase()}${priority.slice(1)} priority`;
        const icon = (
          <Star
            aria-hidden="true"
            className={cn(
              "size-3.5",
              index <= priorities.indexOf(value)
                ? "fill-amber-500 text-amber-500"
                : "text-muted-foreground/60",
            )}
          />
        );
        return onChange ? (
          <button
            key={priority}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={value === priority}
            disabled={disabled}
            onClick={() => onChange(priority)}
            className="grid size-7 cursor-pointer place-items-center rounded-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
          >
            {icon}
          </button>
        ) : (
          <span key={priority} className="px-1" aria-hidden="true">
            {icon}
          </span>
        );
      })}
      {!onChange && <span className="sr-only">{value} priority</span>}
    </div>
  );
}

interface QuickCreateProps {
  companyId: string;
  salesTeamId?: string;
  onCreated: () => void;
  onCancel: () => void;
}

export function OpportunityQuickCreate({
  companyId,
  stageId,
  salesTeamId,
  workspaceQuery,
  onCreated,
  onCancel,
}: QuickCreateProps & { stageId: string; workspaceQuery?: string }) {
  const { user } = useUser();
  const [priority, setPriority] = useState<Priority>("medium");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const fields = new window.FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    if (!name) {
      setError("Enter an opportunity name.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await pipelineRequest(
        "/api/CrmLead",
        {
          name,
          companyId,
          stageId,
          type: "opportunity",
          priority,
          ...(salesTeamId ? { salesTeamId } : user?._id ? { userId: user._id } : {}),
          companyName: String(fields.get("companyName") ?? "").trim(),
          email: String(fields.get("email") ?? "").trim(),
          phone: String(fields.get("phone") ?? "").trim(),
          expectedRevenue: Number(fields.get("expectedRevenue") || 0),
        },
        companyId,
      );
      onCreated();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not add the opportunity.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      aria-label="Quick create opportunity"
      className="grid gap-2 rounded-md border border-primary/30 bg-card p-3 shadow-sm"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) onCancel();
      }}
    >
      <Input
        name="name"
        aria-label="Opportunity name"
        placeholder="Opportunity name"
        autoFocus
        required
        maxLength={200}
        disabled={busy}
      />
      <Input
        name="companyName"
        aria-label="Organization or contact"
        placeholder="Organization or contact"
        maxLength={500}
        disabled={busy}
      />
      <Input
        name="email"
        type="email"
        aria-label="Email"
        placeholder="Email"
        maxLength={500}
        disabled={busy}
      />
      <Input
        name="phone"
        type="tel"
        aria-label="Phone"
        placeholder="Phone"
        maxLength={500}
        disabled={busy}
      />
      <div className="flex items-center gap-1">
        <Input
          name="expectedRevenue"
          type="number"
          min="0"
          step="any"
          aria-label="Expected revenue"
          placeholder="Expected revenue"
          disabled={busy}
        />
        <PriorityStars
          value={priority}
          onChange={setPriority}
          disabled={busy}
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? "Adding…" : "Add"}
        </Button>
        {!busy && (
          <Link
            href={withCrmQuery(`${opportunityRoute}/new`, workspaceQuery, { company: companyId, presetStage: stageId })}
            className={buttonVariants({ size: "sm", variant: "outline" })}
          >
            Full form
          </Link>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function StageQuickCreate({
  companyId,
  salesTeamId,
  sequence,
  onCreated,
  onCancel,
}: QuickCreateProps & { sequence: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const name = String(
      new window.FormData(event.currentTarget).get("name") ?? "",
    ).trim();
    if (!name) {
      setError("Enter a stage name.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await pipelineRequest(
        "/api/CrmStage",
        { name, companyId, sequence, ...(salesTeamId && { salesTeamIds: [salesTeamId] }) },
        companyId,
      );
      onCreated();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not add the stage.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      aria-label="Add pipeline stage"
      className="grid gap-2 rounded-md border bg-card p-3"
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) onCancel();
      }}
    >
      <Input
        name="name"
        aria-label="Stage name"
        placeholder="Stage name"
        autoFocus
        required
        maxLength={100}
        disabled={busy}
      />
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-1">
        <Button type="submit" size="sm" disabled={busy}>
          <Plus /> {busy ? "Adding…" : "Add stage"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
