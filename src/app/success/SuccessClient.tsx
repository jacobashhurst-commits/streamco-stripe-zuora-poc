"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import type { RegularPlanKey, SignupRecord } from "@/lib/types";
import clsx from "@/lib/clsx";
import { ShowTile } from "@/components/ShowTile";
import { SPORT_TILES } from "@/lib/shows";
import { STREAMCO_PLANS, STREAMCO_SPORT_ADDON } from "@/lib/config";

const TERMINAL = new Set([
  "complete",
  "failed",
  "declined_alternative",
]);

/**
 * Statuses where we're confident an invoice/trial is committed in Zuora -
 * i.e. the user can safely be told "You're all set" even if the trailing
 * mapping-record write or payment collection is still running.
 *
 * We never include `zuora_subscription_created` for new-member signups,
 * because the eligibility gate runs after that and could still bounce
 * the customer to the upsell modal.
 */
const INVOICE_COMMITTED_FOR_REGULAR_PLANS = new Set([
  "zuora_subscription_created",
  "zuora_invoice_posted",
  "zuora_payment_collected",
  "zuora_payment_method_mapping_recorded",
  "complete",
]);

const INVOICE_COMMITTED_FOR_NEW_MEMBER = new Set([
  // For new-member: only after the eligibility check has passed (trial
  // activated) or the fallback path has been chosen via the modal.
  "zuora_eligibility_checked",
  "alternative_chosen",
  "zuora_invoice_posted",
  "zuora_payment_collected",
  "zuora_payment_method_mapping_recorded",
  "complete",
]);

function invoiceIsCommitted(record: SignupRecord): boolean {
  if (record.selectedPlan === "newMember") {
    return INVOICE_COMMITTED_FOR_NEW_MEMBER.has(record.status);
  }
  return INVOICE_COMMITTED_FOR_REGULAR_PLANS.has(record.status);
}

export function SuccessClient() {
  const sp = useSearchParams();
  const sessionId = sp.get("session_id");
  const [record, setRecord] = useState<SignupRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [pollVersion, setPollVersion] = useState(0);
  // Optimistic dismissal: once the user clicks a modal action, hide the
  // modal immediately and let the orchestrator do its thing in the
  // background. The poll loop picks up the eventual completed status. If
  // the background POST fails, the modal pops back open (clears this flag).
  const [optimisticDismiss, setOptimisticDismiss] = useState(false);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    let attempt = 0;
    const tick = async () => {
      try {
        const r = await fetch(`/api/signup/${sessionId}`);
        if (r.ok) {
          const data = (await r.json()) as SignupRecord;
          if (!cancelled) setRecord(data);
          // Park here when waiting for the user to make a decision in the
          // upsell modal. Any other terminal status stops the poll.
          if (TERMINAL.has(data.status) || data.status === "awaiting_eligibility_decision") {
            return;
          }
        } else if (r.status !== 404) {
          const t = await r.text();
          if (!cancelled) setError(`Lookup failed: ${r.status} ${t}`);
          return;
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
      attempt += 1;
      if (!cancelled) setAttempts(attempt);
      // 750ms poll while non-terminal: server is local, no rate-limit
      // concern, and the user gets the "You're all set" flip ~half a
      // second sooner once the orchestrator finishes. Cap at 60 attempts
      // so a stuck signup doesn't hammer forever (45s cap at this rate).
      if (attempt < 60 && !cancelled) {
        setTimeout(tick, 750);
      }
    };
    tick();
    return () => {
      cancelled = true;
    };
  }, [sessionId, pollVersion]);

  if (!sessionId) {
    return (
      <div className="card-stream">
        <h1 className="text-2xl font-bold">Missing session</h1>
        <p className="mt-2 text-white/70">No Stripe Checkout session id provided.</p>
        <Link href="/" className="btn-stream mt-4">Back home</Link>
      </div>
    );
  }

  const failed = record?.status === "failed";
  const declined = record?.status === "declined_alternative";
  const showModal =
    !optimisticDismiss && record?.status === "awaiting_eligibility_decision";
  // Hero copy threshold: stay on "Setting you up!" only while we genuinely
  // don't yet know whether an invoice/trial is committed. The moment we DO
  // know (subscription created for non-newMember, eligibility passed for
  // newMember, or fallback chosen via the upsell modal), flip to
  // "You're all set" - even if the trailing mapping/payment work is still
  // running in the background. The optimistic-dismiss window keeps the
  // "Setting you up!" copy briefly so the modal doesn't snap straight to
  // "You're all set" before the server has even seen the decision.
  const processing =
    optimisticDismiss ||
    (record &&
      !TERMINAL.has(record.status) &&
      !showModal &&
      !invoiceIsCommitted(record));

  return (
    <div className="space-y-10">
      <WelcomeHero
        record={record}
        processing={Boolean(processing)}
        failed={failed}
        declined={declined}
        attempts={attempts}
        error={error}
      />

      {!failed && !declined && <SportShowcase />}

      <BehindTheScenes record={record} />

      <div className="text-center">
        <Link href="/" className="btn-stream-ghost">Back to homepage</Link>
      </div>

      {showModal && record && (
        <EligibilityModal
          record={record}
          onOptimisticDismiss={() => setOptimisticDismiss(true)}
          onError={() => setOptimisticDismiss(false)}
          onResolved={() => setPollVersion((v) => v + 1)}
        />
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------
// Welcome hero — the headline experience
// ----------------------------------------------------------------------------

function WelcomeHero({
  record,
  processing,
  failed,
  declined,
  attempts,
  error,
}: {
  record: SignupRecord | null;
  processing: boolean;
  failed: boolean | undefined;
  declined: boolean;
  attempts: number;
  error: string | null;
}) {
  // "Setting you up!" while we're still figuring out the customer (PM
  // capture, account/PM create, eligibility check). The instant we know
  // an invoice/trial is locked in (eligibility passed for new-member,
  // subscription created for regular plans, or fallback accepted via the
  // modal), flip to "You're all set" - the trailing mapping/payment
  // writes can finish in the background while the user starts watching.
  const headline = declined
    ? "All good — nothing charged"
    : failed
      ? "Something went wrong"
      : processing
        ? "Setting you up!"
        : "You're all set";
  const subhead = declined
    ? "You opted out of our regular plans. We didn't take any payment, and your card details haven't been charged. Come back anytime."
    : failed
      ? "Something went wrong setting up your account. Our team has been notified."
      : processing
        ? "Hang tight while we finalise your subscription."
        : "Your subscription is live. Pick a sport below and start watching.";
  const pill = declined
    ? "Subscription cancelled"
    : failed
      ? "Setup failed"
      : "Welcome to StreamCo";

  return (
    <section className="relative overflow-hidden rounded-3xl border border-white/10 bg-stream-hero px-6 py-14 text-center shadow-2xl sm:px-12 sm:py-20">
      <span className="pill border-stream-blue/60 bg-stream-blue/20 text-white">{pill}</span>
      <h1 className="mt-4 text-4xl font-black sm:text-6xl">{headline}</h1>
      <p className="mx-auto mt-4 max-w-xl text-base text-white/70 sm:text-lg">{subhead}</p>

      {!failed && !declined && (
        <div className="mt-8 flex justify-center">
          <a
            href="#stream-sport"
            className="btn-stream !px-8 !py-4 text-base"
          >
            ▶  Start watching now
          </a>
        </div>
      )}

      {declined && (
        <div className="mt-6">
          <Link href="/" className="btn-stream !px-8 !py-4 text-base">
            Back to StreamCo
          </Link>
        </div>
      )}

      {!record && !error && (
        <p className="mt-4 text-xs text-white/40">
          Connecting Stripe → Zuora ({attempts} polls)
        </p>
      )}

      {error && (
        <div className="mx-auto mt-6 max-w-md rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </div>
      )}

      {failed && record?.errorMessage && (
        <div className="mx-auto mt-6 max-w-md rounded-md border border-red-500/40 bg-red-500/10 p-3 text-left text-sm text-red-200">
          <strong className="block text-red-100">Setup failed</strong>
          <span className="mt-1 block font-mono text-xs">{record.errorMessage}</span>
        </div>
      )}
    </section>
  );
}

// ----------------------------------------------------------------------------
// Sport showcase — the "thing you actually came here for"
// ----------------------------------------------------------------------------

function SportShowcase() {
  return (
    <section id="stream-sport" className="space-y-6 scroll-mt-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="pill border-stream-blue/60 bg-stream-blue/15 text-stream-blue">
            StreamCo Sport
          </span>
          <h2 className="mt-2 text-3xl font-black sm:text-4xl">Live now & coming up</h2>
          <p className="mt-1 text-sm text-white/60">
            Live & on-demand sport, included with your StreamCo Sport add-on.
          </p>
        </div>
        <a
          href="#"
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm font-semibold text-stream-blue hover:text-stream-blueHover"
        >
          See full schedule →
        </a>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {SPORT_TILES.map((tile) => (
          <ShowTile
            key={tile.title}
            show={tile}
            className="aspect-[4/5]"
            badgeColor="blue"
          />
        ))}
      </div>
    </section>
  );
}

// ----------------------------------------------------------------------------
// Behind the scenes — every techy detail, collapsed by default
// ----------------------------------------------------------------------------

function BehindTheScenes({ record }: { record: SignupRecord | null }) {
  if (!record) return null;
  return (
    <details className="rounded-2xl border border-white/10 bg-stream-card/60 p-5 backdrop-blur transition-all open:bg-stream-card/80">
      <summary className="flex cursor-pointer items-center justify-between gap-3 text-sm">
        <span className="flex items-center gap-2 font-semibold text-white/80">
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M9 17l3-2.94a4 4 0 1 0-3-7.03c-.18.18-.34.38-.5.59L4 12l5 5z" />
          </svg>
          Behind the scenes
        </span>
        <span className="text-xs text-white/50">
          POC details · Stripe IDs · Zuora orchestration · {record.log.length} log entries
        </span>
      </summary>

      <div className="mt-6 space-y-6">
        <StatusPanel record={record} />
        <HandoffPanel record={record} />
        <LogPanel record={record} />
      </div>
    </details>
  );
}

// ----------------------------------------------------------------------------
// Techy panels (unchanged behaviour, now nested inside <details>)
// ----------------------------------------------------------------------------

function StatusPanel({ record }: { record: SignupRecord }) {
  const labels: Record<SignupRecord["status"], string> = {
    initiated: "Signup initiated",
    stripe_checkout_created: "Stripe Checkout opened",
    stripe_payment_method_captured: "Stripe payment method captured",
    zuora_account_created: "Zuora account created",
    zuora_payment_method_created: "Zuora payment method linked",
    zuora_fingerprint_set: "Stripe fingerprint written to Zuora",
    zuora_subscription_created: "Zuora subscription created",
    zuora_eligibility_checked: "New-member eligibility check passed",
    awaiting_eligibility_decision: "Awaiting customer decision on alternative offers",
    alternative_chosen: "Customer chose an alternative plan",
    declined_alternative: "Customer chose 'maybe later'",
    subscription_cancelled: "Subscription cancelled",
    zuora_invoice_posted: "Zuora invoice posted",
    zuora_payment_collected: "Stripe charge posted back to Zuora",
    zuora_payment_method_mapping_recorded: "Payment Method Mapping recorded",
    complete: "Billing relationship now owned by Zuora",
    failed: "Failed",
  };

  const order: SignupRecord["status"][] = [
    "initiated",
    "stripe_checkout_created",
    "stripe_payment_method_captured",
    "zuora_account_created",
    "zuora_payment_method_created",
    "zuora_fingerprint_set",
    "zuora_subscription_created",
    "zuora_eligibility_checked",
    "zuora_invoice_posted",
    "zuora_payment_collected",
    "zuora_payment_method_mapping_recorded",
    "complete",
  ];
  // Show parked / off-path statuses without trying to slot them into the
  // happy-path ladder.
  const isOffPath =
    record.status === "awaiting_eligibility_decision" ||
    record.status === "alternative_chosen" ||
    record.status === "declined_alternative" ||
    record.status === "subscription_cancelled";
  const currentIdx = isOffPath
    ? order.indexOf("zuora_subscription_created")
    : order.indexOf(record.status);

  return (
    <div className="rounded-xl border border-white/10 bg-stream-dark p-5">
      <h3 className="text-sm font-semibold uppercase tracking-wider text-white/60">
        Orchestration status
      </h3>
      <p className="mt-1 text-sm text-white/80">{labels[record.status]}</p>
      <ol className="mt-4 space-y-2">
        {order.map((s, i) => (
          <li key={s} className="flex items-center gap-3 text-sm">
            <span
              className={clsx(
                "flex h-6 w-6 items-center justify-center rounded-full border text-xs",
                record.status === "failed" && i > currentIdx
                  ? "border-red-500/40 bg-red-500/10 text-red-300"
                  : i <= currentIdx
                    ? "border-stream-blue bg-stream-blue/30 text-white"
                    : "border-white/20 bg-white/5 text-white/40"
              )}
            >
              {i <= currentIdx ? "✓" : i + 1}
            </span>
            <span className={i <= currentIdx ? "text-white" : "text-white/50"}>{labels[s]}</span>
          </li>
        ))}
      </ol>
      {record.status === "failed" && record.errorMessage && (
        <div className="mt-4 rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">
          {record.errorMessage}
        </div>
      )}
    </div>
  );
}

function HandoffPanel({ record }: { record: SignupRecord }) {
  return (
    <div className="rounded-xl border border-white/10 bg-stream-dark p-5">
      <h3 className="text-sm font-semibold uppercase tracking-wider text-white/60">
        Stripe → Zuora handoff
      </h3>
      <p className="mt-1 text-sm text-white/60">
        Live IDs from this signup. Stripe was used for payment method capture only;
        Zuora now owns the subscription.
      </p>
      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <Section title="Stripe">
          <KV k="Customer" v={record.stripeCustomerId} mono />
          <KV k="Checkout Session" v={record.stripeCheckoutSessionId} mono />
          <KV k="Setup Intent" v={record.stripeSetupIntentId} mono />
          <KV k="Payment Method" v={record.stripePaymentMethodId} mono />
          <KV
            k="Card"
            v={
              record.stripeCardBrand
                ? `${record.stripeCardBrand} ****${record.stripeCardLast4} ${record.stripeCardExpMonth ?? ""}/${record.stripeCardExpYear ?? ""}`
                : "—"
            }
          />
          <KV k="Fingerprint" v={record.stripeCardFingerprint} mono />
          <KV k="Charge ID" v={record.stripeChargeId} mono />
          <KV k="PaymentIntent" v={record.stripePaymentIntentId} mono />
        </Section>
        <Section title="Zuora">
          <KV k="Account ID" v={record.zuoraAccountId} mono />
          <KV k="Account #" v={record.zuoraAccountNumber} mono />
          <KV k="Payment Method ID" v={record.zuoraPaymentMethodId} mono />
          <KV
            k="Fingerprint__c"
            v={
              record.zuoraFingerprintWritten
                ? `${record.stripeCardFingerprint ?? "—"} (written)`
                : record.stripeCardFingerprint
                  ? `${record.stripeCardFingerprint} (pending)`
                  : null
            }
            mono
          />
          <KV k="Subscription #" v={record.zuoraSubscriptionNumber || record.zuoraSubscriptionId} mono />
          <KV k="Order #" v={record.zuoraOrderNumber} mono />
          <KV k="Invoice #" v={record.zuoraInvoiceNumber} mono />
          <KV
            k="Invoice Amount"
            v={record.zuoraInvoiceAmount != null ? `A$${record.zuoraInvoiceAmount.toFixed(2)} AUD` : null}
          />
          <KV k="Payment #" v={record.zuoraPaymentNumber} mono />
          <KV k="Payment Status" v={record.zuoraPaymentStatus} />
          <KV k="Gateway" v={record.zuoraGatewayUsed} />
          <KV
            k="Collection Path"
            v={
              record.paymentCollectionPath === "gateway"
                ? "Zuora → Stripe gateway (canonical)"
                : record.paymentCollectionPath === "external"
                  ? "Stripe direct + Zuora External payment (fallback)"
                  : null
            }
          />
        </Section>
      </div>

      {record.zuoraPaymentMethodMappingRecords && record.zuoraPaymentMethodMappingRecords.length > 0 && (
        <div className="mt-4 rounded-xl border border-stream-blue/40 bg-stream-blue/5 p-4">
          <h4 className="text-sm font-semibold uppercase tracking-wider text-stream-blue">
            paymentMethodMapping custom object
          </h4>
          <p className="mt-1 text-xs text-white/60">
            One row inserted per orchestration run. Acts as an append-only audit log
            tying the Stripe customer/PM/fingerprint to the Zuora account/subscription.
            Also powers the new-member-offer eligibility check.
          </p>
          <ol className="mt-3 space-y-1.5 text-xs">
            {record.zuoraPaymentMethodMappingRecords.map((m) => (
              <li key={m.recordId} className="flex flex-wrap items-baseline gap-2">
                <span className="rounded bg-stream-blue/20 px-2 py-0.5 font-bold text-stream-blue">
                  v{m.version}
                </span>
                <span className="font-mono text-white/80">{m.recordId}</span>
                <span className="ml-auto text-white/40">
                  {new Date(m.recordedAt).toLocaleTimeString()}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {record.newMemberEligibility && (
        <NewMemberEligibilityPanel record={record} />
      )}

      {record.zuoraMockMode && (
        <div className="mt-4 rounded-md border border-stream-gold/50 bg-stream-gold/10 p-3 text-sm text-stream-gold">
          POC notice: Zuora used a non-Stripe gateway as a fallback. Stripe tokens were
          stored as references on the Zuora payment method but the gateway will not be
          able to charge them. Configure a real Zuora Stripe v2 gateway for production.
        </div>
      )}

      {record.zuoraInvoiceNumber && !record.stripeChargeId && (
        <div className="mt-4 rounded-md border border-yellow-500/40 bg-yellow-500/10 p-3 text-sm text-yellow-200">
          <strong>Invoice posted, payment not collected.</strong> See the
          orchestrator log below for the gateway response. Click{" "}
          <em>Retry orchestration</em> on the admin page after fixing the
          gateway connection to charge this invoice.
        </div>
      )}
    </div>
  );
}

function LogPanel({ record }: { record: SignupRecord }) {
  return (
    <details className="rounded-xl border border-white/10 bg-stream-dark p-5">
      <summary className="cursor-pointer text-sm font-semibold text-white/80">
        Orchestrator log ({record.log.length})
      </summary>
      <ol className="mt-3 space-y-1 font-mono text-xs">
        {record.log.map((l, i) => (
          <li
            key={i}
            className={clsx(
              "flex gap-2 border-l-2 pl-2",
              l.level === "error" && "border-red-500 text-red-300",
              l.level === "warn" && "border-yellow-500 text-yellow-200",
              l.level === "info" && "border-white/20 text-white/80"
            )}
          >
            <span className="text-white/40">{l.at.slice(11, 19)}</span>
            <span className="text-white/50">{l.step}</span>
            <span>{l.message}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-white/10 bg-stream-card/60 p-4">
      <h4 className="text-sm font-semibold uppercase tracking-wider text-white/60">{title}</h4>
      <dl className="mt-2 space-y-1.5">{children}</dl>
    </div>
  );
}

function KV({ k, v, mono }: { k: string; v?: string | null; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-xs text-white/50">{k}</dt>
      <dd
        className={clsx(
          "max-w-[60%] truncate text-right text-xs text-white",
          mono && "font-mono"
        )}
        title={v ?? undefined}
      >
        {v || "—"}
      </dd>
    </div>
  );
}

// ----------------------------------------------------------------------------
// New-Member upsell — eligibility result panel + decision modal
// ----------------------------------------------------------------------------

function NewMemberEligibilityPanel({ record }: { record: SignupRecord }) {
  const e = record.newMemberEligibility;
  if (!e) return null;
  const tone =
    e === "eligible" || e === "decided_fallback"
      ? "border-emerald-500/40 bg-emerald-500/5 text-emerald-200"
      : e === "decided_decline"
        ? "border-white/20 bg-white/5 text-white/70"
        : "border-stream-gold/40 bg-stream-gold/10 text-stream-gold";
  const labels: Record<NonNullable<SignupRecord["newMemberEligibility"]>, string> = {
    eligible: "Eligible — new card holder, free trial activated.",
    not_eligible: "Offer already claimed on this card. Awaiting customer decision.",
    decided_fallback: `Customer chose an alternative plan${
      record.newMemberFallbackPlan ? ` (${record.newMemberFallbackPlan})` : ""
    }${record.newMemberFallbackSportAddon ? " + Sport" : ""}.`,
    decided_decline: "Customer chose 'maybe later' — subscription cancelled.",
  };
  return (
    <div className={clsx("mt-4 rounded-xl border p-4 text-xs", tone)}>
      <h4 className="text-sm font-semibold uppercase tracking-wider">
        New-member offer eligibility
      </h4>
      <p className="mt-1">{labels[e]}</p>
      {record.newMemberMatchingRecordIds && record.newMemberMatchingRecordIds.length > 0 && (
        <p className="mt-1 font-mono">
          Matched {record.newMemberMatchingRecordIds.length} prior record(s):{" "}
          {record.newMemberMatchingRecordIds
            .slice(0, 3)
            .map((id) => id.slice(0, 8))
            .join(", ")}
          {record.newMemberMatchingRecordIds.length > 3 ? ", …" : ""}
        </p>
      )}
    </div>
  );
}

function EligibilityModal({
  record,
  onOptimisticDismiss,
  onError,
  onResolved,
}: {
  record: SignupRecord;
  /** Hide the modal immediately on click - background work continues. */
  onOptimisticDismiss: () => void;
  /** Background POST failed - re-show this modal with the error. */
  onError: () => void;
  /** Trigger a re-poll of the signup record. */
  onResolved: () => void;
}) {
  const [plan, setPlan] = useState<RegularPlanKey>("standard");
  const [sport, setSport] = useState<boolean>(record.sportAddon);
  const [error, setError] = useState<string | null>(null);

  const selected = STREAMCO_PLANS.find((p) => p.id === plan)!;
  const total = selected.priceAud + (sport ? STREAMCO_SPORT_ADDON.priceAud : 0);

  function decide(payload:
    | { choice: "fallback"; plan: RegularPlanKey; sportAddon: boolean }
    | { choice: "decline" }
  ) {
    // Optimistic flow: dismiss the modal and resume polling immediately.
    // The orchestrator's modify-order/cancel work runs in the background;
    // the success-page poll picks up the eventual completed status. If the
    // POST itself errors out we re-open the modal with the failure text.
    setError(null);
    onOptimisticDismiss();
    onResolved();

    void fetch(`/api/signup/${record.id}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (r) => {
        if (!r.ok) {
          const text = await r.text();
          throw new Error(`Server ${r.status}: ${text.slice(0, 250)}`);
        }
        // Already optimistically updated - just nudge the poll once more
        // so the final status lands as fast as possible.
        onResolved();
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err));
        onError();
      });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur sm:items-center">
      <div className="w-full max-w-2xl rounded-3xl border border-stream-gold/40 bg-stream-card shadow-2xl">
        <div className="border-b border-white/10 p-6">
          <span className="pill border-stream-gold/60 bg-stream-gold/15 text-stream-gold">
            Offer already claimed
          </span>
          <h2 className="mt-3 text-2xl font-black sm:text-3xl">
            Sorry — this offer has been claimed on this card already
          </h2>
          <p className="mt-2 text-sm text-white/70">
            We haven&apos;t taken any payment. Would you like to pick one of
            the offers below?
          </p>
        </div>

        <div className="space-y-4 p-6">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {STREAMCO_PLANS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPlan(p.id)}
                className={clsx(
                  "rounded-2xl border p-4 text-left transition-all",
                  plan === p.id
                    ? "border-stream-blue ring-2 ring-stream-blue/40"
                    : "border-white/10 hover:border-white/30"
                )}
              >
                <div className="flex items-center justify-between">
                  <span className="text-base font-bold">StreamCo {p.name}</span>
                  {p.id === "standard" && (
                    <span className="pill border-stream-blue/60 bg-stream-blue/15 text-stream-blue">
                      Most popular
                    </span>
                  )}
                </div>
                <div className="mt-1 text-xs text-white/60">{p.tagline}</div>
                <div className="mt-3 text-2xl font-black">A${p.priceAud}</div>
                <div className="text-xs text-white/50">/ month</div>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setSport((s) => !s)}
            className={clsx(
              "flex w-full items-center justify-between gap-4 rounded-xl border p-3 text-left transition-all",
              sport ? "border-stream-gold/70 bg-stream-gold/10" : "border-white/10 hover:border-white/30"
            )}
          >
            <div className="text-sm">
              <span className="font-semibold">{STREAMCO_SPORT_ADDON.name}</span>
              <span className="ml-2 text-xs text-white/60">
                {STREAMCO_SPORT_ADDON.tagline}
              </span>
            </div>
            <div className="text-right text-sm">
              <div className="font-bold">+A${STREAMCO_SPORT_ADDON.priceAud}</div>
              <div className="text-xs text-white/50">{sport ? "Added" : "Add"}</div>
            </div>
          </button>

          <div className="flex items-center justify-between rounded-xl bg-stream-dark p-3 text-sm">
            <span className="text-white/70">Total per month</span>
            <span className="text-lg font-bold">A${total.toFixed(2)}</span>
          </div>

          {error && (
            <div className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200">
              {error}
            </div>
          )}

          <div className="flex flex-col gap-2 pt-2 sm:flex-row">
            <button
              type="button"
              onClick={() =>
                decide({ choice: "fallback", plan, sportAddon: sport })
              }
              className="btn-stream flex-1 text-base"
            >
              Continue with StreamCo {selected.name}
            </button>
            <button
              type="button"
              onClick={() => decide({ choice: "decline" })}
              className="btn-stream-ghost flex-1 text-base"
            >
              Maybe later
            </button>
          </div>
          <p className="text-center text-xs text-white/40">
            No charge until you confirm a plan.
          </p>
        </div>
      </div>
    </div>
  );
}
