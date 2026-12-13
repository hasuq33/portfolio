import { redirect } from "next/navigation";

export default function CrmListRedirect() {
  redirect("/web/crm/opportunities?view=list");
}
