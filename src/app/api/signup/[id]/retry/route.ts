import { NextResponse } from "next/server";
import { getSignup, updateSignup } from "@/lib/store";
import { getCheckoutSession } from "@/services/stripe";
import { handleCheckoutSessionCompleted } from "@/services/signupOrchestrator";

/**
 * Manually re-run the orchestrator for a signup (admin-only POC).
 * If the signup is already `complete`, downgrade it just enough to let the
 * idempotent step machinery re-evaluate billing/collection. Steps that
 * persisted their output (account, PM, subscription) still short-circuit.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const signup = getSignup(id);
  if (!signup) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!signup.stripeCheckoutSessionId) {
    return NextResponse.json({ error: "Signup has no Stripe Checkout Session yet." }, { status: 400 });
  }

  if (signup.status === "complete") {
    await updateSignup(id, {
      status: signup.zuoraSubscriptionId ? "zuora_subscription_created" : signup.status,
      errorMessage: null,
      appendLog: {
        step: "retry",
        level: "info",
        message: "Manual retry: status downgraded to re-run billing + collect.",
      },
    });
  }

  try {
    const session = await getCheckoutSession(signup.stripeCheckoutSessionId);
    const updated = await handleCheckoutSessionCompleted(session);
    return NextResponse.json(updated);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
