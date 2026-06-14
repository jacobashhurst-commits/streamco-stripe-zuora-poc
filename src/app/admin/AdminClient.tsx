"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { SignupRecord } from "@/lib/types";
import clsx from "@/lib/clsx";

interface HealthResponse {
  ok: boolean;
  appBaseUrl: string;
  readiness: {
    stripe: { ok: boolean; missing: string[] };
    zuora: { ok: boolean; missing: string[] };
  };
  stripe: { connected: boolean; account?: string; error?: string };
  zuora: { connected: boolean; detail: string };
  gateway: {
    name?: string;
    type?: string;
    isStripeGateway?: boolean;
    fallbackUsed?: boolean;
    warning?: string;
    error?: string;
  } | null;
}

export function AdminClient() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [signups, setSignups] = useState<SignupRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);

  async function load() {
    try {
      const [h, s] = await Promise.all([
        fetch("/api/health").then((r) => r.json()),
        fetch("/api/signups?limit=50").then((r) => r.json()),
      ]);
      setHealth(h);
      setSignups(s.signups || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);

  async function retry(id: string) {
    setRetrying(id);
    try {
      await fetch(`/api/signup/${id}/retry`, { method: "POST" });
      await load();
    } finally {
      setRetrying(null);
    }
  }

  if (error) {
    return <div className="card-stream border-red-500/40">Error: {error}</div>;
  }

  return (
    <div className="space-y-8">
      {health && <HealthGrid health={health} />}

      <section className="card-stream">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-bold">Recent signups</h2>
          <span className="text-xs text-white/50">{signups.length} total</span>
        </div>
        {signups.length === 0 && (
          <p className="text-sm text-white/60">
            No signups yet. <Link href="/" className="underline">Run the demo</Link>.
          </p>
        )}
        <div className="space-y-3">
          {signups.map((s) => (
            <SignupRow key={s.id} record={s} onRetry={retry} retrying={retrying === s.id} />
          ))}
        </div>
      </section>
    </div>
  );
}

function HealthGrid({ health }: { health: HealthResponse }) {
  const tiles = [
    {
      title: "Environment",
      status: health.readiness.stripe.ok && health.readiness.zuora.ok,
      lines: [
        `App base URL: ${health.appBaseUrl}`,
        ...health.readiness.stripe.missing.map((m) => `Missing Stripe: ${m}`),
        ...health.readiness.zuora.missing.map((m) => `Missing Zuora: ${m}`),
        health.readiness.stripe.ok && health.readiness.zuora.ok ? "All required env vars present." : "",
      ].filter(Boolean),
    },
    {
      title: "Stripe",
      status: health.stripe.connected,
      lines: [
        health.stripe.connected
          ? `Connected: ${health.stripe.account}`
          : health.stripe.error ?? "Not connected.",
      ],
    },
    {
      title: "Zuora",
      status: health.zuora.connected,
      lines: [health.zuora.detail],
    },
    {
      title: "Zuora gateway",
      status: Boolean(health.gateway?.isStripeGateway),
      lines: health.gateway
        ? [
            `Name: ${health.gateway.name ?? "—"}`,
            `Type: ${health.gateway.type ?? "—"}`,
            health.gateway.warning ?? "",
            health.gateway.error ?? "",
          ].filter(Boolean)
        : ["No gateway info."],
      warningOverride: health.gateway?.fallbackUsed === true,
    },
  ];
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
      {tiles.map((t) => (
        <div
          key={t.title}
          className={clsx(
            "card-stream",
            t.warningOverride
              ? "border-stream-gold/50"
              : t.status
                ? "border-emerald-500/40"
                : "border-red-500/40"
          )}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-white/60">
              {t.title}
            </h3>
            <span
              className={clsx(
                "pill",
                t.warningOverride
                  ? "border-stream-gold/60 bg-stream-gold/15 text-stream-gold"
                  : t.status
                    ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-300"
                    : "border-red-500/60 bg-red-500/15 text-red-300"
              )}
            >
              {t.warningOverride ? "Warning" : t.status ? "OK" : "Issue"}
            </span>
          </div>
          <ul className="mt-3 space-y-1 text-xs text-white/70">
            {t.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function SignupRow({
  record,
  onRetry,
  retrying,
}: {
  record: SignupRecord;
  onRetry: (id: string) => void;
  retrying: boolean;
}) {
  return (
    <details className="rounded-lg border border-white/10 bg-stream-dark p-4">
      <summary className="flex cursor-pointer flex-wrap items-center gap-3 text-sm">
        <span
          className={clsx(
            "pill",
            record.status === "complete"
              ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-300"
              : record.status === "failed"
                ? "border-red-500/60 bg-red-500/10 text-red-300"
                : record.status === "awaiting_eligibility_decision"
                  ? "border-stream-gold/60 bg-stream-gold/10 text-stream-gold"
                  : record.status === "declined_alternative"
                    ? "border-white/30 bg-white/5 text-white/60"
                    : "border-white/20 bg-white/5 text-white/70"
          )}
        >
          {record.status}
        </span>
        <span className="font-semibold">{record.email}</span>
        <span className="text-white/50">
          {record.selectedPlan}{record.sportAddon ? " + sport" : ""}
        </span>
        <span className="ml-auto text-xs text-white/40">{record.createdAt.slice(0, 19).replace("T", " ")}</span>
      </summary>
      <dl className="mt-3 grid grid-cols-1 gap-2 text-xs text-white/80 md:grid-cols-2">
        <Field k="Signup ID" v={record.id} />
        <Field k="Source" v={record.source} />
        <Field k="Stripe Customer" v={record.stripeCustomerId} />
        <Field k="Stripe Payment Method" v={record.stripePaymentMethodId} />
        <Field k="Stripe Fingerprint" v={record.stripeCardFingerprint} />
        <Field k="Stripe Charge" v={record.stripeChargeId} />
        <Field k="Stripe PaymentIntent" v={record.stripePaymentIntentId} />
        <Field
          k="Collect path"
          v={
            record.paymentCollectionPath === "gateway"
              ? "Zuora gateway"
              : record.paymentCollectionPath === "external"
                ? "Stripe direct + Zuora External (fallback)"
                : null
          }
        />
        <Field k="Zuora Account" v={`${record.zuoraAccountNumber ?? "—"} (${record.zuoraAccountId ?? "—"})`} />
        <Field k="Zuora Subscription" v={record.zuoraSubscriptionNumber || record.zuoraSubscriptionId} />
        <Field k="Zuora Order" v={record.zuoraOrderNumber} />
        <Field
          k="Zuora Invoice"
          v={
            record.zuoraInvoiceNumber
              ? `${record.zuoraInvoiceNumber}${record.zuoraInvoiceAmount != null ? ` (A$${record.zuoraInvoiceAmount.toFixed(2)})` : ""}`
              : null
          }
        />
        <Field
          k="Zuora Payment"
          v={
            record.zuoraPaymentNumber
              ? `${record.zuoraPaymentNumber}${record.zuoraPaymentStatus ? ` ${record.zuoraPaymentStatus}` : ""}`
              : null
          }
        />
        <Field k="Gateway used" v={record.zuoraGatewayUsed} />
        <Field
          k="Fingerprint__c on Zuora PM"
          v={
            record.zuoraFingerprintWritten
              ? `${record.stripeCardFingerprint ?? "—"} (written)`
              : record.stripeCardFingerprint
                ? `${record.stripeCardFingerprint} (pending)`
                : null
          }
        />
        <Field
          k="paymentMethodMapping records"
          v={
            record.zuoraPaymentMethodMappingRecords && record.zuoraPaymentMethodMappingRecords.length > 0
              ? record.zuoraPaymentMethodMappingRecords
                  .map((m) => `v${m.version}:${m.recordId.slice(0, 8)}`)
                  .join(", ")
              : null
          }
        />
        <Field
          k="New-member eligibility"
          v={
            record.newMemberEligibility
              ? `${record.newMemberEligibility}${record.newMemberFallbackPlan ? ` → ${record.newMemberFallbackPlan}${record.newMemberFallbackSportAddon ? "+sport" : ""}` : ""}`
              : null
          }
        />
      </dl>
      {record.errorMessage && (
        <pre className="mt-2 max-h-32 overflow-auto rounded bg-red-500/10 p-2 text-[11px] text-red-200">
          {record.errorMessage}
        </pre>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          className="btn-stream-ghost !px-3 !py-1.5 text-xs"
          onClick={() => onRetry(record.id)}
          disabled={!record.stripeCheckoutSessionId || retrying}
        >
          {retrying ? "Retrying..." : "Re-run orchestrator"}
        </button>
        {record.stripeCheckoutSessionId && (
          <a
            className="btn-stream-ghost !px-3 !py-1.5 text-xs"
            target="_blank"
            href={`/success?session_id=${record.stripeCheckoutSessionId}`}
          >
            View success page
          </a>
        )}
      </div>
    </details>
  );
}

function Field({ k, v }: { k: string; v?: string | null }) {
  return (
    <div className="flex items-baseline justify-between gap-3 truncate">
      <span className="text-white/50">{k}</span>
      <span className="truncate font-mono text-white" title={v ?? undefined}>
        {v || "—"}
      </span>
    </div>
  );
}
