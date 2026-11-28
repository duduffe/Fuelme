import { NextResponse } from "next/server";
import { countRecipes } from "@/server/db/recipes";
import { getDb } from "@/server/runtime";

export const dynamic = "force-dynamic";

export function GET() {
  try {
    return NextResponse.json({ ok: true, recipes: countRecipes(getDb()) });
  } catch (e) {
    console.error("[fuelme] healthcheck", e);
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
