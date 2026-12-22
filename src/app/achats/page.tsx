import { redirect } from "next/navigation";

/** « J'ai acheté » fait maintenant partie de « Mon frigo » : les anciens liens y mènent. */
export default async function PurchasesPage({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  const { w } = await searchParams;
  redirect(w && /^\d{4}-\d{2}-\d{2}$/.test(w) ? `/frigo?w=${w}` : "/frigo");
}
