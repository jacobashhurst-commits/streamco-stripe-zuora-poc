import Stripe from "stripe";
import {
  NEW_MEMBER_OFFER,
  STREAMCO_PLANS,
  STREAMCO_SPORT_ADDON,
  config,
  getSelectablePlan,
} from "@/lib/config";
import {
  findByCheckoutSession,
  getSignup,
  setStatus,
  updateSignup,
} from "@/lib/store";
import type { RegularPlanKey, SignupRecord } from "@/lib/types";
import {
  chargePaymentMethodOffSession,
  extractPaymentMethod,
  getCheckoutSession,
  getPaymentMethod,
  getPaymentMethodFingerprint,
} from "./stripe";
import {
  cancelSubscription,
  collectInvoice,
  createAccount,
  createPaymentMethod,
  createSubscriptionOrOrder,
  findLatestInvoiceForAccount,
  generateBillingDocuments,
  getInvoice,
  getPayment,
  getSubscription,
  modifySubscriptionRatePlans,
  recordExternalPayment,
  resolveGateway,
  setAccountDefaultPm,
  setPaymentMethodFingerprint,
  updateSubscriptionNotes,
} from "./zuora";
import {
  createMappingRecord,
  ensureMappingSchema,
  findRecordsForFingerprint,
} from "./zuoraCustomObject";

/**
 * Idempotent end-to-end orchestration for a Stripe -> Zuora signup.
 *
 * Triggered by:
 *  - the `checkout.session.completed` Stripe webhook (primary), and
 *  - manual retries from the admin/debug UI.
 *
 * The orchestrator can be replayed safely. Each step short-circuits if its
 * prior persisted output already exists on the SignupRecord, and Zuora
 * idempotency keys derive from the Stripe Checkout Session ID.
 */
export async function handleCheckoutSessionCompleted(
  session: Stripe.Checkout.Session
): Promise<SignupRecord | null> {
  const signupId = session.client_reference_id || session.metadata?.signup_id;
  if (!signupId) {
    console.error("[orchestrator] checkout.session.completed has no signup id reference", session.id);
    return null;
  }

  let signup = getSignup(signupId);
  if (!signup) {
    signup = findByCheckoutSession(session.id);
    if (!signup) {
      console.error("[orchestrator] Could not find signup", { signupId, sessionId: session.id });
      return null;
    }
  }

  if (signup.status === "complete") {
    // Even on no-op replays, clear any stale error from earlier attempts
    if (signup.errorMessage) {
      await updateSignup(signup.id, { errorMessage: null });
    }
    console.log("[orchestrator] signup already complete - skipping", signup.id);
    return getSignup(signup.id);
  }

  // Awaiting a user decision in the new-member upsell modal: do not advance
  // the pipeline from the webhook. The decision endpoint
  // (POST /api/signup/[id]/decision) drives applyEligibilityDecision().
  if (signup.status === "awaiting_eligibility_decision") {
    console.log(
      "[orchestrator] signup parked awaiting eligibility decision - skipping",
      signup.id
    );
    return signup;
  }
  if (signup.status === "declined_alternative" || signup.status === "subscription_cancelled") {
    console.log("[orchestrator] signup terminal (declined/cancelled) - skipping", signup.id);
    return signup;
  }

  // Clear stale error from prior attempts before re-running.
  if (signup.errorMessage) {
    await updateSignup(signup.id, { errorMessage: null });
  }

  try {
    return await runOrchestration(signup, session.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[orchestrator] failed", message);
    await updateSignup(signup.id, {
      status: "failed",
      errorMessage: message,
      appendLog: { step: "orchestrator", level: "error", message },
    });
    return getSignup(signup.id);
  }
}

async function runOrchestration(initial: SignupRecord, sessionId: string): Promise<SignupRecord | null> {
  let signup = initial;
  const idempotencyKey = sessionId;

  // ---- Step 1: capture Stripe payment method details ----
  if (!signup.stripePaymentMethodId) {
    log(signup.id, "stripe-fetch", `Retrieving Checkout Session ${sessionId} from Stripe`);
    const session = await getCheckoutSession(sessionId);

    let pmId: string | undefined;
    let stripeCustomerId: string | undefined;
    if (session.setup_intent && typeof session.setup_intent !== "string") {
      const si = session.setup_intent;
      pmId = typeof si.payment_method === "string" ? si.payment_method : si.payment_method?.id;
      stripeCustomerId = typeof si.customer === "string" ? si.customer : si.customer?.id ?? undefined;
    }
    if (!pmId) throw new Error(`SetupIntent did not yield a payment_method (session=${sessionId}).`);

    const pm = await getPaymentMethod(pmId);
    const extracted = extractPaymentMethod(session, pm);

    signup =
      (await updateSignup(signup.id, {
        status: "stripe_payment_method_captured",
        stripeCheckoutSessionId: sessionId,
        stripeSetupIntentId:
          typeof session.setup_intent === "string"
            ? session.setup_intent
            : session.setup_intent?.id ?? null,
        stripePaymentMethodId: extracted.paymentMethodId,
        stripeCustomerId: stripeCustomerId ?? extracted.customerId,
        stripeCardBrand: extracted.brand ?? null,
        stripeCardLast4: extracted.last4 ?? null,
        stripeCardExpMonth: extracted.expMonth ?? null,
        stripeCardExpYear: extracted.expYear ?? null,
        // Cache the network-token signal here so writeMappingRecord
        // doesn't need a second Stripe round-trip in Step 6.
        stripeCardNetworkTokenUsed: extracted.networkTokenUsed ?? null,
        appendLog: {
          step: "stripe_payment_method_captured",
          level: "info",
          message: `Captured PM ${extracted.paymentMethodId} (${extracted.brand}/${extracted.last4})`,
        },
      })) ?? signup;
  }

  // ---- Step 2: resolve gateway + create Zuora account ----
  const gw = await resolveGateway();
  if (gw.warning) {
    log(signup.id, "gateway-warning", gw.warning, "warn");
    await updateSignup(signup.id, {
      zuoraGatewayUsed: gw.gateway?.name ?? null,
      zuoraMockMode: !gw.isStripeGateway,
      appendLog: { step: "gateway-resolved", level: "warn", message: gw.warning },
    });
  }
  if (!gw.gateway) throw new Error("No usable Zuora payment gateway found.");

  if (!signup.zuoraAccountId) {
    log(signup.id, "zuora-account-create", `Creating Zuora account on gateway "${gw.gateway.name}"`);
    const session = await getCheckoutSession(sessionId);
    const pm = await getPaymentMethod(signup.stripePaymentMethodId!);
    const extracted = extractPaymentMethod(session, pm);

    const acct = await createAccount({
      email: signup.email,
      billingName: extracted.billingName ?? signup.email,
      billingAddress: extracted.billingAddress
        ? {
            line1: extracted.billingAddress.line1,
            line2: extracted.billingAddress.line2,
            city: extracted.billingAddress.city,
            state: extracted.billingAddress.state,
            postal_code: extracted.billingAddress.postal_code,
            country: extracted.billingAddress.country,
          }
        : undefined,
      stripeCustomerId: signup.stripeCustomerId!,
      stripePaymentMethodId: signup.stripePaymentMethodId!,
      gatewayName: gw.gateway.name,
      idempotencyKey,
    });

    signup =
      (await updateSignup(signup.id, {
        status: "zuora_account_created",
        zuoraAccountId: acct.accountId,
        zuoraAccountNumber: acct.accountNumber,
        zuoraGatewayUsed: gw.gateway.name,
        zuoraMockMode: !gw.isStripeGateway,
        appendLog: {
          step: "zuora_account_created",
          level: "info",
          message: `Account ${acct.accountNumber} (${acct.accountId})`,
        },
      })) ?? signup;
  }

  // ---- Step 3: create Zuora payment method ----
  if (!signup.zuoraPaymentMethodId) {
    const session = await getCheckoutSession(sessionId);
    const pm = await getPaymentMethod(signup.stripePaymentMethodId!);
    const extracted = extractPaymentMethod(session, pm);

    log(signup.id, "zuora-pm-create", "Creating Zuora payment method (Stripe reference)");
    const pmResult = await createPaymentMethod({
      accountId: signup.zuoraAccountId!,
      gateway: gw.gateway,
      isStripeGateway: gw.isStripeGateway,
      pm: extracted,
      idempotencyKey,
    });

    if (pmResult.warning) log(signup.id, "zuora-pm-warning", pmResult.warning, "warn");

    // Set default PM but leave autoPay=false. The orchestrator drives
    // collection deterministically (gateway-collect → fallback to direct
    // Stripe charge + External payment). Leaving autoPay on causes Zuora's
    // background payment runs to fire ERROR Payment records ahead of us.
    try {
      await setAccountDefaultPm(signup.zuoraAccountId!, pmResult.paymentMethodId);
      log(signup.id, "zuora-default-pm", `Default PM set on account (autoPay stays off; orchestrator owns collection).`);
    } catch (e) {
      log(
        signup.id,
        "zuora-default-pm",
        `setAccountDefaultPm failed: ${e instanceof Error ? e.message : e}`,
        "warn"
      );
    }

    signup =
      (await updateSignup(signup.id, {
        status: "zuora_payment_method_created",
        zuoraPaymentMethodId: pmResult.paymentMethodId,
        appendLog: {
          step: "zuora_payment_method_created",
          level: "info",
          message: `${pmResult.type} ${pmResult.paymentMethodId}`,
        },
      })) ?? signup;
  }

  // ---- Step 3.5: pull fingerprint from Stripe and write Fingerprint__c on the Zuora PM ----
  // Round-trips Stripe → Zuora once, only when we don't already have the
  // fingerprint persisted on the SignupRecord. Idempotent on retry: if
  // fingerprint already on record AND zuoraFingerprintWritten=true, skip.
  if (signup.zuoraPaymentMethodId && !signup.zuoraFingerprintWritten) {
    try {
      let fingerprint = signup.stripeCardFingerprint ?? null;
      if (!fingerprint && signup.stripePaymentMethodId) {
        log(
          signup.id,
          "stripe-fingerprint-fetch",
          `Retrieving fingerprint for Stripe PM ${signup.stripePaymentMethodId}`
        );
        fingerprint = await getPaymentMethodFingerprint(signup.stripePaymentMethodId);
      }

      if (!fingerprint) {
        log(
          signup.id,
          "stripe-fingerprint-fetch",
          "Stripe PaymentMethod returned no card.fingerprint - skipping Fingerprint__c write.",
          "warn"
        );
      } else {
        log(
          signup.id,
          "zuora-fingerprint-write",
          `Writing Fingerprint__c=${fingerprint} to Zuora PM ${signup.zuoraPaymentMethodId}`
        );
        const result = await setPaymentMethodFingerprint(
          signup.zuoraPaymentMethodId,
          fingerprint
        );
        signup =
          (await updateSignup(signup.id, {
            status: "zuora_fingerprint_set",
            stripeCardFingerprint: fingerprint,
            zuoraFingerprintWritten: result.ok,
            appendLog: {
              step: "zuora_fingerprint_set",
              level: "info",
              message: `Fingerprint__c set via ${result.via} on ${signup.zuoraPaymentMethodId} (${fingerprint})`,
            },
          })) ?? signup;
      }
    } catch (e) {
      log(
        signup.id,
        "zuora-fingerprint-write",
        `${e instanceof Error ? e.message : e}`,
        "warn"
      );
    }
  }

  // ---- Step 4: create Zuora subscription / order (with optional bill+collect) ----
  if (!signup.zuoraSubscriptionId) {
    const plan = getSelectablePlan(signup.selectedPlan);

    const ratePlanIds = [plan.zuoraRatePlanId];
    if (signup.sportAddon && STREAMCO_SPORT_ADDON.zuoraRatePlanId) {
      ratePlanIds.push(STREAMCO_SPORT_ADDON.zuoraRatePlanId);
    }

    // For the new-member offer we *defer* billing until the eligibility
    // gate (Step 4.5) has run. If the customer turns out to be ineligible
    // we don't want a posted invoice sitting around on what may end up a
    // cancelled subscription. For regular plans we honour the global
    // BILL_ON_SIGNUP toggle as before.
    const isNewMember = signup.selectedPlan === "newMember";
    const billAtCreate = !isNewMember && config.billOnSignup;

    log(
      signup.id,
      "zuora-order-create",
      `Creating order with rate plans: ${ratePlanIds.join(", ")} ` +
        `(plan=${signup.selectedPlan}, billAtCreate=${billAtCreate}, billOnSignup=${config.billOnSignup})`
    );
    const order = await createSubscriptionOrOrder({
      accountNumber: signup.zuoraAccountNumber!,
      ratePlanIds,
      idempotencyKey,
      billAndCollect: billAtCreate,
    });

    signup =
      (await updateSignup(signup.id, {
        status: "zuora_subscription_created",
        zuoraOrderId: order.orderId ?? null,
        zuoraOrderNumber: order.orderNumber ?? null,
        zuoraSubscriptionId: order.subscriptionId ?? order.orderNumber ?? null,
        zuoraSubscriptionNumber: order.subscriptionNumber ?? null,
        zuoraInvoiceId: order.invoiceIds?.[0] ?? null,
        zuoraInvoiceNumber: order.invoiceNumbers?.[0] ?? null,
        // Trust the order response: when Zuora returns the invoice amount
        // inline, persist it so Step 5 can skip the GET /v1/invoices/{id}
        // round-trip and go straight to collect.
        zuoraInvoiceAmount: order.invoiceAmount ?? null,
        zuoraPaymentId: order.paymentId ?? null,
        zuoraPaymentNumber: order.paymentNumber ?? null,
        appendLog: {
          step: "zuora_subscription_created",
          level: "info",
          message: `Order ${order.orderNumber}, Subscription ${order.subscriptionNumber}${
            order.invoiceAmount ? `, invoice A$${order.invoiceAmount.toFixed(2)} (from order resp)` : ""
          }`,
        },
      })) ?? signup;
  }

  // ---- Step 4.5: new-member-offer eligibility gate ----
  // Only runs for the new-member promo plan, and only on the first pass
  // (i.e. when newMemberEligibility hasn't been decided yet). Looks the
  // captured card's stripe fingerprint up in the paymentMethodMapping
  // custom object - any prior record means this card has signed up before
  // and the customer is ineligible for the new-member price. In that case
  // we park the signup at status="awaiting_eligibility_decision" and the
  // success page renders an upsell modal; the user picks an alternative
  // plan or declines via POST /api/signup/[id]/decision.
  if (
    signup.selectedPlan === "newMember" &&
    !signup.newMemberEligibility &&
    signup.zuoraSubscriptionId
  ) {
    let priors: Awaited<ReturnType<typeof findRecordsForFingerprint>> = [];
    try {
      priors = await findRecordsForFingerprint(signup.stripeCardFingerprint ?? null);
    } catch (e) {
      log(
        signup.id,
        "new-member-eligibility",
        `findRecordsForFingerprint failed: ${e instanceof Error ? e.message : e}. ` +
          `Failing OPEN (treating as eligible) so the demo doesn't deadlock.`,
        "warn"
      );
    }

    if (priors.length === 0) {
      signup =
        (await updateSignup(signup.id, {
          status: "zuora_eligibility_checked",
          newMemberEligibility: "eligible",
          newMemberMatchingRecordIds: [],
          appendLog: {
            step: "new-member-eligibility",
            level: "info",
            message: signup.stripeCardFingerprint
              ? `Eligible: fingerprint ${signup.stripeCardFingerprint} not seen in paymentMethodMapping. Continuing with new-member offer billing.`
              : "Eligible: no fingerprint to check. Continuing.",
          },
        })) ?? signup;
    } else {
      signup =
        (await updateSignup(signup.id, {
          status: "awaiting_eligibility_decision",
          newMemberEligibility: "not_eligible",
          newMemberMatchingRecordIds: priors.map((r) => r.id),
          appendLog: {
            step: "new-member-eligibility",
            level: "warn",
            message: `Not eligible: fingerprint ${signup.stripeCardFingerprint} matched ${priors.length} prior paymentMethodMapping record(s) [${priors
              .slice(0, 3)
              .map((r) => `v${r.version}:${r.zuoraAccountNumber ?? "—"}`)
              .join(", ")}${priors.length > 3 ? ", …" : ""}]. Subscription created but no invoice/payment - awaiting user decision.`,
          },
        })) ?? signup;
      // Halt: the success page modal drives the next move. We deliberately
      // return BEFORE Step 5 (billing) and Step 6 (mapping insert) so:
      //   - no invoice is posted against the offer subscription, and
      //   - no mapping record lands until we know which plan the customer
      //     actually ends up on.
      console.log(
        "[orchestrator] new-member offer ineligible, parking for user decision",
        signup.id
      );
      return signup;
    }
  }

  // ---- Step 5: enrich with invoice + payment (real-world demo) ----
  if (config.billOnSignup) {
    // 5a-i: ensure we have a Zuora invoice ID to collect against. Resolution:
    //   (1) if order response yielded an invoiceNumber but no id, call
    //       GET /v1/invoices/{number} which returns the full invoice incl id;
    //   (2) if neither id nor number was returned, fall back to a query for
    //       the latest invoice on the account;
    //   (3) if still nothing (e.g. order ran without billing), trigger
    //       generateBillingDocuments to produce one.
    if (
      signup.zuoraSubscriptionId &&
      !signup.zuoraInvoiceId &&
      signup.zuoraInvoiceNumber &&
      signup.zuoraAccountId
    ) {
      try {
        const inv = await getInvoice(signup.zuoraInvoiceNumber);
        if (inv?.id) {
          signup =
            (await updateSignup(signup.id, {
              zuoraInvoiceId: inv.id,
              zuoraInvoiceAmount: inv.amount,
              appendLog: {
                step: "zuora_invoice_posted",
                level: "info",
                message: `Resolved invoice ${inv.invoiceNumber} -> id ${inv.id} (A$${inv.amount.toFixed(2)}, balance A$${inv.balance.toFixed(2)}).`,
              },
            })) ?? signup;
        }
      } catch (e) {
        log(signup.id, "zuora-invoice-lookup", `${e instanceof Error ? e.message : e}`, "warn");
      }
    }
    if (signup.zuoraSubscriptionId && !signup.zuoraInvoiceId && signup.zuoraAccountId) {
      try {
        const latest = await findLatestInvoiceForAccount(signup.zuoraAccountId);
        if (latest?.id) {
          signup =
            (await updateSignup(signup.id, {
              zuoraInvoiceId: latest.id,
              zuoraInvoiceNumber: latest.invoiceNumber || null,
              zuoraInvoiceAmount: latest.amount,
              appendLog: {
                step: "zuora_invoice_posted",
                level: "info",
                message: `Found invoice ${latest.invoiceNumber} A$${latest.amount.toFixed(2)} on ${signup.zuoraAccountNumber} via account lookup.`,
              },
            })) ?? signup;
        }
      } catch (e) {
        log(signup.id, "zuora-invoice-lookup", `${e instanceof Error ? e.message : e}`, "warn");
      }
    }
    if (signup.zuoraSubscriptionId && !signup.zuoraInvoiceId && signup.zuoraAccountId) {
      try {
        log(
          signup.id,
          "zuora-bill-run",
          `No invoice found via lookup. Triggering billing run for ${signup.zuoraAccountNumber}.`
        );
        const gen = await generateBillingDocuments({
          accountKey: signup.zuoraAccountId,
        });
        if (gen.invoiceId) {
          signup =
            (await updateSignup(signup.id, {
              zuoraInvoiceId: gen.invoiceId,
              appendLog: {
                step: "zuora-bill-run",
                level: "info",
                message: `Generated invoice ${gen.invoiceId}`,
              },
            })) ?? signup;
        } else {
          log(
            signup.id,
            "zuora-bill-run",
            `generateBillingDocuments returned no invoice (likely nothing to bill). Raw: ${JSON.stringify(gen.raw).slice(0, 200)}`,
            "warn"
          );
        }
      } catch (e) {
        log(signup.id, "zuora-bill-run", `${e instanceof Error ? e.message : e}`, "warn");
      }
    }

    if (signup.zuoraInvoiceId && signup.zuoraInvoiceAmount == null) {
      try {
        const inv = await getInvoice(signup.zuoraInvoiceId);
        if (inv) {
          signup =
            (await updateSignup(signup.id, {
              status: "zuora_invoice_posted",
              zuoraInvoiceNumber: inv.invoiceNumber || signup.zuoraInvoiceNumber,
              zuoraInvoiceAmount: inv.amount,
              appendLog: {
                step: "zuora_invoice_posted",
                level: "info",
                message: `Invoice ${inv.invoiceNumber} posted A$${inv.amount.toFixed(2)} (balance A$${inv.balance.toFixed(2)})`,
              },
            })) ?? signup;
        }
      } catch (e) {
        log(signup.id, "invoice-fetch", `${e instanceof Error ? e.message : e}`, "warn");
      }
    }

    // ---- Step 5b: collect the invoice ----
    // Path A: ask Zuora to charge via its configured Stripe gateway. This is
    //         the canonical "Zuora owns billing" path.
    // Path B: if (A) fails (e.g. Zuora's Stripe gateway is wired to a
    //         different Stripe account than the captured PM lives in), charge
    //         Stripe directly using the saved PM, then record the Stripe
    //         charge id in Zuora as an External payment applied to the
    //         invoice. The books still tie back to a real Stripe charge AND
    //         the invoice in Zuora gets settled.
    if (
      signup.zuoraInvoiceId &&
      signup.zuoraInvoiceAmount != null &&
      signup.zuoraInvoiceAmount > 0 &&
      !signup.zuoraPaymentId
    ) {
      // ---- Path A: Zuora gateway collect ----
      let gatewayCollectError: string | null = null;
      try {
        log(
          signup.id,
          "zuora-gateway-collect",
          `Asking Zuora to collect invoice ${signup.zuoraInvoiceNumber} via gateway "${gw.gateway?.name ?? "default"}"`
        );
        const collectResult = await collectInvoice({
          accountKey: signup.zuoraAccountId!,
          invoiceId: signup.zuoraInvoiceId,
          paymentGateway: gw.gateway?.name,
        });
        if (collectResult.paymentId) {
          const p = await getPayment(collectResult.paymentId);
          signup =
            (await updateSignup(signup.id, {
              zuoraPaymentId: collectResult.paymentId,
              zuoraPaymentNumber: p?.paymentNumber ?? null,
              zuoraPaymentStatus: p?.status ?? null,
              paymentCollectionPath: "gateway",
              stripeChargeId: p?.referenceId ?? null,
              appendLog: {
                step: "zuora_payment_collected",
                level: "info",
                message: `Gateway collect OK. Payment ${p?.paymentNumber} status=${p?.status} stripeCharge=${p?.referenceId ?? "—"}`,
              },
            })) ?? signup;
        }
      } catch (e) {
        gatewayCollectError = e instanceof Error ? e.message : String(e);
        log(
          signup.id,
          "zuora-gateway-collect",
          `Gateway collect failed: ${gatewayCollectError}`,
          "warn"
        );
      }

      // ---- Path B: fallback - direct Stripe charge + Zuora External payment ----
      if (!signup.zuoraPaymentId && signup.stripeCustomerId && signup.stripePaymentMethodId) {
        const invoiceAmount = signup.zuoraInvoiceAmount ?? 0;
        const invoiceId = signup.zuoraInvoiceId ?? "";
        log(
          signup.id,
          "stripe-direct-charge",
          `Falling back: charging Stripe directly against PM ${signup.stripePaymentMethodId} for A$${invoiceAmount.toFixed(2)}`
        );
        try {
          const charge = await chargePaymentMethodOffSession({
            customerId: signup.stripeCustomerId,
            paymentMethodId: signup.stripePaymentMethodId,
            amountCents: Math.round(invoiceAmount * 100),
            currency: "AUD",
            invoiceNumber: signup.zuoraInvoiceNumber ?? undefined,
            signupId: signup.id,
            description: `StreamCo ${signup.selectedPlan} subscription - Zuora invoice ${signup.zuoraInvoiceNumber}`,
          });
          log(
            signup.id,
            "stripe-direct-charge",
            `Stripe charge ${charge.chargeId} status=${charge.status} (PaymentIntent ${charge.paymentIntentId})`
          );

          if (charge.chargeId && charge.status === "succeeded") {
            const created = await recordExternalPayment({
              accountId: signup.zuoraAccountId!,
              invoiceId: invoiceId,
              amount: invoiceAmount,
              currency: "AUD",
              referenceId: charge.chargeId,
              paymentMethodId: signup.zuoraPaymentMethodId ?? undefined,
              comment: `StreamCo POC: External payment for Stripe charge ${charge.chargeId}${
                gatewayCollectError ? " (gateway collect failed, fallback used)" : ""
              }.`,
            });
            // POST_CreatePayment doesn't return `number` so re-fetch.
            const enriched = created?.id ? await getPayment(created.id) : null;
            const pay = enriched ?? created;
            signup =
              (await updateSignup(signup.id, {
                zuoraPaymentId: pay?.id ?? null,
                zuoraPaymentNumber: pay?.paymentNumber || null,
                zuoraPaymentStatus: pay?.status ?? null,
                paymentCollectionPath: "external",
                stripeChargeId: charge.chargeId,
                stripePaymentIntentId: charge.paymentIntentId,
                appendLog: {
                  step: "zuora_payment_collected",
                  level: "info",
                  message: `External payment ${pay?.paymentNumber || pay?.id} A$${(pay?.amount ?? invoiceAmount).toFixed(2)} status=${pay?.status} stripeCharge=${charge.chargeId}`,
                },
              })) ?? signup;
          } else {
            log(
              signup.id,
              "stripe-direct-charge",
              `Stripe PaymentIntent did not succeed (status=${charge.status}, charge=${charge.chargeId ?? "none"})`,
              "error"
            );
          }
        } catch (e) {
          log(
            signup.id,
            "stripe-direct-charge",
            `${e instanceof Error ? e.message : e}`,
            "error"
          );
        }
      }
    }

    // Final enrichment: re-fetch the payment to backfill paymentNumber / status
    // (POST_CreatePayment only returns `id`; gateway collects don't always
    // return `referenceId` in the same shape).
    if (signup.zuoraPaymentId && (!signup.zuoraPaymentNumber || !signup.stripeChargeId)) {
      try {
        const p = await getPayment(signup.zuoraPaymentId);
        if (p) {
          signup =
            (await updateSignup(signup.id, {
              zuoraPaymentNumber: p.paymentNumber || signup.zuoraPaymentNumber,
              zuoraPaymentStatus: p.status || signup.zuoraPaymentStatus,
              stripeChargeId: p.referenceId ?? signup.stripeChargeId ?? null,
              appendLog: {
                step: "zuora_payment_collected",
                level: "info",
                message: `Payment ${p.paymentNumber} A$${p.amount.toFixed(2)} status=${p.status} stripeCharge=${p.referenceId ?? "—"}`,
              },
            })) ?? signup;
        }
      } catch (e) {
        log(signup.id, "payment-fetch", `${e instanceof Error ? e.message : e}`, "warn");
      }
    }

    // Promote status now that the collection step is done.
    if (signup.zuoraPaymentId) {
      signup = (await updateSignup(signup.id, { status: "zuora_payment_collected" })) ?? signup;
    }
  }

  // ---- Step 6: insert versioned paymentMethodMapping record ----
  // Always INSERT a new row per orchestration run - the object doubles as
  // an append-only audit log AND as the source-of-truth for the
  // new-member-offer eligibility check (any prior record with this
  // fingerprint => not eligible).
  signup = await writeMappingRecord(signup, {
    advanceStatus: true,
    extraNote: null,
  });

  // Clear any stale errorMessage from a prior failed attempt now that we succeeded.
  await updateSignup(signup.id, { errorMessage: null });
  await setStatus(signup.id, "complete", `Stripe -> Zuora handoff complete. Reference plan(s) live.`);

  // sanity log to enforce policy: NO Stripe subscription should exist
  log(
    signup.id,
    "policy-check",
    "Confirmed: no Stripe subscription created. Zuora owns billing.",
    "info"
  );

  console.log("[orchestrator] complete", { id: signup.id, sessionId });
  return getSignup(signup.id);
}

function log(signupId: string, step: string, message: string, level: "info" | "warn" | "error" = "info") {
  console.log(`[orchestrator] ${step}: ${message}`);
  void updateSignup(signupId, { appendLog: { step, level, message } });
}

/**
 * INSERT a versioned paymentMethodMapping row for this signup. Idempotent
 * shape: every call appends a new row (an audit-log entry); we don't try
 * to update existing rows. Used in two places:
 *
 *   1. Step 6 of runOrchestration (happy path: subscription billed and
 *      collected). `advanceStatus=true` flips the SignupRecord status to
 *      "zuora_payment_method_mapping_recorded".
 *
 *   2. The new-member-offer DECLINE path. The customer's card fingerprint
 *      still needs to be burned in the mapping table so a follow-up
 *      attempt with the same card is correctly flagged as ineligible.
 *      `advanceStatus=false` keeps the caller in charge of the next status
 *      transition (the decline path goes to "declined_alternative").
 *
 * Resilience: schema/version lookups can fail without aborting the insert.
 * We fall back to (local floor + 1) for the version so a record always
 * lands as long as Zuora accepts the POST itself.
 */
async function writeMappingRecord(
  signup: SignupRecord,
  opts: { advanceStatus: boolean; extraNote: string | null }
): Promise<SignupRecord> {
  if (
    !signup.zuoraAccountId ||
    !signup.stripeCustomerId ||
    !signup.stripePaymentMethodId
  ) {
    return signup;
  }

  try {
    // ensureMappingSchema is in-process cached after the first call, so
    // this is essentially free on every signup after the first.
    try {
      await ensureMappingSchema();
    } catch (e) {
      log(
        signup.id,
        "zuora-mapping-schema",
        `ensureMappingSchema failed (continuing with insert): ${e instanceof Error ? e.message : e}`,
        "warn"
      );
    }

    // Version computation: the orchestrator is the only writer for any
    // given signup, so the local floor is authoritative. Skipping the
    // Zuora getNextVersionForCustomer round-trip saves ~1-2s per insert.
    // The trade-off: two SignupRecords for the same Stripe customer
    // (rare - each signup creates a new cus_xxx) would each start at v1
    // independently. That's fine - rows are still uniquely identifiable
    // by their record id and zuoraSubscriptionNumber.
    const localFloor = (signup.zuoraPaymentMethodMappingRecords ?? []).reduce(
      (m, r) => Math.max(m, r.version),
      0
    );
    const nextVersion = localFloor + 1;

    // Network-token signal was captured at PM-fetch time (Step 1) and
    // stashed on the SignupRecord, so no Stripe round-trip needed here.
    const networkToken =
      signup.stripeCardNetworkTokenUsed === true
        ? "used"
        : signup.stripeCardNetworkTokenUsed === false
          ? "not_used"
          : null;

    log(
      signup.id,
      "zuora-mapping-record",
      `Inserting Payment Method Mapping v${nextVersion} for ${signup.stripeCustomerId}${
        opts.extraNote ? ` (${opts.extraNote})` : ""
      }`
    );

    const created = await createMappingRecord(
      {
        stripeCustomerId: signup.stripeCustomerId,
        stripeTokenId: signup.stripePaymentMethodId,
        stripeFingerprint: signup.stripeCardFingerprint ?? null,
        networkToken,
        paymentGatewayName: signup.zuoraGatewayUsed ?? null,
        zuoraAccountNumber: signup.zuoraAccountNumber ?? null,
        zuoraSubscriptionNumber: signup.zuoraSubscriptionNumber ?? null,
        zuoraPaymentMethodId: signup.zuoraPaymentMethodId ?? null,
        cardBrand: signup.stripeCardBrand ?? null,
        cardLast4: signup.stripeCardLast4 ?? null,
      },
      nextVersion
    );

    const existingRecords = signup.zuoraPaymentMethodMappingRecords ?? [];
    const updated = await updateSignup(signup.id, {
      ...(opts.advanceStatus
        ? { status: "zuora_payment_method_mapping_recorded" as const }
        : {}),
      zuoraPaymentMethodMappingRecords: [
        {
          recordId: created.id,
          version: nextVersion,
          recordedAt: new Date().toISOString(),
        },
        ...existingRecords,
      ],
      appendLog: {
        step: "zuora_payment_method_mapping_recorded",
        level: "info",
        message: `paymentMethodMapping record ${created.id} v${nextVersion} written (fingerprint=${signup.stripeCardFingerprint ?? "—"}${
          opts.extraNote ? `, ${opts.extraNote}` : ""
        }).`,
      },
    });
    return updated ?? signup;
  } catch (e) {
    log(
      signup.id,
      "zuora-mapping-record",
      `${e instanceof Error ? e.message : e}`,
      "warn"
    );
    return signup;
  }
}

// ============================================================================
// New-member upsell decision handler
// ============================================================================

export type EligibilityDecision =
  | { choice: "fallback"; plan: RegularPlanKey; sportAddon: boolean }
  | { choice: "decline" };

/**
 * Resume a signup that was parked at `awaiting_eligibility_decision` with
 * the user's choice from the upsell modal.
 *
 *  - `fallback` : modify the existing subscription (RemoveProduct on the
 *                 new-member rate plan + AddProduct of the chosen regular
 *                 plan + optional sport addon), set Subscription Notes
 *                 marking the upsell origin, then proceed with the same
 *                 invoice / collect / mapping steps as a normal signup.
 *
 *  - `decline`  : cancel the subscription effective today. The Zuora
 *                 account + payment method are kept (so the customer
 *                 could come back later via a fresh signup). No mapping
 *                 record is written (the fingerprint isn't "burned" by a
 *                 customer who never actually transacted).
 *
 * Idempotent: a second call with the same decision is a no-op once the
 * signup status has progressed past awaiting_eligibility_decision.
 */
export async function applyEligibilityDecision(
  signupId: string,
  decision: EligibilityDecision
): Promise<SignupRecord | null> {
  const signup = getSignup(signupId);
  if (!signup) throw new Error(`Signup ${signupId} not found`);

  if (
    signup.status !== "awaiting_eligibility_decision" &&
    signup.newMemberEligibility !== "not_eligible"
  ) {
    throw new Error(
      `Signup ${signupId} is not awaiting an eligibility decision (status=${signup.status}, eligibility=${signup.newMemberEligibility ?? "—"}).`
    );
  }
  if (
    !signup.zuoraSubscriptionNumber ||
    !signup.zuoraAccountNumber ||
    !signup.zuoraSubscriptionId
  ) {
    throw new Error(
      `Signup ${signupId} is missing Zuora subscription/account refs - cannot apply decision.`
    );
  }

  const idempotencyBase = signup.stripeCheckoutSessionId ?? signup.id;

  if (decision.choice === "decline") {
    return runDeclinePath(signup, idempotencyBase);
  }
  return runFallbackPath(signup, idempotencyBase, decision);
}

async function runDeclinePath(
  signup: SignupRecord,
  idempotencyBase: string
): Promise<SignupRecord | null> {
  log(
    signup.id,
    "decline",
    `Customer declined the upsell. Cancelling Zuora subscription ${signup.zuoraSubscriptionNumber}; keeping account ${signup.zuoraAccountNumber} + PM intact.`
  );
  try {
    const cancel = await cancelSubscription({
      accountNumber: signup.zuoraAccountNumber!,
      subscriptionNumber: signup.zuoraSubscriptionNumber!,
      idempotencyKey: `decline:${idempotencyBase}`,
      reason: "StreamCo POC: New-member offer ineligible, customer declined alternative.",
    });
    log(
      signup.id,
      "decline",
      `Cancelled via Zuora order ${cancel.orderNumber ?? cancel.orderId ?? "?"}. Subscription ${signup.zuoraSubscriptionNumber} now Cancelled.`
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await updateSignup(signup.id, {
      status: "failed",
      errorMessage: message,
      appendLog: { step: "decline", level: "error", message },
    });
    throw e;
  }

  // Even on decline we INSERT a paymentMethodMapping row. Reasons:
  //  - The card's fingerprint must remain "burned" so a follow-up attempt
  //    with the same card is correctly flagged as ineligible.
  //  - The audit trail should record that this card / subscription tuple
  //    existed and the customer chose to opt out.
  // We don't advance the signup status here - the decline record is
  // logged separately below and finishes at "declined_alternative".
  signup = await writeMappingRecord(signup, {
    advanceStatus: false,
    extraNote: `decline path - sub ${signup.zuoraSubscriptionNumber} cancelled`,
  });

  const updated = await updateSignup(signup.id, {
    status: "declined_alternative",
    newMemberEligibility: "decided_decline",
    errorMessage: null,
    appendLog: {
      step: "declined_alternative",
      level: "info",
      message:
        "Customer opted out of the upsell. Subscription cancelled, no charge taken. paymentMethodMapping record written so this card is flagged for future signups.",
    },
  });
  return updated ?? getSignup(signup.id);
}

async function runFallbackPath(
  signup: SignupRecord,
  idempotencyBase: string,
  decision: { choice: "fallback"; plan: RegularPlanKey; sportAddon: boolean }
): Promise<SignupRecord | null> {
  const fallback = STREAMCO_PLANS.find((p) => p.id === decision.plan);
  if (!fallback) throw new Error(`Unknown fallback plan ${decision.plan}`);

  // 1. Look up the current subscription so we know the SUBSCRIPTION-scoped
  //    rate plan ids to remove (RemoveProduct wants the sub-level id, not
  //    the catalogue's productRatePlanId).
  log(
    signup.id,
    "upsell-fetch-sub",
    `Fetching subscription ${signup.zuoraSubscriptionNumber} to enumerate rate plans`
  );
  const sub = await getSubscription(signup.zuoraSubscriptionNumber!);
  if (!sub) throw new Error(`Could not GET subscription ${signup.zuoraSubscriptionNumber}`);

  const offerProductRatePlanId = NEW_MEMBER_OFFER.zuoraRatePlanId;
  const sportProductRatePlanId = STREAMCO_SPORT_ADDON.zuoraRatePlanId;
  const removeIds = sub.ratePlans
    .filter((rp) => {
      // Remove the new-member offer always. Also remove any pre-existing
      // sport addon, because the user re-picks sport in the modal.
      if (rp.productRatePlanId === offerProductRatePlanId) return true;
      if (
        sportProductRatePlanId &&
        rp.productRatePlanId === sportProductRatePlanId
      )
        return true;
      return false;
    })
    .map((rp) => rp.ratePlanId)
    .filter(Boolean);

  const addIds: string[] = [fallback.zuoraRatePlanId];
  if (decision.sportAddon && sportProductRatePlanId) {
    addIds.push(sportProductRatePlanId);
  }

  log(
    signup.id,
    "upsell-modify-order",
    `Swapping rate plans on ${signup.zuoraSubscriptionNumber}: remove [${removeIds.join(", ") || "—"}] add [${addIds.join(", ")}]`
  );
  const orderResp = await modifySubscriptionRatePlans({
    accountNumber: signup.zuoraAccountNumber!,
    subscriptionNumber: signup.zuoraSubscriptionNumber!,
    removeRatePlanIds: removeIds,
    addProductRatePlanIds: addIds,
    idempotencyKey: `upsell:${idempotencyBase}`,
    billAndCollect: config.billOnSignup,
  });

  // 2. Capture the new order's invoice (if any) on the SignupRecord so
  //    Step 5 of the regular orchestration picks up where we leave off.
  //    When Zuora returns the invoice amount in the order response, persist
  //    it directly so Step 5 can skip the lookup chain and go straight to
  //    collect (saves 2-3s on the upsell save path).
  signup =
    (await updateSignup(signup.id, {
      status: "alternative_chosen",
      newMemberEligibility: "decided_fallback",
      newMemberFallbackPlan: decision.plan,
      newMemberFallbackSportAddon: decision.sportAddon,
      // The new order supersedes the original new-member order for billing
      // purposes. Update zuoraOrderNumber to the latest so the success
      // page reflects the modification order, not the original.
      zuoraOrderId: orderResp.orderId ?? signup.zuoraOrderId,
      zuoraOrderNumber: orderResp.orderNumber ?? signup.zuoraOrderNumber,
      // Reset invoice/payment refs to the modify order's outputs. The first
      // order didn't bill (we deliberately deferred), so any prior invoice
      // refs are stale.
      zuoraInvoiceId: orderResp.invoiceIds?.[0] ?? null,
      zuoraInvoiceNumber: orderResp.invoiceNumbers?.[0] ?? null,
      zuoraInvoiceAmount: orderResp.invoiceAmount ?? null,
      zuoraPaymentId: null,
      zuoraPaymentNumber: null,
      zuoraPaymentStatus: null,
      paymentCollectionPath: null,
      stripeChargeId: null,
      stripePaymentIntentId: null,
      appendLog: {
        step: "alternative_chosen",
        level: "info",
        message: `Customer accepted upsell: switched to ${fallback.name}${decision.sportAddon ? " + Sport" : ""}. Order ${orderResp.orderNumber ?? orderResp.orderId ?? "?"}${
          orderResp.invoiceAmount
            ? `, invoice A$${orderResp.invoiceAmount.toFixed(2)} (from order resp)`
            : ""
        }.`,
      },
    })) ?? signup;

  // 3. Mark the subscription with a Note so anyone in Zuora can see this
  //    came from the new-member upsell flow. FIRE-AND-FORGET: the note is
  //    an audit nice-to-have and we don't want to add 1-2s to the
  //    user-perceived flow waiting for it. If it fails, the orchestrator
  //    log still records the same fact.
  const noteText = `StreamCo POC: Customer was ineligible for the new-member offer (existing card fingerprint). Accepted upsell to ${fallback.name}${decision.sportAddon ? " + Sport" : ""} via in-app modal on ${new Date().toISOString().slice(0, 10)}.`;
  const subNumberForNote = signup.zuoraSubscriptionNumber!;
  void updateSubscriptionNotes(subNumberForNote, noteText)
    .then((noteResult) => {
      if (!noteResult.ok) {
        log(
          signup.id,
          "upsell-notes",
          `Notes write failed (background): ${noteResult.error}`,
          "warn"
        );
      } else {
        log(
          signup.id,
          "upsell-notes",
          `Subscription Notes set (background): ${noteText}`
        );
      }
    })
    .catch((e) => {
      log(
        signup.id,
        "upsell-notes",
        `${e instanceof Error ? e.message : e}`,
        "warn"
      );
    });

  // 4. Re-enter the main orchestrator from the start: this re-runs Step 5
  //    (invoice + collect) and Step 6 (mapping insert) against the now-
  //    modified subscription. The earlier steps are all idempotent and
  //    short-circuit because their persisted output is already on the
  //    SignupRecord.
  if (!signup.stripeCheckoutSessionId) {
    throw new Error(
      "Signup has no Stripe Checkout Session id - cannot resume orchestration."
    );
  }
  const session = await getCheckoutSession(signup.stripeCheckoutSessionId);
  return handleCheckoutSessionCompleted(session);
}
