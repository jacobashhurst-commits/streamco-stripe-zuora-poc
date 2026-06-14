import { NextResponse } from "next/server";
import { createPaymentLink, paymentLinkAvailability } from "@/services/paymentLink";
import { createSignup, updateSignup } from "@/lib/store";

interface Body {
  email?: string;
  planId?: "basic" | "standard" | "premium";
  sportAddon?: boolean;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Body;
    if (!body.email || !/^[^@]+@[^@]+\.[^@]+$/.test(body.email)) {
      return NextResponse.json({ error: "Valid email is required." }, { status: 400 });
    }
    if (!body.planId || !["basic", "standard", "premium"].includes(body.planId)) {
      return NextResponse.json({ error: "planId must be basic|standard|premium." }, { status: 400 });
    }
    const avail = paymentLinkAvailability();
    if (!avail.perPlan[body.planId]) {
      return NextResponse.json(
        { error: `Payment link not configured for ${body.planId}. ${avail.reason ?? ""}` },
        { status: 400 }
      );
    }

    const signup = await createSignup({
      email: body.email,
      selectedPlan: body.planId,
      sportAddon: Boolean(body.sportAddon),
      source: "stream-payment-link-poc",
    });

    const link = await createPaymentLink({
      planId: body.planId,
      sportAddon: Boolean(body.sportAddon),
      signupId: signup.id,
    });

    await updateSignup(signup.id, {
      status: "stripe_checkout_created",
      appendLog: {
        step: "stripe_payment_link_created",
        level: "info",
        message: `Payment Link ${link.id} created`,
      },
    });

    return NextResponse.json({
      signupId: signup.id,
      paymentLinkId: link.id,
      url: link.url,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[payment-link]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json(paymentLinkAvailability());
}
