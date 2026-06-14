import { NextResponse } from "next/server";
import { findByCheckoutSession, getSignup } from "@/lib/store";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // Allow lookup by signup id OR Stripe checkout session id (the success
  // page redirects with session_id but might not know the signup id).
  let record = getSignup(id);
  if (!record && id.startsWith("cs_")) record = findByCheckoutSession(id);

  if (!record) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(record);
}
