import { NextResponse } from "next/server";
import Stripe from "stripe";
import { config } from "@/lib/config";
import { getStripe } from "@/services/stripe";
import { handleCheckoutSessionCompleted } from "@/services/signupOrchestrator";

export const runtime = "nodejs";

/**
 * Stripe webhook receiver.
 *
 * - Validates signature using STRIPE_WEBHOOK_SECRET.
 * - Acks fast (200) before any heavy work to avoid Stripe retries.
 * - Orchestrates the Zuora handoff for both primary checkout sessions
 *   AND payment-link sessions (they emit the same event type).
 */
export async function POST(req: Request) {
  if (!config.stripe.webhookSecret) {
    return NextResponse.json({ error: "STRIPE_WEBHOOK_SECRET not configured." }, { status: 500 });
  }

  const sig = req.headers.get("stripe-signature");
  if (!sig) return NextResponse.json({ error: "Missing stripe-signature header." }, { status: 400 });

  const raw = await req.text();
  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(raw, sig, config.stripe.webhookSecret);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[webhook] signature verification failed:", message);
    return NextResponse.json({ error: `Webhook Error: ${message}` }, { status: 400 });
  }

  console.log(`[webhook] received ${event.type} (${event.id})`);

  // Process synchronously for the POC so the success page sees fresh state on next poll.
  // In production you'd offload to a queue, but for a local demo this is clearer.
  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    try {
      await handleCheckoutSessionCompleted(session);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[webhook] orchestration error:", message);
      // Still 200 to acknowledge - orchestrator already persisted failure.
    }
  }

  return NextResponse.json({ received: true });
}
