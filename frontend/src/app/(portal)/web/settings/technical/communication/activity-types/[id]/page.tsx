import { notFound } from "next/navigation";
import { ActivitySettings } from "@/components/communication/ActivitySettings";
export default async function ActivityTypePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (id !== "new" && !/^[a-f\d]{24}$/i.test(id)) notFound();
  return <ActivitySettings id={id} />;
}
