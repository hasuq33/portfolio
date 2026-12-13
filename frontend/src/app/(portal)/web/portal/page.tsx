"use client";
import { useUser } from "@/context/UserContext";
import { apiFetch } from "@/lib/orm_service";
import { Button } from "@/components/ui/button";
export default function PortalHome() {
  const { user } = useUser();
  return (
    <main className="grid h-full place-items-center p-5">
      <section className="w-full max-w-md space-y-4 rounded-xl border bg-card p-6">
        <h1 className="text-xl font-semibold">Portal</h1>
        <p>Signed in as {user?.name || user?.email}.</p>
        <p className="text-sm text-muted-foreground">
          This account has portal access. Contact your administrator if you need
          access to internal applications.
        </p>
        <Button
          onClick={async () => {
            await apiFetch({ url: "/auth/logout", method: "POST" });
            location.assign("/web/login");
          }}
        >
          Sign out
        </Button>
      </section>
    </main>
  );
}
