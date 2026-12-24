import { redirect } from "next/navigation";
import { DayDetail } from "@/components/DayDetail";
import { localNow } from "@/server/guard";
import { currentRole, currentView } from "@/server/session";

export const dynamic = "force-dynamic";

/** Le détail d'un jour, à consulter ou à corriger. Rien ici n'est nécessaire pour suivre la journée. */
export default async function DetailPage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const { d } = await searchParams;
  return <DayDetail role={role} view={await currentView(role)} date={d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : localNow().date} base="/detail" />;
}
