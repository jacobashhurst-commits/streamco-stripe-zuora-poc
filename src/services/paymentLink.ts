import Stripe from "stripe";
import { config, STREAMCO_PLANS, STREAMCO_SPORT_ADDON, getPlan } from "@/lib/config";
import { getStripe } from "./stripe";

/**
 * Payment Link demo mode.
 *
 * The user requirement is explicit: do NOT use recurring Stripe Prices for
 * the Zuora replacement, because that would create Stripe Billing
 * subscriptions. We only build Payment Links over ONE-TIME prices, and the
 * resulting Checkout Session is processed by the same orchestrator as the
 * primary flow (account/PM/subscription created in Zuora).
 *
 * This route is gated on the optional STRIPE_PRICE_STREAMCO_* env vars. If the
 * configured Stripe Price IDs are recurring, we refuse to create the link.
 */

export interface PaymentLinkResult {
  url: string;
  id: string;
  plan: string;
  sportAddon: boolean;
  warning?: string;
}

interface CreatePaymentLinkInput {
  planId: "basic" | "standard" | "premium";
  sportAddon: boolean;
  signupId: string;
}

export async function createPaymentLink(input: CreatePaymentLinkInput): Promise<PaymentLinkResult> {
  const stripe = getStripe();
  const plan = getPlan(input.planId);
  if (!plan) throw new Error(`Unknown plan ${input.planId}`);

  const planPriceId = config.stripe.priceIds[input.planId];
  if (!planPriceId) {
    throw new Error(
      `STRIPE_PRICE_STREAMCO_${input.planId.toUpperCase()} is not configured. Create a one-time Stripe Price for ${plan.name} A$${plan.priceAud} and set the env var.`
    );
  }

  const lineItems: Stripe.PaymentLinkCreateParams.LineItem[] = [
    { price: planPriceId, quantity: 1 },
  ];
  if (input.sportAddon) {
    if (!config.stripe.priceIds.sportAddon) {
      throw new Error(
        "STRIPE_PRICE_STREAMCO_SPORT_ADDON not configured but sport add-on requested."
      );
    }
    lineItems.push({ price: config.stripe.priceIds.sportAddon, quantity: 1 });
  }

  // Validate prices are one-time (NOT recurring)
  for (const li of lineItems) {
    const price = await stripe.prices.retrieve(li.price as string);
    if (price.recurring) {
      throw new Error(
        `Price ${price.id} is recurring (every ${price.recurring.interval}). Payment Link demo only supports one-time prices to avoid creating Stripe subscriptions.`
      );
    }
  }

  const link = await stripe.paymentLinks.create(
    {
      line_items: lineItems,
      after_completion: {
        type: "redirect",
        redirect: {
          url: `${config.appBaseUrl}/success?session_id={CHECKOUT_SESSION_ID}`,
        },
      },
      metadata: {
        signup_id: input.signupId,
        stream_plan: input.planId,
        stream_sport_addon: String(input.sportAddon),
        source: "stream-payment-link-poc",
        migration_model: "stripe-checkout-zuora-billing",
      },
    },
    { idempotencyKey: `paylink:${input.signupId}` }
  );

  return {
    url: link.url,
    id: link.id,
    plan: input.planId,
    sportAddon: input.sportAddon,
  };
}

export interface PaymentLinkAvailability {
  enabled: boolean;
  reason?: string;
  perPlan: Record<string, boolean>;
  sportAddonAvailable: boolean;
}

export function paymentLinkAvailability(): PaymentLinkAvailability {
  const perPlan: Record<string, boolean> = {};
  for (const plan of STREAMCO_PLANS) perPlan[plan.id] = Boolean(config.stripe.priceIds[plan.id]);
  const enabled = Object.values(perPlan).some(Boolean);
  return {
    enabled,
    reason: enabled
      ? undefined
      : `No STRIPE_PRICE_STREAMCO_* env vars configured. Create one-time Prices in Stripe for ${STREAMCO_PLANS.map(
          (p) => `${p.name} A$${p.priceAud}`
        ).join(", ")} and ${STREAMCO_SPORT_ADDON.name} A$${STREAMCO_SPORT_ADDON.priceAud}.`,
    perPlan,
    sportAddonAvailable: Boolean(config.stripe.priceIds.sportAddon),
  };
}
