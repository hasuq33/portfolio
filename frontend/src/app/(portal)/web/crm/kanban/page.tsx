import { redirect } from "next/navigation";

export default function CrmKanbanPage() {
  redirect("/web/crm/opportunities?view=kanban");
}
