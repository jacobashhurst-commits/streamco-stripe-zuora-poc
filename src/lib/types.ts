export type SignupStatus =
  | "initiated"
  | "stripe_checkout_created"
  | "stripe_payment_method_captured"
  | "zuora_account_created"
  | "zuora_payment_method_created"
  | "zuora_fingerprint_set"
  | "zuora_subscription_created"
  | "zuora_eligibility_checked"
  | "awaiting_eligibility_decision"
  | "alternative_chosen"
  | "declined_alternative"
  | "subscription_cancelled"
  | "zuora_invoice_posted"
  | "zuora_payment_collected"
  | "zuora_payment_method_mapping_recorded"
  | "complete"
  | "failed";

export type StreamCoPlanKey = "basic" | "standard" | "premium" | "newMember";
export type RegularPlanKey = "basic" | "standard" | "premium";

/**
 * Result of the new-member-offer eligibility check (Phase 3 of the
 * orchestrator). Only meaningful when `selectedPlan === "newMember"`.
 *  - `eligible`     : fingerprint not seen before, continue with offer billing.
 *  - `not_eligible` : fingerprint already in paymentMethodMapping, halt.
 *  - `decided_fallback` : user picked a regular plan via the upsell modal.
 *  - `decided_decline`  : user said "no thanks" via the upsell modal.
 */
export type NewMemberEligibility =
  | "eligible"
  | "not_eligible"
  | "decided_fallback"
  | "decided_decline";

export interface SignupRecord {
  id: string;
  email: string;
  selectedPlan: StreamCoPlanKey;
  sportAddon: boolean;
  source: "stream-zuora-poc" | "stream-payment-link-poc";

  /**
   * If selectedPlan === "newMember" and the customer turned out to be
   * ineligible (fingerprint already used) and they accepted an alternative,
   * this is the regular plan they were upsold to.
   */
  newMemberFallbackPlan?: RegularPlanKey | null;
  /** Whether the upsell flow swapped the sport addon on/off. */
  newMemberFallbackSportAddon?: boolean | null;
  /** Result of the eligibility gate. Null if check hasn't run yet. */
  newMemberEligibility?: NewMemberEligibility | null;
  /**
   * IDs of any prior paymentMethodMapping records that matched this card's
   * fingerprint (kept for the audit trail / debugging the not-eligible path).
   */
  newMemberMatchingRecordIds?: string[] | null;

  stripeCustomerId?: string | null;
  stripeCheckoutSessionId?: string | null;
  stripeSetupIntentId?: string | null;
  stripePaymentMethodId?: string | null;
  stripeCardBrand?: string | null;
  stripeCardLast4?: string | null;
  stripeCardExpMonth?: number | null;
  stripeCardExpYear?: number | null;
  /**
   * Stripe's stable card-number hash (pm.card.fingerprint). Pulled after the
   * Zuora payment method has been created and written into the Fingerprint__c
   * custom field on the Zuora PaymentMethod.
   */
  stripeCardFingerprint?: string | null;
  /** Whether Fingerprint__c has been successfully written to the Zuora PM. */
  zuoraFingerprintWritten?: boolean | null;
  /**
   * Cached value of `pm.card.network_token.used` from the Stripe PaymentMethod,
   * captured at PM-fetch time so the mapping-record write doesn't have to
   * round-trip Stripe again. Null when Stripe didn't expose the field.
   */
  stripeCardNetworkTokenUsed?: boolean | null;

  zuoraAccountId?: string | null;
  zuoraAccountNumber?: string | null;
  zuoraPaymentMethodId?: string | null;
  zuoraSubscriptionId?: string | null;
  zuoraSubscriptionNumber?: string | null;
  zuoraOrderId?: string | null;
  zuoraOrderNumber?: string | null;
  zuoraGatewayUsed?: string | null;
  zuoraMockMode?: boolean;

  zuoraInvoiceId?: string | null;
  zuoraInvoiceNumber?: string | null;
  zuoraInvoiceAmount?: number | null;
  zuoraPaymentId?: string | null;
  zuoraPaymentNumber?: string | null;
  zuoraPaymentStatus?: string | null;
  /**
   * How the invoice was actually settled.
   *  - `gateway`: Zuora called its configured Stripe gateway and Stripe charged the PM.
   *  - `external`: Stripe charge was made directly from this app and the
   *     resulting Stripe charge was recorded in Zuora as an External payment.
   *     Used as a fallback when the Zuora→Stripe gateway is mis-wired.
   */
  paymentCollectionPath?: "gateway" | "external" | null;
  stripeChargeId?: string | null;
  stripePaymentIntentId?: string | null;

  /**
   * Stripe → Zuora mapping record(s) written to the `paymentMethodMapping`
   * custom object. We INSERT a new record per orchestration run (versioned)
   * so this is a list, not a single id. Index 0 is the most recent.
   */
  zuoraPaymentMethodMappingRecords?: PaymentMethodMappingRecordRef[] | null;

  status: SignupStatus;
  errorMessage?: string | null;
  log: SignupLogEntry[];

  createdAt: string;
  updatedAt: string;
}

export interface SignupLogEntry {
  at: string;
  step: string;
  level: "info" | "warn" | "error";
  message: string;
  data?: unknown;
}

export interface PaymentMethodMappingRecordRef {
  /** Zuora custom-object record UUID. */
  recordId: string;
  /** version__c on this record (1, 2, ...). */
  version: number;
  /** ISO timestamp the orchestrator inserted the record at. */
  recordedAt: string;
}
