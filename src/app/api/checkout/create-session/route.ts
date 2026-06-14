import { NextResponse } from "next/server";
import { createSetupCheckoutSession, findOrCreateCustomer } from "@/services/stripe";
import { createSignup, updateSignup } from "@/lib/store";
import { config } from "@/lib/config";
import { isPlaceholderStripeKey } from "@/lib/configHelpers";
import type { SelectablePlanId } from "@/lib/config";

const VALID_PLANS: ReadonlyArray<SelectablePlanId> = [
  "basic",
  "standard",
  "premium",
  "newMember",
];

interface Body {
  email?: string;
  planId?: SelectablePlanId;
  sportAddon?: boolean;
}

export async function POST(req: Request) {
  try {
    if (!config.stripe.secretKey || isPlaceholderStripeKey(config.stripe.secretKey)) {
      return NextResponse.json(
        {
          error:
            "Stripe is not configured. Add real STRIPE_SECRET_KEY and NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY to .env.local (test-mode keys from https://dashboard.stripe.com/test/apikeys), then restart `npm run dev`.",
          code: "stripe_not_configured",
        },
        { status: 503 }
      );
    }

    const body = (await req.json()) as Body;
    if (!body.email || !/^[^@]+@[^@]+\.[^@]+$/.test(body.email)) {
      return NextResponse.json({ error: "Valid email is required." }, { status: 400 });
    }
    if (!body.planId || !VALID_PLANS.includes(body.planId)) {
      return NextResponse.json(
        { error: `planId must be one of ${VALID_PLANS.join("|")}.` },
        { status: 400 }
      );
    }

    const signup = await createSignup({
      email: body.email,
      selectedPlan: body.planId,
      sportAddon: Boolean(body.sportAddon),
      source: "stream-zuora-poc",
    });

    const customer = await findOrCreateCustomer(body.email);
    const session = await createSetupCheckoutSession({
      customerId: customer.id,
      signupId: signup.id,
      selectedPlan: body.planId,
      sportAddon: Boolean(body.sportAddon),
    });

    await updateSignup(signup.id, {
      status: "stripe_checkout_created",
      stripeCustomerId: customer.id,
      stripeCheckoutSessionId: session.id,
      appendLog: {
        step: "stripe_checkout_created",
        level: "info",
        message: `Setup-mode Checkout Session ${session.id} created for ${customer.id}`,
      },
    });

    return NextResponse.json({
      signupId: signup.id,
      sessionId: session.id,
      url: session.url,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[create-session]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
