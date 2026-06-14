import { NextResponse } from "next/server";
import { listSignups } from "@/lib/store";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const limit = Math.min(100, Number(searchParams.get("limit") ?? "25"));
  return NextResponse.json({ signups: listSignups(limit) });
}
