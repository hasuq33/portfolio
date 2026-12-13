import { notFound } from "next/navigation";
import { EmployeeWorkspace } from "@/components/core/views/employees/EmployeeWorkspace";
export default async function Employees({
  params,
}: {
  params: Promise<{ path: string[] }>;
}) {
  const { path } = await params;
  const [id, view] = path;
  if (
    path.length > 2 ||
    (id && id !== "new" && !/^[a-f\d]{24}$/i.test(id)) ||
    (view && (id === "new" || view !== "timesheets"))
  )
    notFound();
  return (
    <EmployeeWorkspace
      key={path.join("/")}
      id={id}
      timesheets={view === "timesheets"}
    />
  );
}
