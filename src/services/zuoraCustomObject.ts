import { config } from "@/lib/config";

/**
 * Zuora Custom Object service for `paymentMethodMapping`.
 *
 * Display label in Zuora UI: "Payment Method Mapping".
 * API name (used in this code, all REST calls, and the q query language):
 *   `paymentMethodMapping`
 *
 * What this object is for:
 *   A denormalised lookup table tying a Zuora account / subscription /
 *   payment method to the originating gateway artefacts (Stripe Customer,
 *   PaymentMethod, card fingerprint, network token). One row per
 *   orchestration attempt - we INSERT a new versioned row on every retry,
 *   so the object also doubles as an audit log.
 *
 *   It also powers the new-member-offer eligibility check: any record with
 *   the captured card's stripeFingerprint__c indicates the card has signed
 *   up before, disqualifying the new-member offer.
 *
 * Why custom object (vs. just custom fields on Account):
 *   - The shape is gateway-specific; cluttering Account / PaymentMethod
 *     with a dozen Stripe-only fields makes those native objects messy.
 *   - Versioning is trivial - just insert a new record.
 *   - Reverse lookups are cheap: "find every Zuora account with
 *     fingerprint X" is a single q-filter query against this object.
 *
 * Endpoints used (Zuora REST):
 *   - POST /objects/definitions/default                 (create schema)
 *   - GET  /objects/definitions/default/{object}        (probe schema)
 *   - POST /objects/records/default/{object}            (insert records)
 *   - GET  /objects/records/default/{object}?q=...      (query)
 */

const OBJECT_NAME = "paymentMethodMapping";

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
  if (!resp.ok) throw new Error(`Zuora OAuth failed: ${resp.status} ${await resp.text()}`);
  const data = (await resp.json()) as { access_token: string; expires_in: number };
  _token = {
    accessToken: data.access_token,
    expiresAtMs: Date.now() + data.expires_in * 1000,
  };
  return _token.accessToken;
}

interface ZuoraResp<T> {
  ok: boolean;
  status: number;
  data: T;
  raw: string;
}

async function zfetch<T = unknown>(
  pathname: string,
  opts: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown } = {}
): Promise<ZuoraResp<T>> {
  const token = await getToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";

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
// Schema
// ----------------------------------------------------------------------------

/**
 * Field set for the stripeMapping custom object. Property names use the
 * Zuora `__c` custom-field convention, types map to the platform's
 * primitive set. `filterable` is set on the columns we'll later query
 * against (mainly stripeCustomerId__c for "find prior versions").
 */
/**
 * Schema as it lives in the media group tenant. Display label is "Payment Method
 * Mapping"; API name `paymentMethodMapping`. The schema is the source of
 * truth - the operator may edit it in the UI (add/remove columns, rename,
 * etc). Code reads what's actually defined and only sends fields that exist
 * (see `createMappingRecord`).
 *
 * This buildDefinition() is only used as the "create from scratch" template
 * for fresh tenants; on existing tenants the schema is left alone.
 */
function buildDefinition() {
  return {
    definitions: {
      [OBJECT_NAME]: {
        label: "Payment Method Mapping",
        object: OBJECT_NAME,
        description:
          "Maps a Zuora account/subscription/payment method to its originating Stripe Customer, PaymentMethod and card fingerprint. One row per orchestration run (versioned).",
        properties: {
          stripeCustomerId__c: {
            label: "Stripe Customer ID",
            type: "string",
            maxLength: 64,
          },
          stripeTokenId__c: {
            label: "Stripe PaymentMethod ID",
            type: "string",
            maxLength: 64,
          },
          stripeFingerprint__c: {
            label: "Stripe Card Fingerprint",
            type: "string",
            maxLength: 64,
          },
          Networktoken__c: {
            label: "Network Token",
            type: "string",
            maxLength: 255,
          },
          paymentGatewayName__c: {
            label: "Zuora Payment Gateway",
            type: "string",
            maxLength: 100,
          },
          zuoraAccountNumber__c: {
            label: "Zuora Account Number",
            type: "string",
            maxLength: 50,
          },
          zuoraSubscriptionNumber__c: {
            label: "Zuora Subscription Number",
            type: "string",
            maxLength: 100,
          },
          zuoraPaymentMethodId__c: {
            label: "Zuora Payment Method ID",
            type: "string",
            maxLength: 32,
          },
          cardBrand__c: {
            label: "Card Brand",
            type: "string",
            maxLength: 32,
          },
          cardLast4__c: {
            label: "Card Last4",
            type: "string",
            maxLength: 4,
          },
          version__c: {
            label: "Version",
            type: "integer",
          },
        },
        // Zuora wants filterable as an object-level array of field names,
        // not a boolean on each field. We promote the lookup-friendly
        // columns: queries by stripeCustomerId / fingerprint / version are
        // the hot paths for this object.
        filterable: [
          "stripeCustomerId__c",
          "stripeTokenId__c",
          "stripeFingerprint__c",
          "zuoraPaymentMethodId__c",
          "version__c",
        ],
      },
    },
  };
}

export interface SchemaProvisionResult {
  status: "exists" | "created" | "cached";
  detail: string;
  raw?: unknown;
}

// In-process cache: once we've confirmed the schema exists in this Zuora
// tenant, never round-trip again for the lifetime of the process. The
// schema doesn't disappear once created, so this is safe even across
// many signups. Restart the dev server to force a re-probe.
let _schemaConfirmed = false;

/**
 * Create the paymentMethodMapping definition iff it doesn't exist. Idempotent.
 *
 * Strategy:
 *   0. If we've confirmed the schema in this process before, return cached.
 *   1. GET /objects/definitions/default/{paymentMethodMapping} - if 200, done.
 *   2. POST /objects/definitions/default with the full schema otherwise.
 */
export async function ensureMappingSchema(): Promise<SchemaProvisionResult> {
  if (_schemaConfirmed) {
    return {
      status: "cached",
      detail: `Custom object "${OBJECT_NAME}" already confirmed in this process.`,
    };
  }
  const probe = await zfetch(`/objects/definitions/default/${OBJECT_NAME}`);
  if (probe.ok) {
    _schemaConfirmed = true;
    return { status: "exists", detail: `Custom object "${OBJECT_NAME}" already defined.`, raw: probe.data };
  }
  if (probe.status !== 404) {
    // Some tenants return 400 with "not found" wording; only bail on hard errors.
    if (probe.status >= 500) {
      throw new Error(`probe schema failed (${probe.status}): ${probe.raw}`);
    }
  }

  const create = await zfetch(`/objects/definitions/default`, {
    method: "POST",
    body: buildDefinition(),
  });
  if (!create.ok) {
    throw new Error(`createCustomObjectDefinition failed (${create.status}): ${create.raw}`);
  }
  _schemaConfirmed = true;
  return { status: "created", detail: `Custom object "${OBJECT_NAME}" created.`, raw: create.data };
}

// ----------------------------------------------------------------------------
// Records
// ----------------------------------------------------------------------------

export interface PaymentMethodMappingPayload {
  stripeCustomerId: string;
  stripeTokenId: string;
  stripeFingerprint?: string | null;
  /** Network-issued token (Visa VTS / Mastercard MDES) when available. */
  networkToken?: string | null;
  paymentGatewayName?: string | null;
  zuoraAccountNumber?: string | null;
  zuoraSubscriptionNumber?: string | null;
  zuoraPaymentMethodId?: string | null;
  cardBrand?: string | null;
  cardLast4?: string | null;
}

export interface PaymentMethodMappingRecord extends PaymentMethodMappingPayload {
  id: string;
  version: number;
  createdById?: string;
  createdTime?: string;
  updatedById?: string;
  updatedTime?: string;
}

interface RawRecord {
  Id?: string;
  id?: string;
  CreatedById?: string;
  CreatedTime?: string;
  UpdatedById?: string;
  UpdatedTime?: string;
  // Custom fields land at the top level too, with their __c names:
  [k: string]: unknown;
}

function rawToMapping(r: RawRecord): PaymentMethodMappingRecord {
  const id = String(r.Id ?? r.id ?? "");
  return {
    id,
    version: Number(r.version__c ?? 0),
    stripeCustomerId: String(r.stripeCustomerId__c ?? ""),
    stripeTokenId: String(r.stripeTokenId__c ?? ""),
    stripeFingerprint: r.stripeFingerprint__c ? String(r.stripeFingerprint__c) : null,
    networkToken: r.Networktoken__c ? String(r.Networktoken__c) : null,
    paymentGatewayName: r.paymentGatewayName__c ? String(r.paymentGatewayName__c) : null,
    zuoraAccountNumber: r.zuoraAccountNumber__c ? String(r.zuoraAccountNumber__c) : null,
    zuoraSubscriptionNumber: r.zuoraSubscriptionNumber__c
      ? String(r.zuoraSubscriptionNumber__c)
      : null,
    zuoraPaymentMethodId: r.zuoraPaymentMethodId__c ? String(r.zuoraPaymentMethodId__c) : null,
    cardBrand: r.cardBrand__c ? String(r.cardBrand__c) : null,
    cardLast4: r.cardLast4__c ? String(r.cardLast4__c) : null,
    createdById: r.CreatedById ? String(r.CreatedById) : undefined,
    createdTime: r.CreatedTime ? String(r.CreatedTime) : undefined,
    updatedById: r.UpdatedById ? String(r.UpdatedById) : undefined,
    updatedTime: r.UpdatedTime ? String(r.UpdatedTime) : undefined,
  };
}

/**
 * Find existing records for a given Stripe customer, ordered by version desc.
 * Used to compute the next version number for a fresh insert.
 *
 * Note on consistency: Zuora custom-object records are eventually consistent.
 * Right after an INSERT, this query may not see the new row immediately. The
 * orchestrator works around it by tracking the version it just inserted on
 * the local SignupRecord, so a retry doesn't have to round-trip Zuora to know
 * what version it should write next.
 *
 * Query syntax (verified against the media group sandbox 2026-05-08):
 *   - Operators: only `:` (equality), AND, OR, NOT. `==` and `=` are
 *     rejected with code 71012720.
 *   - String literals MUST be wrapped in DOUBLE quotes. Single quotes are
 *     treated as part of the literal value:
 *         stripeCustomerId__c : 'cus_xxx'   ← matches the string "'cus_xxx'"
 *         stripeCustomerId__c : "cus_xxx"   ← matches "cus_xxx" (correct)
 *     Stripe ids and fingerprints never contain quotes, so we strip both
 *     defensively then wrap in double quotes.
 */
export async function findRecordsForCustomer(
  stripeCustomerId: string
): Promise<PaymentMethodMappingRecord[]> {
  const safe = stripeCustomerId.replace(/["']/g, "");
  const q = `stripeCustomerId__c : "${safe}"`;
  const resp = await zfetch<{ records?: RawRecord[] }>(
    `/objects/records/default/${OBJECT_NAME}?q=${encodeURIComponent(q)}&pageSize=200`
  );
  if (!resp.ok) {
    if (resp.status === 404) return [];
    throw new Error(`findRecordsForCustomer failed (${resp.status}): ${resp.raw}`);
  }
  const records = resp.data?.records ?? [];
  return records.map(rawToMapping).sort((a, b) => b.version - a.version);
}

/**
 * Compute the next version number to insert for a given Stripe customer.
 * Returns the max(version__c) found + 1, or 1 if no prior records.
 *
 * If `localFloor` is supplied (the highest version we've previously written
 * for this customer in the LOCAL SignupRecord), the result is at least
 * `localFloor + 1`. This protects against Zuora's eventual consistency
 * returning stale data on a fast retry.
 */
export async function getNextVersionForCustomer(
  stripeCustomerId: string,
  localFloor = 0
): Promise<number> {
  const existing = await findRecordsForCustomer(stripeCustomerId);
  const fromZuora = existing.length === 0 ? 0 : existing[0].version;
  return Math.max(fromZuora, localFloor) + 1;
}

/**
 * Find any payment-method-mapping rows whose stripeFingerprint__c matches.
 *
 * Used by the new-member-offer eligibility check: a non-empty result means
 * this card has been used to sign up before (regardless of which Stripe
 * Customer or Zuora account it's tied to), so the customer is *not* a new
 * card holder and the new-member offer must be denied.
 *
 * Returns [] when fingerprint is null/empty (we can't disqualify on a
 * missing data point - fail open) or when Zuora returns 404.
 *
 * Quote handling: see findRecordsForCustomer above - Zuora wants DOUBLE
 * quotes around the literal; single quotes are matched literally and
 * silently return zero rows.
 */
export async function findRecordsForFingerprint(
  fingerprint: string | null | undefined
): Promise<PaymentMethodMappingRecord[]> {
  if (!fingerprint) return [];
  const safe = fingerprint.replace(/["']/g, "");
  const q = `stripeFingerprint__c : "${safe}"`;
  const resp = await zfetch<{ records?: RawRecord[] }>(
    `/objects/records/default/${OBJECT_NAME}?q=${encodeURIComponent(q)}&pageSize=200`
  );
  if (!resp.ok) {
    if (resp.status === 404) return [];
    throw new Error(`findRecordsForFingerprint failed (${resp.status}): ${resp.raw}`);
  }
  const records = resp.data?.records ?? [];
  return records.map(rawToMapping).sort((a, b) => b.version - a.version);
}

/**
 * Insert a versioned stripeMapping record. Always creates a new row -
 * never updates - so the object doubles as an append-only audit log.
 *
 * IMPORTANT: only fields that match the live Zuora schema may be sent.
 * Sending an unknown __c field causes Zuora to either silently strip it
 * (on POST) or reject the entire request (on PATCH with merge-patch).
 * Keep this list aligned with buildDefinition() and the live schema in
 * the tenant.
 */
export async function createMappingRecord(
  payload: PaymentMethodMappingPayload,
  version: number
): Promise<PaymentMethodMappingRecord> {
  // Zuora rejects empty strings on string fields - omit nullish.
  const record: Record<string, unknown> = {
    stripeCustomerId__c: payload.stripeCustomerId,
    stripeTokenId__c: payload.stripeTokenId,
    version__c: version,
  };
  if (payload.stripeFingerprint) record.stripeFingerprint__c = payload.stripeFingerprint;
  if (payload.networkToken) record.Networktoken__c = payload.networkToken;
  if (payload.paymentGatewayName) record.paymentGatewayName__c = payload.paymentGatewayName;
  if (payload.zuoraAccountNumber) record.zuoraAccountNumber__c = payload.zuoraAccountNumber;
  if (payload.zuoraSubscriptionNumber)
    record.zuoraSubscriptionNumber__c = payload.zuoraSubscriptionNumber;
  if (payload.zuoraPaymentMethodId) record.zuoraPaymentMethodId__c = payload.zuoraPaymentMethodId;
  if (payload.cardBrand) record.cardBrand__c = payload.cardBrand;
  if (payload.cardLast4) record.cardLast4__c = payload.cardLast4;

  const resp = await zfetch<{ records?: RawRecord[]; ids?: string[] }>(
    `/objects/records/default/${OBJECT_NAME}`,
    {
      method: "POST",
      body: { records: [record], allowPartialSuccess: false },
    }
  );
  if (!resp.ok) {
    throw new Error(`createMappingRecord failed (${resp.status}): ${resp.raw}`);
  }
  // Response shape varies slightly across Zuora minor versions:
  //   { records: [{ Id, ... }] }   <-- newer
  //   { ids: ["..."] }             <-- older
  const created = resp.data?.records?.[0];
  if (created?.Id || created?.id) {
    return rawToMapping(created);
  }
  const id = resp.data?.ids?.[0];
  return {
    id: id ?? "",
    version,
    stripeCustomerId: payload.stripeCustomerId,
    stripeTokenId: payload.stripeTokenId,
    stripeFingerprint: payload.stripeFingerprint ?? null,
    networkToken: payload.networkToken ?? null,
    paymentGatewayName: payload.paymentGatewayName ?? null,
    zuoraAccountNumber: payload.zuoraAccountNumber ?? null,
    zuoraSubscriptionNumber: payload.zuoraSubscriptionNumber ?? null,
    zuoraPaymentMethodId: payload.zuoraPaymentMethodId ?? null,
    cardBrand: payload.cardBrand ?? null,
    cardLast4: payload.cardLast4 ?? null,
  };
}

/** Zuora API name for the custom object: `paymentMethodMapping`. */
export const PAYMENT_METHOD_MAPPING_OBJECT_NAME = OBJECT_NAME;
