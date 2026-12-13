"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useUser } from "@/context/UserContext";
import { recordApi } from "@/lib/record-api";
import { Button, buttonVariants } from "@/components/ui/button";
import { workspaceRoot, type Choice } from "./types";
export function OpportunityProjectAction({
  id,
  dirty,
}: {
  id: string;
  dirty: boolean;
}) {
  const { user } = useUser();
  const router = useRouter();
  const [state, setState] = useState<{ linked?: Choice; canCreate: boolean }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const url = "/work/opportunity/" + id;
  useEffect(() => {
    if (!user?.access.modelAccess.projects?.read) return;
    let ignore = false;
    void recordApi<{ linked?: Choice; canCreate: boolean }>(url)
      .then((v) => {
        if (!ignore) setState(v);
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [url, user]);
  if (state?.linked)
    return (
      <Link
        className={buttonVariants({ variant: "outline", size: "sm" })}
        href={workspaceRoot + "/" + state.linked._id}
      >
        Project · {state.linked.name}
      </Link>
    );
  if (!state?.canCreate) return null;
  return (
    <>
      <Button
        type="button"
        size="sm"
        disabled={pending || dirty}
        onClick={async () => {
          setPending(true);
          setError("");
          try {
            const project = await recordApi<Choice>(url, {});
            router.push(workspaceRoot + "/" + project._id);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? "Creating…" : "Create Project"}
      </Button>
      {error && (
        <span className="text-sm text-destructive" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
