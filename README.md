# StreamCo x Zuora migration POC

A working proof-of-concept that demonstrates how **StreamCo** (currently on Stripe
Billing) can keep its Stripe-hosted checkout experience while **Zuora**
(the media group's existing billing platform) absorbs the subscription and invoicing
lifecycle.

The app is a Next.js + TypeScript site built to look and feel like StreamCo, with
a full Stripe → Zuora handoff orchestrated by a backend service.

## TL;DR

- **Stripe** is used for one thing only: a `mode=setup` Checkout Session that
  collects and validates a payment method. **No Stripe subscription is ever
  created in the primary flow.**
- **Zuora** owns the billing relationship: account, payment method, and
  subscription/order are created in the Zuora sandbox tenant via REST.
- The Stripe webhook (`checkout.session.completed`) triggers the orchestrator
  that does the Zuora work end-to-end and is safe to retry.
- **The Stripe card fingerprint is the canonical identity for "this card."**
  Every successful capture writes the fingerprint into a Zuora custom field
  (`Fingerprint__c` on the Payment Method) and into a versioned
  `paymentMethodMapping` custom object. That mapping drives the
  **new-member-offer eligibility gate** — first card holders get a 7-day
  free trial of StreamCo Premium, returning cards are upsold to a regular plan
  (or politely declined) without ever being charged.

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[StreamCo-style UI]
  end

  subgraph Next.js [Next.js app]
    Page["/ + /checkout"]
    API1["/api/checkout/create-session"]
    API2["/api/stripe/webhook"]
    API3["/api/signup/:id"]
    Orch[signupOrchestrator]
    Store[(JSON store data/signups.json)]
  end

  subgraph Stripe
    Cust[Stripe Customer]
    CO[Checkout Session mode=setup]
    SI[SetupIntent + PaymentMethod]
  end

  subgraph Zuora [Zuora - billing platform]
    ZAcc[Account]
    ZPM[Payment Method - reference]
    ZSub[Subscription / Order]
  end

  UI -->|email + plan| API1 --> Cust --> CO --> UI
  UI -->|hosted checkout| CO --> SI
  CO -.checkout.session.completed.-> API2 --> Orch
  Orch --> Store
  Orch --> ZAcc --> ZPM --> ZSub
  UI -->|polls| API3 --> Store

  classDef stripe fill:#635bff,stroke:#3f3aaf,color:white
  classDef zuora fill:#e0103a,stroke:#9a0c2b,color:white
  class Cust,CO,SI stripe
  class ZAcc,ZPM,ZSub zuora
```

## Primary flow (setup-mode Checkout)

```mermaid
sequenceDiagram
  participant U as Customer
  participant App as StreamCo POC (Next.js)
  participant S as Stripe
  participant Z as Zuora (billing platform)

  U->>App: Enter email, choose plan, optional Sport
  U->>App: Click "Start watching now"
  App->>S: customers.list / create (idempotent on email)
  App->>S: checkout.sessions.create(mode=setup)
  App-->>U: Redirect to Stripe-hosted Checkout
  U->>S: Submit card via Stripe UI
  S-->>U: Redirect to /success?session_id=cs_...

  S-->>App: webhook checkout.session.completed
  App->>S: GET /v1/checkout/sessions/{id}<br/>(expand=setup_intent.payment_method)
  S-->>App: session + payment_method
  Note over App,S: extractPaymentMethod() pulls<br/>pm.card.fingerprint (stable card hash),<br/>pm.card.network_token.used,<br/>brand / last4 / exp / billing details

  App->>Z: POST /v1/accounts (autoPay=false)
  App->>Z: POST /v1/payment-methods<br/>(CreditCardReferenceTransaction:<br/>tokenId=pm_..., secondTokenId=cus_...)
  App->>Z: PUT /v1/accounts/{id}<br/>(defaultPaymentMethodId, autoPay stays false)
  App->>Z: PUT /v1/payment-methods/{id}<br/>(Fingerprint__c = pm.card.fingerprint)
  App->>Z: POST /v1/orders<br/>(CreateSubscription with StreamCo rate plans;<br/>billAndCollect deferred for newMember offer)

  opt selectedPlan === "newMember"
    App->>Z: GET /objects/records/.../paymentMethodMapping<br/>WHERE stripeFingerprint__c = pm.card.fingerprint
    Note over App,Z: 0 matches → eligible, trial activated<br/>1+ matches → halt, show upsell modal on /success
  end

  App->>Z: invoice resolution + bill+collect (when invoice amount > 0)
  App->>Z: POST /objects/records/.../paymentMethodMapping<br/>(version__c=N+1, stripeFingerprint__c, Stripe ids,<br/>Zuora account/sub/PM ids, network_token, brand/last4)
  App-->>U: /success flips to "You're all set"<br/>once invoice is committed (eligibility passed<br/>or fallback chosen)
```

## Payment-Link flow (optional acquisition path)

```mermaid
sequenceDiagram
  participant U as Customer
  participant App as StreamCo POC
  participant S as Stripe
  participant Z as Zuora

  U->>App: /payment-link, choose plan + sport
  App->>S: paymentLinks.create (one-time prices ONLY)
  Note over App,S: Validates each Price.recurring is null<br/>to forbid Stripe Billing subscriptions.
  App-->>U: Redirect to https://buy.stripe.com/...
  U->>S: Pay via Payment Link
  S-->>App: webhook checkout.session.completed
  App->>Z: same orchestrator as primary flow
  App-->>U: /success page reveals handoff
```

---

## What this POC proves

1. **StreamCo keeps the Stripe checkout experience.** The hosted Checkout Session
   (or Payment Link) is unchanged from a UX perspective.
2. **Zuora creates the billing account and owns subscription lifecycle.** The
   orchestrator hands off to Zuora immediately after Stripe captures the
   payment method.
3. **Stripe Billing is not used in the new target state.** The setup-mode
   session does not create a Stripe subscription. The Payment Link mode
   refuses any recurring Stripe Price.
4. **The media group can consolidate StreamCo billing into the existing Zuora tenant.** All
   StreamCo-branded products and rate plans already live in Zuora.
5. **Card identity travels with the customer.** Stripe's `pm.card.fingerprint`
   is captured at PM-create time and persisted into Zuora in two places (a
   custom field on the Payment Method, and a versioned record in a custom
   object). Promotional eligibility, fraud signals, and audit trails all
   key off the same identifier.

---

## Fingerprint-driven new-member eligibility

The headline feature added to this POC: **Stripe's stable card fingerprint
flows into Zuora as a first-class identifier**, and a custom object uses
it to enforce promotional eligibility on a per-card basis.

### What gets written to Zuora

For every signup, the orchestrator writes the Stripe card fingerprint
(`pm.card.fingerprint` — a stable hash of the underlying card number that
survives across Stripe customers) into Zuora in **two** places:

| Location | API name | Purpose |
| --- | --- | --- |
| Payment Method custom field | `Fingerprint__c` | Operational lookup. Search any Zuora PaymentMethod by Stripe fingerprint for fraud / dispute / dedup work. |
| `paymentMethodMapping` custom object | `stripeFingerprint__c` (+ versioned record per signup) | Append-only audit log + the source-of-truth for new-member-offer eligibility. |

The custom object also captures the Stripe customer id, Stripe payment
method id, Stripe `network_token.used` flag, card brand/last4, and the
matching Zuora account/subscription/payment-method ids — so any StreamCo
support ticket can pivot from a Stripe charge straight to the Zuora
records that own it (and vice versa).

### How eligibility works

```mermaid
flowchart TD
  Capture[Stripe captures PM<br/>pm.card.fingerprint extracted]
  PM[Zuora PaymentMethod created<br/>Fingerprint__c written]
  Sub[Zuora subscription created<br/>billAndCollect=false for newMember]
  Q{Query paymentMethodMapping<br/>WHERE stripeFingerprint__c == fingerprint}
  Eligible[Eligible: new card<br/>→ trial activated<br/>→ &quot;You&apos;re all set&quot;]
  NotEligible[Not eligible<br/>fingerprint already used]
  Modal[Show upsell modal on /success<br/>&quot;Sorry, that offer is for new card holders&quot;]
  Fallback[Customer accepts alternative<br/>→ modify-order: RemoveProduct + AddProduct<br/>→ Subscription Notes: &quot;new member upsell&quot;<br/>→ bill the chosen plan]
  Decline[Customer declines<br/>→ cancel subscription<br/>→ STILL write paymentMethodMapping<br/>so the fingerprint is burned]
  Map[Insert versioned paymentMethodMapping record<br/>fingerprint + ids + version__c=N+1]
  Done[Status: complete]

  Capture --> PM --> Sub --> Q
  Q -->|no match| Eligible --> Map --> Done
  Q -->|match found| NotEligible --> Modal
  Modal -->|fallback| Fallback --> Map --> Done
  Modal -->|decline| Decline --> Map --> Done
```

The eligibility check is the orchestrator's **Step 4.5** — it runs
between subscription creation and billing. If the fingerprint matches any
prior `paymentMethodMapping` record the orchestrator halts (status
`awaiting_eligibility_decision`) and waits for the customer to make a
choice via the modal on `/success`.

### Why both fields, not just one?

- **`Fingerprint__c` on PaymentMethod** is the place a support agent looks
  when they have a Zuora account in front of them and want to find every
  card that ever paid for that customer. It's the operational
  fingerprint-by-account lookup.
- **`paymentMethodMapping` custom object** is the cross-account
  fingerprint index. The same card on a brand-new email creates a brand-new
  Zuora account, but the fingerprint will already exist in the mapping
  table — that's how the eligibility gate catches a returning card holder
  before any charge is taken.

The mapping object is **append-only** — every orchestration run inserts
a new row with `version__c = N+1`. Even the decline path writes a row
(with no payment) so the fingerprint is "burned" the moment a card is
seen, regardless of whether the customer goes on to subscribe.

### What "burning" the fingerprint protects against

| Attack | Defence |
| --- | --- |
| Sign up for trial → cancel inside 7 days → sign up again on a fresh email | Same fingerprint hits the mapping table on attempt 2 → upsold to a paid plan or declined. |
| Sign up for trial → decline on the upsell modal → try the same card again on yet another email | Decline path also writes a mapping row, so attempt 3 still sees the fingerprint and the offer is gated. |
| Use a different Stripe customer (e.g. fresh Apple Pay session) with the same underlying card | Stripe still surfaces the same fingerprint across customers; the mapping table is not Stripe-customer-scoped. |

### Testing the gate locally

1. Run a signup with the trial offer using `4242 4242 4242 4242`. After
   completion, open `/admin` and confirm a `paymentMethodMapping` record
   was inserted with the card's fingerprint.
2. Sign up again with a different email but the **same card number**.
   You'll see the upsell modal pop on `/success` with the plan ladder.
3. Click "No thanks" — the subscription is cancelled, no payment is taken,
   but a new `paymentMethodMapping` row is still written.
4. Sign up a third time with the same card. The modal appears again, this
   time with two prior matches in the eligibility panel.

To "reset" eligibility for a card during demos, delete the matching
records from the `paymentMethodMapping` custom object via the Zuora UI
(Customer Center → Custom Objects).

---

## Quick start

```bash
cd stream-zuora-poc
cp .env.example .env.local
# Edit .env.local: paste real Stripe TEST keys for NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
# STRIPE_SECRET_KEY, and STRIPE_WEBHOOK_SECRET (after running `stripe listen`).
npm install
npm run dev
```

Then in another terminal:

```bash
stripe login
stripe listen --forward-to localhost:3000/api/stripe/webhook
# copy the printed whsec_... into STRIPE_WEBHOOK_SECRET in .env.local
# restart `npm run dev` to pick up the new env var
```

Open http://localhost:3000 and run a test signup with Stripe test card
`4242 4242 4242 4242`. The success page polls `/api/signup/:id` until the
Zuora orchestration completes.

The admin / readiness panel is at http://localhost:3000/admin and live
updates every 4 seconds.

---

## Environment variables

| Var | Purpose |
| --- | --- |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Stripe publishable key (test mode). |
| `STRIPE_SECRET_KEY` | Stripe secret key (test mode). |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...` from `stripe listen`. |
| `APP_BASE_URL` | Base URL the app builds redirects against. Default `http://localhost:3000`. |
| `ZUORA_BASE_URL` | Zuora REST base. Defaults to `https://rest.test.zuora.com` (Zuora sandbox). |
| `ZUORA_CLIENT_ID` / `ZUORA_CLIENT_SECRET` | OAuth client_credentials for your Zuora tenant. |
| `ZUORA_STRIPE_GATEWAY_NAME` | Optional override - exact name of the Stripe gateway in Zuora. Leave blank to auto-resolve. |
| `ZUORA_STRIPE_GATEWAY_ID` | Optional override - gateway ID. |
| `ZUORA_STREAMCO_BASIC_RATE_PLAN_ID` | StreamCo Basic productRatePlanId. |
| `ZUORA_STREAMCO_STANDARD_RATE_PLAN_ID` | StreamCo Standard productRatePlanId. |
| `ZUORA_STREAMCO_PREMIUM_RATE_PLAN_ID` | StreamCo Premium productRatePlanId. |
| `ZUORA_STREAMCO_SPORT_ADDON_RATE_PLAN_ID` | StreamCo Sport monthly productRatePlanId. |
| `ZUORA_STREAMCO_NEW_MEMBER_RATE_PLAN_ID` | "StreamCo Premium - 7 day free trial" productRatePlanId. Powers the new-member offer hero on `/checkout`. |
| `BILL_ON_SIGNUP` | When `true`, the orchestrator runs billing + collection immediately after subscription creation (real charge fires). When `false`, the order is created with billing deferred so demos are repeatable without polluting the tenant. New-member trial signups always defer until eligibility passes. Default `true`. |
| `STRIPE_PRICE_STREAMCO_*` | Optional Stripe Price IDs (one-time only) for the Payment Link demo mode. |

All Zuora values are left blank in `.env.example` - fill them in with the
productRatePlanIds from your own Zuora product catalog (a streaming product
with Basic / Standard / Premium tiers, plus a Sport add-on product).

---

## Stripe webhook setup

```bash
# 1. Forward Stripe events to your local app
stripe listen --forward-to localhost:3000/api/stripe/webhook

# Output includes:
#   > Ready! You are using Stripe API Version [...]
#   > Your webhook signing secret is whsec_xxx (^C to quit)

# 2. Paste whsec_xxx into STRIPE_WEBHOOK_SECRET in .env.local and restart `npm run dev`.

# 3. Trigger a test event after running a real signup:
stripe trigger checkout.session.completed
```

Required webhook events: **`checkout.session.completed`** (only).

You can also use `stripe trigger` to replay any past event by id:

```bash
stripe events resend evt_xxx
```

---

## Zuora tenant assumptions

The POC expects a Zuora tenant (sandbox shown, `rest.test.zuora.com`) with a
streaming product catalog. The catalog used during development looked like:

- A streaming product with rate plans for Basic / Standard / Premium tiers.
- A Sport add-on product with a monthly rate plan.
- A "Premium - 7 day free trial" rate plan (trial charge + recurring Premium fee).
- Currency: AUD, GST-inclusive (TaxMode `TaxInclusive`).
- A Stripe v2 payment gateway configured in Zuora. If the tenant's gateway is
  wired to a different Stripe account than your API keys, the orchestrator
  falls back to charging Stripe directly and recording the result back to
  Zuora as an external payment (surfaced as a notice in the UI / admin panel).

When a real Stripe v2 gateway is configured in Zuora, set:

```
ZUORA_STRIPE_GATEWAY_NAME=Stripe v2 Gateway
```

and the orchestrator will switch to creating a true `CreditCardReferenceTransaction`
payment method that the gateway can charge.

---

## Demo script (for a customer conversation)

> *Open http://localhost:3000.*
>
> "This is the StreamCo signup experience. Same dark UI, same plan selection,
> same Sport add-on. Nothing's changed for the customer."
>
> *Pick Standard + Sport, enter email, click Start watching now.*
>
> "We're sending the customer to Stripe-hosted Checkout in **setup mode**,
> which means Stripe captures and validates the payment method but does NOT
> create a subscription or charge anything. Stripe Billing is now out of the
> picture for the recurring relationship."
>
> *Pay with `4242 4242 4242 4242`.*
>
> "Stripe redirects back to our success page. In the background, the Stripe
> webhook fires, our orchestrator retrieves the SetupIntent, and pushes
> everything into Zuora: a new account in the Zuora tenant, a payment method
> that references the Stripe customer + payment method tokens, and a
> subscription against the real StreamCo rate plans."
>
> *Show the success page, point at the IDs.*
>
> "Stripe Customer ID, Stripe Payment Method ID — these are the only Stripe
> objects we keep. Below them: Zuora Account ID, Account Number, Payment
> Method ID, Subscription, Order. Status: 'Billing relationship now owned
> by Zuora.' That's the architectural promise."
>
> *Open /admin.*
>
> "Operations team has full visibility — readiness checks for both Stripe
> and Zuora, gateway resolution status, every signup in the system with
> its full orchestration log. We can re-run any signup from here without
> touching production data."

---

## Known risks & limitations

1. **Stripe → Zuora gateway alignment.** Zuora's Stripe v2 gateway accepts
   `tokenId` (Stripe `pm_`) and `secondTokenId` (Stripe `cus_`) on a
   `CreditCardReferenceTransaction` payment method, but the gateway must
   be wired to the **same** Stripe account the API keys belong to. If the
   tenant's gateway points at a different Stripe account, the orchestrator
   falls back to charging Stripe directly and recording the result back as
   an external payment in Zuora — the books still balance, but the
   canonical "Zuora collects via gateway" path doesn't fire. **Confirm
   gateway/API-key alignment before production.**
2. **Persistence is a JSON file** at `data/signups.json`. Replace with
   Postgres / DynamoDB / Aurora before running anything resembling
   production traffic.
3. **Fingerprint coverage.** Stripe only exposes `pm.card.fingerprint` for
   card-based payment methods. Apple Pay / Google Pay reuse the underlying
   card fingerprint (good), but bank-debit / BNPL methods would have no
   fingerprint and the new-member-offer gate would fall open. Production
   wiring needs an explicit policy (e.g. cards-only for the trial, or a
   different identity hash for non-card methods).
4. **Eligibility query consistency.** The mapping object query relies on
   Zuora's eventually-consistent custom-object index. The orchestrator
   defends against this for `version__c` (combines a local floor with the
   Zuora result) but the eligibility lookup itself is best-effort. A
   pathological case — two signups with the same fingerprint within ~1s
   of each other — could let both through. Production should add a
   short read-after-write sleep or an authoritative cache.
5. **Plan changes / cancellations** beyond the upsell-modal flow are out
   of scope. Once Zuora owns the subscription, StreamCo's existing
   self-service flows would re-point at Zuora APIs.
6. **Custom object schema is provisioned in-app.** `ensureMappingSchema()`
   creates the `paymentMethodMapping` object on first run if it doesn't
   exist. In production this should be managed via Zuora's deployment
   templates so the schema lives alongside other tenant config.

---

## Troubleshooting

**"Invalid API Key" on /admin**
Your `STRIPE_SECRET_KEY` is the placeholder. Paste a real test key into
`.env.local` and restart `npm run dev`.

**"signature verification failed" in webhook logs**
Your `STRIPE_WEBHOOK_SECRET` doesn't match what `stripe listen` printed.
Copy the latest `whsec_...` and restart the dev server.

**Webhook never fires**
Make sure `stripe listen --forward-to localhost:3000/api/stripe/webhook`
is running in a separate terminal. Without it, Stripe has nowhere to send
the event in local development.

**Success page sits on "waiting"**
Check the `npm run dev` log. The orchestrator prints every step.
The most common cause is a Zuora API failure - look for `Zuora ... failed`
lines and check the Zuora API status page or the tenant's payment gateway
config.

**Zuora gateway warning appears yellow even though Stripe is configured**
Set `ZUORA_STRIPE_GATEWAY_NAME` to the **exact** name of the Stripe gateway
as it appears in `GET /v1/paymentgateways` (case-sensitive).

**`/api/signups` returns 404**
The JSON store is created lazily on first signup. Run a single signup to
populate `data/signups.json`.

---

## File map

```
src/
  app/
    api/
      checkout/create-session/route.ts   POST creates Stripe customer + setup-mode session
      stripe/webhook/route.ts            POST receives + verifies Stripe webhooks
      signup/[id]/route.ts               GET signup record (by signup id or cs_ session id)
      signup/[id]/retry/route.ts         POST manually re-runs orchestrator
      signup/[id]/decision/route.ts      POST applies the new-member upsell-modal decision
      signups/route.ts                   GET list signups for admin panel
      admin/provision-schema/route.ts    POST/GET ensures the paymentMethodMapping schema exists
      payment-links/create/route.ts      POST + GET payment link demo
      health/route.ts                    GET env / Stripe / Zuora readiness
    page.tsx                             StreamCo-style homepage
    checkout/page.tsx                    Dedicated signup page (also cancel_url target)
    success/page.tsx, SuccessClient.tsx  Stripe -> Zuora handoff confirmation page
                                         (incl. eligibility upsell modal + welcome hero)
    admin/page.tsx, AdminClient.tsx      Admin / debug panel with live polling
    payment-link/page.tsx                Payment Link demo mode
    layout.tsx, globals.css              Shell + theme
  components/
    StreamCoHeader.tsx                       Top nav
    PocBanner.tsx                        POC mode banner
    SignupFlow.tsx                       Email + plan + sport + summary + CTA
                                         (incl. NEW_MEMBER_OFFER hero)
    PlanCard.tsx                         Plan selection card
  services/
    stripe.ts                            Stripe SDK wrapper (incl. fingerprint extraction)
    zuora.ts                             Zuora REST + OAuth + gateway resolver
                                         (incl. setPaymentMethodFingerprint,
                                          modifySubscriptionRatePlans, cancelSubscription)
    zuoraCustomObject.ts                 paymentMethodMapping schema + record CRUD
                                         (incl. fingerprint-keyed eligibility lookup)
    signupOrchestrator.ts                Idempotent Stripe -> Zuora handoff
                                         (incl. eligibility gate + decline/fallback paths)
    paymentLink.ts                       Stripe Payment Link helpers
  lib/
    config.ts                            Centralised env + StreamCo plan catalog + readiness
                                         (incl. NEW_MEMBER_OFFER definition)
    store.ts                             POC JSON-backed signup store
    types.ts                             SignupRecord + status enum
                                         (incl. eligibility statuses + mapping records)
    clsx.ts                              Tiny classnames helper
data/                                    (gitignored) JSON store
.env.example                             Template env vars (Stripe + Zuora) - no secrets committed
```
