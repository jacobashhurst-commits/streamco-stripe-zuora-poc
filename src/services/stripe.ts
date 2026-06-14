import Stripe from "stripe";
import { config } from "@/lib/config";

let _stripe: Stripe | null = null;

export function getStripe(): Stripe {
  if (_stripe) return _stripe;
  if (!config.stripe.secretKey) {
    throw new Error(
      "STRIPE_SECRET_KEY is not configured. Add it to .env.local before calling Stripe."
    );
  }
  _stripe = new Stripe(config.stripe.secretKey, {
    appInfo: {
      name: "stream-zuora-poc",
      version: "0.1.0",
      url: config.appBaseUrl,
    },
  });
  return _stripe;
}

/**
 * Create or reuse a Stripe Customer keyed by email.
 * Idempotent on email; safe to retry.
 */
export async function findOrCreateCustomer(email: string, name?: string): Promise<Stripe.Customer> {
  const stripe = getStripe();
  const existing = await stripe.customers.list({ email, limit: 1 });
  if (existing.data.length > 0) return existing.data[0];
  return stripe.customers.create({
    email,
    name,
    metadata: { source: "stream-zuora-poc" },
  });
}

interface CreateCheckoutSessionInput {
  customerId: string;
  signupId: string;
  selectedPlan: "basic" | "standard" | "premium" | "newMember";
  sportAddon: boolean;
}

/**
 * Setup-mode Checkout Session.
 *
 * IMPORTANT: mode='setup' captures and validates the payment method but
 * does NOT create a Stripe subscription, charge, or recurring price.
 * That is the entire point of this POC: Stripe owns checkout UX,
 * Zuora owns billing.
 */
export async function createSetupCheckoutSession(
  input: CreateCheckoutSessionInput
): Promise<Stripe.Checkout.Session> {
  const stripe = getStripe();
  return stripe.checkout.sessions.create(
    {
      mode: "setup",
      customer: input.customerId,
      currency: "aud",
      payment_method_types: ["card"],
      success_url: `${config.appBaseUrl}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${config.appBaseUrl}/checkout?signup_id=${input.signupId}`,
      client_reference_id: input.signupId,
      metadata: {
        signup_id: input.signupId,
        stream_plan: input.selectedPlan,
        stream_sport_addon: String(input.sportAddon),
        source: "stream-zuora-poc",
        migration_model: "stripe-checkout-zuora-billing",
      },
    },
    { idempotencyKey: `signup:${input.signupId}:checkout` }
  );
}

export async function getCheckoutSession(sessionId: string): Promise<Stripe.Checkout.Session> {
  const stripe = getStripe();
  return stripe.checkout.sessions.retrieve(sessionId, {
    expand: ["setup_intent", "setup_intent.payment_method", "customer"],
  });
}

export async function getPaymentMethod(pmId: string): Promise<Stripe.PaymentMethod> {
  const stripe = getStripe();
  return stripe.paymentMethods.retrieve(pmId);
}

export interface ExtractedPaymentMethod {
  paymentMethodId: string;
  customerId: string;
  brand?: string;
  last4?: string;
  expMonth?: number;
  expYear?: number;
  /**
   * Stripe's stable card-number hash. Same physical card across Stripe customers
   * yields the same fingerprint (modulo the India/RoW split) which makes it
   * useful for de-duping and fraud signals on the Zuora side.
   */
  fingerprint?: string;
  /**
   * `pm.card.network_token.used` - Stripe's signal for whether the
   * tokenisation network (VTS / MDES) issued a network token for this card.
   * Captured here so downstream Zuora writes don't have to re-fetch the PM.
   */
  networkTokenUsed?: boolean | null;
  billingName?: string;
  billingEmail?: string;
  billingAddress?: Stripe.Address;
}

/**
 * Charge a saved payment method off-session. Used as the demo's fallback
 * collection path when Zuora's gateway can't talk to the same Stripe account
 * the PM lives in (e.g. mis-wired gateway in a sandbox). This is intentionally
 * out-of-band from Zuora's billing engine and the resulting charge is then
 * recorded back into Zuora as an External payment so the books stay aligned.
 */
export async function chargePaymentMethodOffSession(input: {
  customerId: string;
  paymentMethodId: string;
  amountCents: number;
  currency: string;
  description?: string;
  invoiceNumber?: string;
  signupId?: string;
}): Promise<{ paymentIntentId: string; chargeId: string | null; status: string }> {
  const stripe = getStripe();
  const intent = await stripe.paymentIntents.create(
    {
      amount: input.amountCents,
      currency: input.currency.toLowerCase(),
      customer: input.customerId,
      payment_method: input.paymentMethodId,
      off_session: true,
      confirm: true,
      description: input.description ?? "StreamCo subscription (via Zuora invoice)",
      metadata: {
        source: "stream-zuora-poc",
        zuora_invoice_number: input.invoiceNumber ?? "",
        signup_id: input.signupId ?? "",
        billing_model: "zuora-owns-billing-stripe-direct-fallback",
      },
    },
    {
      idempotencyKey: input.signupId
        ? `signup:${input.signupId}:charge:${input.invoiceNumber ?? "inv"}`
        : undefined,
    }
  );

  // Newer Stripe API versions (e.g. 2026-03-25.dahlia) drop the `charges`
  // expansion on PaymentIntent; pull the latest_charge id instead.
  const chargeId =
    typeof intent.latest_charge === "string"
      ? intent.latest_charge
      : intent.latest_charge?.id ?? null;
  return { paymentIntentId: intent.id, chargeId, status: intent.status };
}

/** Pull the small set of non-sensitive fields we want to hand off to Zuora. */
export function extractPaymentMethod(
  session: Stripe.Checkout.Session,
  pm: Stripe.PaymentMethod
): ExtractedPaymentMethod {
  const customerId =
    typeof session.customer === "string"
      ? session.customer
      : session.customer?.id ?? (typeof pm.customer === "string" ? pm.customer : pm.customer?.id ?? "");

  // Stripe's typed SDK doesn't surface `network_token` on Card yet (still
  // beta on some accounts) - peek at the raw shape defensively.
  const cardAny = pm.card as unknown as { network_token?: { used?: boolean } } | null;
  const used = cardAny?.network_token?.used;

  return {
    paymentMethodId: pm.id,
    customerId,
    brand: pm.card?.brand,
    last4: pm.card?.last4,
    expMonth: pm.card?.exp_month,
    expYear: pm.card?.exp_year,
    fingerprint: pm.card?.fingerprint ?? undefined,
    networkTokenUsed: typeof used === "boolean" ? used : null,
    billingName: pm.billing_details.name ?? undefined,
    billingEmail: pm.billing_details.email ?? session.customer_email ?? undefined,
    billingAddress: pm.billing_details.address ?? undefined,
  };
}

/**
 * Convenience: fetch a PaymentMethod and return just the card fingerprint.
 * Used by the orchestrator's "set Fingerprint__c on Zuora PM" step so the
 * fingerprint round-trip is its own visible step in the log even when the
 * PM has already been extracted earlier in the flow.
 */
export async function getPaymentMethodFingerprint(pmId: string): Promise<string | null> {
  const pm = await getPaymentMethod(pmId);
  return pm.card?.fingerprint ?? null;
}
