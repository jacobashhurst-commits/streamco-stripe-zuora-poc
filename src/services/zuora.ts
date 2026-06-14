import { config } from "@/lib/config";
import type { ExtractedPaymentMethod } from "./stripe";

/**
 * Zuora REST client for the media group sandbox tenant.
 *
 * Authenticates with OAuth client_credentials and caches the bearer token
 * in-process. All write operations send a Zuora-Idempotency-Key header
 * derived from the orchestrator's idempotency key so repeated calls do not
 * create duplicate accounts/payment methods/orders.
 */

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

let _token: CachedToken | null = null;

function baseUrl(): string {
  let url = config.zuora.baseUrl || "https://rest.test.zuora.com";
  if (url.endsWith("/")) url = url.slice(0, -1);
  return url;
}

async function getToken(): Promise<string> {
  if (_token && Date.now() < _token.expiresAtMs - 60_000) return _token.accessToken;
  if (!config.zuora.clientId || !config.zuora.clientSecret) {
    throw new Error("ZUORA_CLIENT_ID / ZUORA_CLIENT_SECRET missing.");
  }
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: config.zuora.clientId,
    client_secret: config.zuora.clientSecret,
  });
  const resp = await fetch(`${baseUrl()}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!resp.ok) {
    throw new Error(`Zuora OAuth failed: ${resp.status} ${await resp.text()}`);
  }
  const data = (await resp.json()) as { access_token: string; expires_in: number };
  _token = {
    accessToken: data.access_token,
    expiresAtMs: Date.now() + data.expires_in * 1000,
  };
  return _token.accessToken;
}

interface ZuoraRequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  idempotencyKey?: string;
}

interface ZuoraRequestOptionsInternal extends ZuoraRequestOptions {
  zuoraVersion?: string;
}

async function zuoraFetch<T = unknown>(
  pathname: string,
  opts: ZuoraRequestOptionsInternal = {}
): Promise<{ ok: boolean; status: number; data: T; raw: string }> {
  const token = await getToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.idempotencyKey) headers["Zuora-Idempotency-Key"] = opts.idempotencyKey.slice(0, 64);
  if (opts.zuoraVersion) headers["zuora-version"] = opts.zuoraVersion;

  const resp = await fetch(`${baseUrl()}${pathname}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const raw = await resp.text();
  let data: unknown = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    /* ignore */
  }
  return { ok: resp.ok, status: resp.status, data: data as T, raw };
}

// ----------------------------------------------------------------------------
// Gateway discovery
// ----------------------------------------------------------------------------

export interface GatewayInfo {
  id: string;
  name: string;
  type: string;
  isDefault: boolean;
  isActive: boolean;
}

interface GatewayResolution {
  gateway: GatewayInfo | null;
  isStripeGateway: boolean;
  fallbackUsed: boolean;
  warning?: string;
}

/**
 * Resolve which Zuora payment gateway to use.
 *
 * Preference order:
 *   1. Explicit ZUORA_STRIPE_GATEWAY_NAME / ZUORA_STRIPE_GATEWAY_ID match.
 *   2. Any active gateway with type containing "Stripe".
 *   3. Tenant default gateway (with a clear warning).
 */
export async function resolveGateway(): Promise<GatewayResolution> {
  const resp = await zuoraFetch<{ paymentgateways?: GatewayInfo[] }>("/v1/paymentgateways");
  const all = resp.data?.paymentgateways ?? [];
  if (all.length === 0) {
    return { gateway: null, isStripeGateway: false, fallbackUsed: false, warning: "No gateways configured in tenant." };
  }

  const wantedName = config.zuora.stripeGatewayName;
  const wantedId = config.zuora.stripeGatewayId;

  if (wantedName || wantedId) {
    const match = all.find(
      (g) => (wantedName && g.name === wantedName) || (wantedId && g.id === wantedId)
    );
    if (match) {
      const isStripe = /stripe/i.test(match.type);
      return { gateway: match, isStripeGateway: isStripe, fallbackUsed: false };
    }
  }

  const stripeGw = all.find((g) => /stripe/i.test(g.type) && g.isActive);
  if (stripeGw) return { gateway: stripeGw, isStripeGateway: true, fallbackUsed: false };

  const defaultGw = all.find((g) => g.isDefault && g.isActive) ?? all[0];
  return {
    gateway: defaultGw,
    isStripeGateway: false,
    fallbackUsed: true,
    warning: `POC: No Stripe gateway found in the media group Zuora tenant. Falling back to "${defaultGw.name}" (type=${defaultGw.type}). Wire up a real Stripe v2 gateway and set ZUORA_STRIPE_GATEWAY_NAME for production.`,
  };
}

// ----------------------------------------------------------------------------
// Account
// ----------------------------------------------------------------------------

export interface CreateAccountInput {
  email: string;
  billingName?: string;
  billingAddress?: {
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    state?: string | null;
    postal_code?: string | null;
    country?: string | null;
  };
  stripeCustomerId: string;
  stripePaymentMethodId: string;
  gatewayName: string;
  idempotencyKey: string;
}

export interface CreateAccountResult {
  accountId: string;
  accountNumber: string;
  raw: unknown;
}

function splitName(name: string | undefined, email: string): { first: string; last: string } {
  const source = (name ?? email.split("@")[0]).trim();
  const parts = source.split(/\s+/);
  if (parts.length === 1) return { first: parts[0].slice(0, 40), last: "Customer" };
  return {
    first: parts[0].slice(0, 40),
    last: parts.slice(1).join(" ").slice(0, 40),
  };
}

export async function createAccount(input: CreateAccountInput): Promise<CreateAccountResult> {
  const { first, last } = splitName(input.billingName, input.email);
  const country = input.billingAddress?.country?.toUpperCase() || "AU";

  // autoPay must be FALSE at creation time because Zuora requires a default
  // payment method to exist before turning autoPay on. We attach the Stripe
  // reference PM in a follow-up call, then enableAutoPayAndDefaultPm() flips
  // autoPay=true with the new PM as default in a single PUT.
  const payload = {
    name: input.billingName || input.email,
    currency: "AUD",
    autoPay: false,
    billCycleDay: 0,
    paymentTerm: "Due Upon Receipt",
    paymentGateway: input.gatewayName,
    notes: `Created by StreamCo x Zuora POC. StripeCustomerId=${input.stripeCustomerId} StripePaymentMethodId=${input.stripePaymentMethodId} SourceSystem=StreamCo POC`,
    billToContact: {
      firstName: first,
      lastName: last,
      workEmail: input.email,
      address1: input.billingAddress?.line1 ?? "1 Denison St",
      address2: input.billingAddress?.line2 ?? undefined,
      city: input.billingAddress?.city ?? "North Sydney",
      state: input.billingAddress?.state ?? "NSW",
      zipCode: input.billingAddress?.postal_code ?? "2060",
      country,
    },
    soldToSameAsBillTo: true,
  };

  const resp = await zuoraFetch<{ success: boolean; accountId?: string; accountNumber?: string; reasons?: unknown }>(
    "/v1/accounts",
    { method: "POST", body: payload, idempotencyKey: `acc:${input.idempotencyKey}` }
  );

  if (!resp.ok || !resp.data?.success || !resp.data.accountId) {
    throw new Error(`Zuora createAccount failed (${resp.status}): ${resp.raw}`);
  }
  return {
    accountId: resp.data.accountId,
    accountNumber: resp.data.accountNumber ?? "",
    raw: resp.data,
  };
}

// ----------------------------------------------------------------------------
// Payment Method
// ----------------------------------------------------------------------------

export interface CreatePaymentMethodInput {
  accountId: string;
  gateway: GatewayInfo;
  isStripeGateway: boolean;
  pm: ExtractedPaymentMethod;
  idempotencyKey: string;
}

export interface CreatePaymentMethodResult {
  paymentMethodId: string;
  type: "stripe-token-ref" | "credit-card-reference" | "mock";
  raw: unknown;
  warning?: string;
}

/**
 * Create a Zuora payment method that references the Stripe payment method.
 *
 * Reality check (POC):
 * - The media group sandbox tenant has only "Test Gateway" (type=Sample) as of build.
 * - Zuora's Stripe v2 gateway accepts tokenized references via the
 *   CreditCardReferenceTransaction type, where:
 *     - tokenId  = Stripe PaymentMethod id (pm_...)
 *     - secondTokenId = Stripe Customer id (cus_...)
 *   Exact field names depend on the gateway integration in the tenant
 *   (some installs expose "creditCardMaskNumber" etc).
 *
 * Strategy:
 * 1. If the resolved gateway is genuinely Stripe-typed, attempt the real
 *    CreditCardReferenceTransaction call.
 * 2. Otherwise, surface a "POC token mapping" warning and create a stub
 *    CreditCard reference using the exposed fields, so the rest of the
 *    flow can continue to demonstrate the orchestration end-to-end.
 */
export async function createPaymentMethod(
  input: CreatePaymentMethodInput
): Promise<CreatePaymentMethodResult> {
  const { accountId, gateway, isStripeGateway, pm } = input;

  // Zuora's POST /v1/payment-methods with type=CreditCardReferenceTransaction
  // expects ONLY the bare token references plus accountKey + makeDefault.
  // Sending creditCard{Type,Mask,Holder,Exp*} is rejected with 69050021.
  // The card display details are derived by Zuora from the token at charge
  // time. Confirmed working against a Stripe v2 gateway in the Zuora sandbox.
  const payload = {
    accountKey: accountId,
    type: "CreditCardReferenceTransaction",
    tokenId: pm.paymentMethodId,
    secondTokenId: pm.customerId,
    makeDefault: true,
  };

  // The Stripe v2 gateway returns paymentMethodId on the POST? No - just `id`.
  // Older API responses use paymentMethodId. Accept either for safety.
  const resp = await zuoraFetch<{ success: boolean; id?: string; paymentMethodId?: string; reasons?: unknown }>(
    "/v1/payment-methods",
    { method: "POST", body: payload, idempotencyKey: `pm:${input.idempotencyKey}` }
  );
  const newId = resp.data?.id ?? resp.data?.paymentMethodId;

  if (!isStripeGateway) {
    const warning = `POC: Gateway "${gateway.name}" (type=${gateway.type}) is not a Stripe gateway. Stripe pm/cus tokens stored on the Zuora payment method as references but the gateway will not be able to charge them. Configure a real Zuora Stripe v2 gateway and set ZUORA_STRIPE_GATEWAY_NAME for production.`;
    if (!resp.ok || !resp.data?.success || !newId) {
      return {
        paymentMethodId: `mock-${Date.now()}`,
        type: "mock",
        raw: { error: resp.raw, status: resp.status },
        warning: `${warning} Live PM creation also failed (${resp.status}); using mock id.`,
      };
    }
    return {
      paymentMethodId: newId,
      type: "credit-card-reference",
      raw: resp.data,
      warning,
    };
  }

  if (!resp.ok || !resp.data?.success || !newId) {
    throw new Error(`Zuora createPaymentMethod (Stripe ref) failed (${resp.status}): ${resp.raw}`);
  }
  return {
    paymentMethodId: newId,
    type: "stripe-token-ref",
    raw: resp.data,
  };
}

export async function setDefaultPaymentMethod(
  accountId: string,
  paymentMethodId: string
): Promise<void> {
  const resp = await zuoraFetch<{ success: boolean }>(`/v1/accounts/${accountId}`, {
    method: "PUT",
    body: { defaultPaymentMethodId: paymentMethodId },
  });
  if (!resp.ok) throw new Error(`setDefaultPaymentMethod failed: ${resp.raw}`);
}

/**
 * Write a Stripe card fingerprint into the Fingerprint__c custom field on
 * a Zuora payment method.
 *
 * Done as a follow-up PUT (vs. inline at create time) so the round-trip
 * "fetch from Stripe → write to Zuora custom field" is its own visible
 * step in the orchestrator log — and so it works without changing the
 * createPaymentMethod payload (which is sensitive about extra keys on the
 * Stripe v2 gateway).
 *
 * Tries the modern REST endpoint first; falls back to the Object API if
 * the tenant's Fingerprint__c happens to be exposed only there.
 */
export async function setPaymentMethodFingerprint(
  paymentMethodId: string,
  fingerprint: string
): Promise<{ ok: boolean; via: "rest" | "object" | "none"; raw?: unknown }> {
  if (!fingerprint) return { ok: false, via: "none" };

  // 1) Modern REST: PUT /v1/payment-methods/{id}
  const restResp = await zuoraFetch<{ success?: boolean }>(
    `/v1/payment-methods/${encodeURIComponent(paymentMethodId)}`,
    {
      method: "PUT",
      body: { Fingerprint__c: fingerprint },
    }
  );
  if (restResp.ok && restResp.data?.success !== false) {
    return { ok: true, via: "rest", raw: restResp.data };
  }

  // 2) Object API fallback: PUT /v1/object/payment-method/{id}
  const objResp = await zuoraFetch<{ Success?: boolean; success?: boolean }>(
    `/v1/object/payment-method/${encodeURIComponent(paymentMethodId)}`,
    {
      method: "PUT",
      body: { Fingerprint__c: fingerprint },
    }
  );
  if (
    objResp.ok &&
    objResp.data?.Success !== false &&
    objResp.data?.success !== false
  ) {
    return { ok: true, via: "object", raw: objResp.data };
  }

  throw new Error(
    `setPaymentMethodFingerprint failed (rest=${restResp.status}/${restResp.raw.slice(
      0,
      120
    )} object=${objResp.status}/${objResp.raw.slice(0, 120)})`
  );
}

/**
 * Set defaultPaymentMethodId on the account.
 *
 * IMPORTANT: we deliberately leave autoPay=false. The orchestrator owns
 * collection (gateway-collect → fallback to direct Stripe charge + Zuora
 * External payment). If autoPay were on, Zuora's background payment runs
 * race ahead of the orchestrator and create ERROR Payment records when
 * the gateway is mis-wired - cluttering the demo and confusing the books.
 * Production would set autoPay=true.
 */
export async function setAccountDefaultPm(
  accountId: string,
  paymentMethodId: string
): Promise<void> {
  const resp = await zuoraFetch<{ success: boolean }>(`/v1/accounts/${accountId}`, {
    method: "PUT",
    body: { defaultPaymentMethodId: paymentMethodId, autoPay: false },
  });
  if (!resp.ok) throw new Error(`setAccountDefaultPm failed: ${resp.raw}`);
}

// ----------------------------------------------------------------------------
// Subscription / Order
// ----------------------------------------------------------------------------

export interface CreateOrderInput {
  accountNumber: string;
  ratePlanIds: string[]; // base plan + optional sport
  idempotencyKey: string;
  /** Run bill + collect immediately. true = real-world demo, false = repeatable. */
  billAndCollect: boolean;
}

export interface CreateOrderResult {
  orderId?: string;
  orderNumber?: string;
  subscriptionId?: string;
  subscriptionNumber?: string;
  invoiceIds?: string[];
  invoiceNumbers?: string[];
  /** Sum of invoice.amount across the order's invoices (when the API returns it). */
  invoiceAmount?: number;
  paymentId?: string;
  paymentNumber?: string;
  raw: unknown;
}

/** Create a subscription using the Orders API in one shot (NewSubscription). */
export async function createSubscriptionOrOrder(input: CreateOrderInput): Promise<CreateOrderResult> {
  const today = new Date().toISOString().slice(0, 10);

  const payload = {
    orderDate: today,
    existingAccountNumber: input.accountNumber,
    subscriptions: [
      {
        orderActions: [
          {
            type: "CreateSubscription",
            triggerDates: [
              { name: "ContractEffective", triggerDate: today },
              { name: "ServiceActivation", triggerDate: today },
              { name: "CustomerAcceptance", triggerDate: today },
            ],
            createSubscription: {
              terms: {
                // 1-month TERMED subscription that auto-renews into another
                // 1-month term indefinitely. Shows up in Zuora UI as
                // "Auto-Renew = true" (vs Evergreen which has no term concept).
                initialTerm: {
                  termType: "TERMED",
                  startDate: today,
                  period: 1,
                  periodType: "Month",
                },
                renewalSetting: "RENEW_WITH_SPECIFIC_TERM",
                renewalTerms: [
                  { period: 1, periodType: "Month" },
                ],
                autoRenew: true,
              },
              subscribeToRatePlans: input.ratePlanIds.map((id) => ({ productRatePlanId: id })),
            },
          },
        ],
      },
    ],
    processingOptions: {
      // Generate the invoice atomically with the order, but DO NOT collect
      // here. We collect in a separate step so a gateway/charge failure
      // doesn't roll back the subscription + invoice (which the operator
      // still wants to see in Zuora for the demo).
      runBilling: input.billAndCollect,
      collectPayment: false,
    },
  };

  const resp = await zuoraFetch<{
    success?: boolean;
    orderNumber?: string;
    orderId?: string;
    subscriptionNumbers?: string[];
    subscriptionIds?: string[];
    // Different Zuora minor versions return invoice info in different shapes:
    //   * `invoiceIds` / `invoiceNumbers` (legacy flat arrays)
    //   * `invoices: [{ id, invoiceNumber, amount }]` (newer)
    invoiceNumbers?: string[];
    invoiceIds?: string[];
    invoices?: Array<{ id?: string; invoiceNumber?: string; amount?: number }>;
    paidAmount?: number;
    paymentId?: string;
    paymentNumber?: string;
    reasons?: unknown;
  }>("/v1/orders", { method: "POST", body: payload, idempotencyKey: `order:${input.idempotencyKey}` });

  if (!resp.ok || resp.data?.success === false) {
    throw new Error(`Zuora createOrder failed (${resp.status}): ${resp.raw}`);
  }

  const flatInvIds = resp.data?.invoiceIds ?? [];
  const flatInvNums = resp.data?.invoiceNumbers ?? [];
  const objInvs = resp.data?.invoices ?? [];
  const objInvIds = objInvs.map((i) => i.id).filter(Boolean) as string[];
  const objInvNums = objInvs.map((i) => i.invoiceNumber).filter(Boolean) as string[];
  const invoiceAmount = objInvs.reduce(
    (sum, i) => sum + (typeof i.amount === "number" ? i.amount : 0),
    0
  );

  return {
    orderId: resp.data?.orderId,
    orderNumber: resp.data?.orderNumber,
    subscriptionId: resp.data?.subscriptionIds?.[0],
    subscriptionNumber: resp.data?.subscriptionNumbers?.[0],
    invoiceIds: flatInvIds.length ? flatInvIds : objInvIds,
    invoiceNumbers: flatInvNums.length ? flatInvNums : objInvNums,
    invoiceAmount: invoiceAmount > 0 ? invoiceAmount : undefined,
    paymentId: resp.data?.paymentId,
    paymentNumber: resp.data?.paymentNumber,
    raw: resp.data,
  };
}

/**
 * Find the most recently posted invoice on an account. Used as a fallback
 * when the order response didn't surface the invoice id we need to collect.
 */
export async function findLatestInvoiceForAccount(
  accountId: string
): Promise<{ id: string; invoiceNumber: string; amount: number; balance: number } | null> {
  const resp = await zuoraFetch<{
    data?: Array<{
      id?: string;
      invoiceNumber?: string;
      amount?: number;
      balance?: number;
      createdDate?: string;
    }>;
  }>(`/v1/object-query/invoices?filter[]=AccountId.EQ:${accountId}&sort[]=CreatedDate.desc&page-size=1`);
  const row = resp.data?.data?.[0];
  if (!row?.id) {
    // Fall back to legacy query API.
    const q = await zuoraFetch<{ data?: Array<Record<string, unknown>> }>(
      `/query?queryString=${encodeURIComponent(
        `select Id, InvoiceNumber, Amount, Balance from Invoice where AccountId='${accountId}' order by CreatedDate desc`
      )}`
    );
    const r = q.data?.data?.[0];
    if (!r) return null;
    return {
      id: String(r.Id ?? r.id ?? ""),
      invoiceNumber: String(r.InvoiceNumber ?? r.invoiceNumber ?? ""),
      amount: Number(r.Amount ?? r.amount ?? 0),
      balance: Number(r.Balance ?? r.balance ?? 0),
    };
  }
  return {
    id: row.id,
    invoiceNumber: row.invoiceNumber ?? "",
    amount: Number(row.amount ?? 0),
    balance: Number(row.balance ?? 0),
  };
}

/**
 * Generate (and post) billing documents for an account. Used when the
 * orchestrator is rerun and the subscription already exists but no invoice
 * was produced (e.g. original order had runBilling=false).
 */
export async function generateBillingDocuments(input: {
  accountKey: string;
  effectiveDate?: string;
  targetDate?: string;
}): Promise<{ invoiceId?: string; raw: unknown }> {
  const today = new Date().toISOString().slice(0, 10);
  const resp = await zuoraFetch<Record<string, unknown>>(
    `/v1/accounts/${encodeURIComponent(input.accountKey)}/billing-documents/generate`,
    {
      method: "POST",
      body: {
        effectiveDate: input.effectiveDate ?? today,
        targetDate: input.targetDate ?? today,
        autoPost: true,
      },
    }
  );
  if (!resp.ok || (resp.data as { success?: boolean })?.success === false) {
    throw new Error(`Zuora generateBillingDocuments failed (${resp.status}): ${resp.raw}`);
  }
  const d = resp.data as Record<string, unknown>;
  const invoices = (d.invoices as Array<Record<string, unknown>> | undefined) ?? [];
  return { invoiceId: invoices[0]?.id ? String(invoices[0].id) : undefined, raw: d };
}

// ----------------------------------------------------------------------------
// Read helpers for invoice + payment enrichment
// ----------------------------------------------------------------------------

export interface InvoiceSummary {
  id: string;
  invoiceNumber: string;
  amount: number;
  balance: number;
  status: string;
  invoiceDate: string;
  dueDate: string;
}

export async function getInvoice(invoiceKey: string): Promise<InvoiceSummary | null> {
  const resp = await zuoraFetch<Record<string, unknown>>(
    `/v1/invoices/${encodeURIComponent(invoiceKey)}`
  );
  if (!resp.ok) return null;
  const d = (resp.data as Record<string, unknown>)?.invoice as Record<string, unknown> | undefined;
  const src = d ?? (resp.data as Record<string, unknown>);
  return {
    id: String(src.id ?? src.Id ?? invoiceKey),
    invoiceNumber: String(src.invoiceNumber ?? src.InvoiceNumber ?? ""),
    amount: Number(src.amount ?? src.Amount ?? 0),
    balance: Number(src.balance ?? src.Balance ?? 0),
    status: String(src.status ?? src.Status ?? ""),
    invoiceDate: String(src.invoiceDate ?? src.InvoiceDate ?? ""),
    dueDate: String(src.dueDate ?? src.DueDate ?? ""),
  };
}

export interface PaymentSummary {
  id: string;
  paymentNumber: string;
  amount: number;
  status: string;
  gatewayResponse?: string;
  /** Stripe charge id (ch_…) when the gateway is Stripe. */
  referenceId?: string;
  secondPaymentReferenceId?: string;
  paymentMethodId?: string;
}

export async function getPayment(paymentKey: string): Promise<PaymentSummary | null> {
  const resp = await zuoraFetch<Record<string, unknown>>(
    `/v1/payments/${encodeURIComponent(paymentKey)}`
  );
  if (!resp.ok) return null;
  const d = resp.data as Record<string, unknown>;
  // Zuora returns the payment number under `number` (not `paymentNumber`).
  // POST_CreatePayment uses `number` too. Accept either for safety.
  return {
    id: String(d.id ?? paymentKey),
    paymentNumber: String(d.number ?? d.paymentNumber ?? ""),
    amount: Number(d.amount ?? 0),
    status: String(d.status ?? ""),
    gatewayResponse: d.gatewayResponse ? String(d.gatewayResponse) : undefined,
    referenceId: d.referenceId ? String(d.referenceId) : undefined,
    secondPaymentReferenceId: d.secondPaymentReferenceId
      ? String(d.secondPaymentReferenceId)
      : undefined,
    paymentMethodId: d.paymentMethodId ? String(d.paymentMethodId) : undefined,
  };
}

/**
 * Collect a posted Zuora invoice via the account's default payment gateway.
 *
 * This is the path that exercises the "Zuora owns billing, Stripe is the
 * gateway" story. If it fails because the gateway is wired to a different
 * Stripe account than the captured payment method lives in, the orchestrator
 * falls back to charging Stripe directly + recording an External payment.
 */
export async function collectInvoice(input: {
  accountKey: string;
  invoiceId: string;
  paymentGateway?: string;
}): Promise<{ paymentId?: string; raw: unknown }> {
  const resp = await zuoraFetch<Record<string, unknown>>(
    `/v1/operations/invoice-collect`,
    {
      method: "POST",
      body: {
        accountKey: input.accountKey,
        invoiceId: input.invoiceId,
        ...(input.paymentGateway ? { paymentGateway: input.paymentGateway } : {}),
      },
      zuoraVersion: "215.0",
    }
  );
  if (!resp.ok || (resp.data as { success?: boolean })?.success === false) {
    throw new Error(`Zuora invoice-collect failed (${resp.status}): ${resp.raw}`);
  }
  const d = resp.data as Record<string, unknown>;
  // Response shape: { paidInvoices: [{ invoiceId, paymentId, ... }], ... }
  const paid = (d.paidInvoices as Array<Record<string, unknown>> | undefined)?.[0];
  return {
    paymentId: paid?.paymentId ? String(paid.paymentId) : undefined,
    raw: d,
  };
}

/**
 * Record an External payment in Zuora that was actually charged through some
 * out-of-band channel (here: a direct Stripe PaymentIntent against the
 * captured PM, used as a fallback when the Zuora-side Stripe gateway is
 * misconfigured). The Stripe charge id goes into `referenceId` so the books
 * tie back to a real Stripe transaction.
 */
export async function recordExternalPayment(input: {
  accountId: string;
  invoiceId: string;
  amount: number;
  currency?: string;
  referenceId: string;
  gatewayResponse?: string;
  paymentMethodId?: string;
  effectiveDate?: string;
  comment?: string;
}): Promise<PaymentSummary | null> {
  const today = (input.effectiveDate ?? new Date().toISOString().slice(0, 10));
  // Zuora caps comment at 255 chars - hard truncate to satisfy 53810620.
  const rawComment =
    input.comment ??
    `StreamCo POC: Stripe charge ${input.referenceId} recorded against Zuora invoice (gateway-mismatch fallback path).`;
  const comment = rawComment.length > 255 ? `${rawComment.slice(0, 252)}...` : rawComment;
  // External payments must NOT carry an electronic paymentMethodId. Zuora
  // returns 53810030 ("External payment can use only external payment
  // method.") if you send the Stripe-reference PM here OR if you let it
  // auto-derive from the account default (which is the Stripe ref PM in
  // our flow). Workaround: declare paymentMethodType=Other so Zuora treats
  // this as an external PM without needing a stored external PM record.
  // The real Stripe charge id lives in `referenceId` for reconciliation.
  const payload: Record<string, unknown> = {
    accountId: input.accountId,
    amount: input.amount,
    currency: input.currency ?? "AUD",
    type: "External",
    paymentMethodType: "Other",
    effectiveDate: today,
    referenceId: input.referenceId,
    gatewayOrderId: input.referenceId,
    comment,
    invoices: [{ invoiceId: input.invoiceId, amount: input.amount }],
  };

  const resp = await zuoraFetch<Record<string, unknown>>("/v1/payments", {
    method: "POST",
    body: payload,
  });
  if (!resp.ok || (resp.data as { success?: boolean })?.success === false) {
    throw new Error(`Zuora recordExternalPayment failed (${resp.status}): ${resp.raw}`);
  }
  const d = resp.data as Record<string, unknown>;
  return {
    id: String(d.id ?? ""),
    paymentNumber: String(d.number ?? d.paymentNumber ?? ""),
    amount: Number(d.amount ?? input.amount),
    status: String(d.status ?? ""),
    referenceId: d.referenceId ? String(d.referenceId) : input.referenceId,
    paymentMethodId: d.paymentMethodId ? String(d.paymentMethodId) : input.paymentMethodId,
  };
}

// ----------------------------------------------------------------------------
// Subscription read + modification (used by the new-member upsell flow)
// ----------------------------------------------------------------------------

export interface SubscriptionRatePlanRef {
  /** Subscription-scoped RatePlan id (used for RemoveProduct).  */
  ratePlanId: string;
  /** ProductRatePlan id this rate plan came from. */
  productRatePlanId: string;
  /** Display name from the catalogue. */
  productRatePlanName?: string;
  productName?: string;
}

export interface SubscriptionDetail {
  id: string;
  subscriptionNumber: string;
  status: string;
  termType: string;
  ratePlans: SubscriptionRatePlanRef[];
  raw: unknown;
}

/**
 * Read a subscription so we can enumerate its rate plans (each with a
 * subscription-scoped `id` distinct from the catalogue's productRatePlanId).
 * RemoveProduct needs that subscription-scoped id.
 */
export async function getSubscription(
  subscriptionKey: string
): Promise<SubscriptionDetail | null> {
  const resp = await zuoraFetch<Record<string, unknown>>(
    `/v1/subscriptions/${encodeURIComponent(subscriptionKey)}`
  );
  if (!resp.ok) return null;
  const d = resp.data as Record<string, unknown>;
  const rps = (d.ratePlans as Array<Record<string, unknown>> | undefined) ?? [];
  return {
    id: String(d.id ?? ""),
    subscriptionNumber: String(d.subscriptionNumber ?? subscriptionKey),
    status: String(d.status ?? ""),
    termType: String(d.termType ?? ""),
    ratePlans: rps.map((rp) => ({
      ratePlanId: String(rp.id ?? rp.Id ?? ""),
      productRatePlanId: String(rp.productRatePlanId ?? ""),
      productRatePlanName: rp.productRatePlanName ? String(rp.productRatePlanName) : undefined,
      productName: rp.productName ? String(rp.productName) : undefined,
    })),
    raw: d,
  };
}

/**
 * Modify an existing subscription via a single Zuora order containing
 * RemoveProduct and AddProduct actions. Used by the new-member upsell flow
 * when the customer turns out to be ineligible and picks an alternative
 * plan: we strip the "StreamCo Premium - New Member Offer" rate plan and
 * attach the chosen regular plan (plus optional sport addon) on the same
 * subscription so the order history in Zuora reads as
 * "subscription created → modified".
 *
 * Optionally bills + collects on the modified subscription so the
 * downstream invoice/payment steps in the orchestrator can pick up the
 * new charges.
 */
export interface ModifySubscriptionInput {
  accountNumber: string;
  subscriptionNumber: string;
  /** Subscription-scoped rate plan ids to remove (NOT product rate plan ids). */
  removeRatePlanIds: string[];
  /** ProductRatePlan ids to add. */
  addProductRatePlanIds: string[];
  idempotencyKey: string;
  billAndCollect: boolean;
}

export interface ModifySubscriptionResult {
  orderId?: string;
  orderNumber?: string;
  invoiceIds?: string[];
  invoiceNumbers?: string[];
  /** Sum of invoice.amount across the order's invoices (when the API returns it). */
  invoiceAmount?: number;
  raw: unknown;
}

export async function modifySubscriptionRatePlans(
  input: ModifySubscriptionInput
): Promise<ModifySubscriptionResult> {
  const today = new Date().toISOString().slice(0, 10);
  const orderActions: Array<Record<string, unknown>> = [];
  for (const rpId of input.removeRatePlanIds) {
    orderActions.push({
      type: "RemoveProduct",
      triggerDates: [
        { name: "ContractEffective", triggerDate: today },
        { name: "ServiceActivation", triggerDate: today },
        { name: "CustomerAcceptance", triggerDate: today },
      ],
      removeProduct: { ratePlanId: rpId },
    });
  }
  for (const prpId of input.addProductRatePlanIds) {
    orderActions.push({
      type: "AddProduct",
      triggerDates: [
        { name: "ContractEffective", triggerDate: today },
        { name: "ServiceActivation", triggerDate: today },
        { name: "CustomerAcceptance", triggerDate: today },
      ],
      addProduct: { productRatePlanId: prpId },
    });
  }

  const payload = {
    orderDate: today,
    existingAccountNumber: input.accountNumber,
    subscriptions: [
      {
        subscriptionNumber: input.subscriptionNumber,
        orderActions,
      },
    ],
    processingOptions: {
      runBilling: input.billAndCollect,
      collectPayment: false,
    },
  };

  const resp = await zuoraFetch<{
    success?: boolean;
    orderNumber?: string;
    orderId?: string;
    invoiceIds?: string[];
    invoiceNumbers?: string[];
    invoices?: Array<{ id?: string; invoiceNumber?: string; amount?: number }>;
    reasons?: unknown;
  }>("/v1/orders", {
    method: "POST",
    body: payload,
    idempotencyKey: `modify:${input.idempotencyKey}`,
  });
  if (!resp.ok || resp.data?.success === false) {
    throw new Error(`Zuora modifySubscriptionRatePlans failed (${resp.status}): ${resp.raw}`);
  }
  const flatInvIds = resp.data?.invoiceIds ?? [];
  const flatInvNums = resp.data?.invoiceNumbers ?? [];
  const objInvs = resp.data?.invoices ?? [];
  const objInvIds = objInvs.map((i) => i.id).filter(Boolean) as string[];
  const objInvNums = objInvs.map((i) => i.invoiceNumber).filter(Boolean) as string[];
  const invoiceAmount = objInvs.reduce(
    (sum, i) => sum + (typeof i.amount === "number" ? i.amount : 0),
    0
  );
  return {
    orderId: resp.data?.orderId,
    orderNumber: resp.data?.orderNumber,
    invoiceIds: flatInvIds.length ? flatInvIds : objInvIds,
    invoiceNumbers: flatInvNums.length ? flatInvNums : objInvNums,
    invoiceAmount: invoiceAmount > 0 ? invoiceAmount : undefined,
    raw: resp.data,
  };
}

/**
 * Cancel a subscription effective today. Used by the new-member upsell
 * "No thanks" path - the customer who wasn't eligible for the offer and
 * declined to pick an alternative.
 */
export interface CancelSubscriptionResult {
  orderId?: string;
  orderNumber?: string;
  raw: unknown;
}

export async function cancelSubscription(input: {
  accountNumber: string;
  subscriptionNumber: string;
  idempotencyKey: string;
  reason?: string;
}): Promise<CancelSubscriptionResult> {
  const today = new Date().toISOString().slice(0, 10);
  const payload = {
    orderDate: today,
    existingAccountNumber: input.accountNumber,
    subscriptions: [
      {
        subscriptionNumber: input.subscriptionNumber,
        orderActions: [
          {
            type: "CancelSubscription",
            triggerDates: [
              { name: "ContractEffective", triggerDate: today },
              { name: "ServiceActivation", triggerDate: today },
              { name: "CustomerAcceptance", triggerDate: today },
            ],
            cancelSubscription: {
              cancellationPolicy: "SpecificDate",
              cancellationEffectiveDate: today,
            },
          },
        ],
      },
    ],
    processingOptions: { runBilling: false, collectPayment: false },
  };
  const resp = await zuoraFetch<{
    success?: boolean;
    orderNumber?: string;
    orderId?: string;
    reasons?: unknown;
  }>("/v1/orders", {
    method: "POST",
    body: payload,
    idempotencyKey: `cancel:${input.idempotencyKey}`,
  });
  if (!resp.ok || resp.data?.success === false) {
    throw new Error(`Zuora cancelSubscription failed (${resp.status}): ${resp.raw}`);
  }
  return {
    orderId: resp.data?.orderId,
    orderNumber: resp.data?.orderNumber,
    raw: resp.data,
  };
}

/**
 * Set free-text Notes on a subscription. Used by the upsell flow to mark
 * the chosen alternative plan as "came from new-member upsell".
 */
export async function updateSubscriptionNotes(
  subscriptionKey: string,
  notes: string
): Promise<{ ok: boolean; raw?: unknown; error?: string }> {
  const trimmed = notes.length > 500 ? `${notes.slice(0, 497)}...` : notes;
  const resp = await zuoraFetch<{ success?: boolean }>(
    `/v1/subscriptions/${encodeURIComponent(subscriptionKey)}`,
    {
      method: "PUT",
      body: { notes: trimmed },
    }
  );
  if (!resp.ok) {
    return { ok: false, error: `${resp.status}: ${resp.raw.slice(0, 200)}` };
  }
  return { ok: true, raw: resp.data };
}

// ----------------------------------------------------------------------------
// Read helpers
// ----------------------------------------------------------------------------

export async function getAccountSummary(accountId: string): Promise<unknown> {
  const resp = await zuoraFetch(`/v1/accounts/${accountId}/summary`);
  return resp.data;
}

export async function ping(): Promise<{ ok: boolean; detail: string }> {
  try {
    await getToken();
    return { ok: true, detail: `OAuth OK against ${baseUrl()}` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}
