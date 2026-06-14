/**
 * Centralised, server-side configuration.
 * Keeps all secret reads in one place so we can audit + report readiness
 * from a single source.
 */
export type StreamCoPlanId = "basic" | "standard" | "premium";
export type SelectablePlanId = StreamCoPlanId | "newMember";

export interface StreamCoPlanCatalogEntry {
  id: StreamCoPlanId;
  name: string;
  priceAud: number;
  tagline: string;
  features: string[];
  zuoraRatePlanId: string;
}

/**
 * The "StreamCo Premium - 7 day free trial" promo. Sits ahead of the regular
 * plan ladder on /checkout and is the default-selected option.
 *
 * Eligibility: the captured card's Stripe fingerprint must NOT appear in
 * any prior `paymentMethodMapping` custom-object record. The orchestrator
 * enforces that as a separate step after PM creation; a customer who
 * already signed up before is shown an upsell modal with the regular
 * plans.
 *
 * Promo rate plan in Zuora is "StreamCo Premium - 7 day free trial"
 * (set ZUORA_STREAMCO_NEW_MEMBER_RATE_PLAN_ID). First 7 days free, then
 * A$22/mo recurring (Premium features).
 */
export interface NewMemberOfferEntry {
  id: "newMember";
  name: string;
  /**
   * Up-front price actually charged at signup. For the 7-day free-trial
   * offer this is 0 (we don't bill until the trial ends).
   */
  priceAud: number;
  /**
   * Renewal price after the trial expires. Surfaced in the UI as the
   * "then A$X/mo" hint and as the strikethrough on the hero card.
   */
  originalPriceAud: number;
  /**
   * Length of the free-trial window in days. Drives the UI copy
   * ("Free for 7 days") and any future trial-end-reminder logic.
   */
  trialDays: number;
  badge: string;
  tagline: string;
  features: string[];
  zuoraRatePlanId: string;
}

function env(name: string, fallback = ""): string {
  return (process.env[name] ?? fallback).trim();
}

function envBool(name: string, fallback = false): boolean {
  const v = (process.env[name] ?? "").trim().toLowerCase();
  if (v === "") return fallback;
  return v === "1" || v === "true" || v === "yes";
}

export const config = {
  appBaseUrl: env("APP_BASE_URL", "http://localhost:3000"),
  billOnSignup: envBool("BILL_ON_SIGNUP", true),

  stripe: {
    publishableKey: env("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"),
    secretKey: env("STRIPE_SECRET_KEY"),
    webhookSecret: env("STRIPE_WEBHOOK_SECRET"),
    priceIds: {
      basic: env("STRIPE_PRICE_STREAMCO_BASIC"),
      standard: env("STRIPE_PRICE_STREAMCO_STANDARD"),
      premium: env("STRIPE_PRICE_STREAMCO_PREMIUM"),
      sportAddon: env("STRIPE_PRICE_STREAMCO_SPORT_ADDON"),
    },
  },

  zuora: {
    baseUrl: env("ZUORA_BASE_URL", "https://rest.test.zuora.com"),
    clientId: env("ZUORA_CLIENT_ID"),
    clientSecret: env("ZUORA_CLIENT_SECRET"),
    stripeGatewayName: env("ZUORA_STRIPE_GATEWAY_NAME"),
    stripeGatewayId: env("ZUORA_STRIPE_GATEWAY_ID"),
    rates: {
      basic: env("ZUORA_STREAMCO_BASIC_RATE_PLAN_ID"),
      standard: env("ZUORA_STREAMCO_STANDARD_RATE_PLAN_ID"),
      premium: env("ZUORA_STREAMCO_PREMIUM_RATE_PLAN_ID"),
      sportAddon: env("ZUORA_STREAMCO_SPORT_ADDON_RATE_PLAN_ID"),
      // Points at a "StreamCo Premium - 7 day free trial" rate plan in your
      // Zuora tenant. The plan should carry a trial charge plus the regular
      // Premium recurring fee, so Zuora handles the trial-then-bill
      // transition automatically. Set via env; no default is bundled.
      newMember: env("ZUORA_STREAMCO_NEW_MEMBER_RATE_PLAN_ID"),
    },
  },
};

export const STREAMCO_PLANS: StreamCoPlanCatalogEntry[] = [
  {
    id: "basic",
    name: "Basic",
    priceAud: 12,
    tagline: "Watch on 1 device",
    features: ["1 screen at a time", "1 download device", "SD video quality", "Unlimited TV & movies"],
    zuoraRatePlanId: config.zuora.rates.basic,
  },
  {
    id: "standard",
    name: "Standard",
    priceAud: 17,
    tagline: "Watch on 3 devices",
    features: ["3 screens at a time", "3 download devices", "HD video quality", "Unlimited TV & movies"],
    zuoraRatePlanId: config.zuora.rates.standard,
  },
  {
    id: "premium",
    name: "Premium",
    priceAud: 22,
    tagline: "Watch on 4 devices in 4K",
    features: ["4 screens at a time", "5 download devices", "4K + HD video quality", "Unlimited TV & movies"],
    zuoraRatePlanId: config.zuora.rates.premium,
  },
];

export const STREAMCO_SPORT_ADDON = {
  name: "StreamCo Sport",
  priceAud: 20,
  tagline: "Live & on-demand sports - Tennis, Rugby, UEFA, MotoGP",
  zuoraRatePlanId: config.zuora.rates.sportAddon,
};

/**
 * The hero "new-member" promo on /checkout.
 *  - Premium tier benefits (4 screens, 4K, etc.)
 *  - 7 days free, then A$22/mo
 *  - Eligibility gate at the orchestrator: must be a new card fingerprint.
 */
export const NEW_MEMBER_OFFER: NewMemberOfferEntry = {
  id: "newMember",
  name: "StreamCo Premium",
  priceAud: 0,
  originalPriceAud: 22,
  trialDays: 7,
  badge: "7-Day Free Trial",
  tagline: "Try StreamCo Premium free for a week. Cancel anytime.",
  features: [
    "4 screens at a time",
    "5 download devices",
    "4K Ultra HD + HD",
    "Unlimited TV & movies",
    "First 7 days free for new card holders",
  ],
  zuoraRatePlanId: config.zuora.rates.newMember,
};

export function getPlan(id: string): StreamCoPlanCatalogEntry | undefined {
  return STREAMCO_PLANS.find((p) => p.id === id);
}

/**
 * Resolve any selectable plan id to a catalog entry-shaped record so the
 * UI/orchestrator can treat the new-member offer interchangeably with the
 * regular plans (price + zuoraRatePlanId, which is all the rest of the
 * pipeline cares about).
 */
export function getSelectablePlan(id: SelectablePlanId): {
  id: SelectablePlanId;
  name: string;
  priceAud: number;
  zuoraRatePlanId: string;
} {
  if (id === "newMember") {
    return {
      id: "newMember",
      name: NEW_MEMBER_OFFER.name,
      priceAud: NEW_MEMBER_OFFER.priceAud,
      zuoraRatePlanId: NEW_MEMBER_OFFER.zuoraRatePlanId,
    };
  }
  const plan = STREAMCO_PLANS.find((p) => p.id === id);
  if (!plan) throw new Error(`Unknown plan id "${id}"`);
  return {
    id: plan.id,
    name: plan.name,
    priceAud: plan.priceAud,
    zuoraRatePlanId: plan.zuoraRatePlanId,
  };
}

export interface ConfigReadiness {
  stripe: { ok: boolean; missing: string[] };
  zuora: { ok: boolean; missing: string[] };
}

export function checkReadiness(): ConfigReadiness {
  const stripeMissing: string[] = [];
  if (!config.stripe.secretKey) stripeMissing.push("STRIPE_SECRET_KEY");
  if (!config.stripe.publishableKey) stripeMissing.push("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY");
  if (!config.stripe.webhookSecret) stripeMissing.push("STRIPE_WEBHOOK_SECRET");

  const zuoraMissing: string[] = [];
  if (!config.zuora.baseUrl) zuoraMissing.push("ZUORA_BASE_URL");
  if (!config.zuora.clientId) zuoraMissing.push("ZUORA_CLIENT_ID");
  if (!config.zuora.clientSecret) zuoraMissing.push("ZUORA_CLIENT_SECRET");
  if (!config.zuora.rates.basic) zuoraMissing.push("ZUORA_STREAMCO_BASIC_RATE_PLAN_ID");
  if (!config.zuora.rates.standard) zuoraMissing.push("ZUORA_STREAMCO_STANDARD_RATE_PLAN_ID");
  if (!config.zuora.rates.premium) zuoraMissing.push("ZUORA_STREAMCO_PREMIUM_RATE_PLAN_ID");
  if (!config.zuora.rates.sportAddon) zuoraMissing.push("ZUORA_STREAMCO_SPORT_ADDON_RATE_PLAN_ID");

  return {
    stripe: { ok: stripeMissing.length === 0, missing: stripeMissing },
    zuora: { ok: zuoraMissing.length === 0, missing: zuoraMissing },
  };
}
