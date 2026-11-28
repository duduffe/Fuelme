import { NextResponse } from "next/server";
import { getDb } from "@/server/runtime";
import { exportRecipes } from "@/server/services/recipes";
import { currentRole } from "@/server/session";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await currentRole())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return new NextResponse(JSON.stringify(exportRecipes(getDb()), null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="recettes-fuelme.json"',
    },
  });
}
