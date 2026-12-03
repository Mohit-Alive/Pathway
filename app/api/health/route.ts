import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { sql } from "drizzle-orm";

export async function GET(request: Request) {
  // Liveness probe (`/api/health?shallow=1`): answers without touching the database. Container
  // health checks poll every few seconds, and a query each time would keep a Neon compute awake
  // and defeat its autosuspend. Plain `/api/health` remains the deep readiness check.
  if (new URL(request.url).searchParams.has("shallow")) {
    return NextResponse.json({ status: "ok", database: "not checked" });
  }

  try {
    const result = await db.execute(sql`SELECT 1 as health`);
    return NextResponse.json({
      status: "ok",
      database: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Health check error:", error);
    return NextResponse.json(
      {
        status: "error",
        database: "disconnected",
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
