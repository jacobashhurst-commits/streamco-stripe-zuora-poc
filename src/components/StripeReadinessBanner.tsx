"use client";

import { useEffect, useState } from "react";

interface HealthSnapshot {
  stripe: { connected: boolean; placeholder?: boolean; error?: string };
  zuora: { connected: boolean; detail: string };
  gateway?: { fallbackUsed?: boolean; warning?: string } | null;
}

export function StripeReadinessBanner() {
  const [data, setData] = useState<HealthSnapshot | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function fetchOnce() {
      try {
        const r = await fetch("/api/health", { cache: "no-store" });
        if (!cancelled && r.ok) setData((await r.json()) as HealthSnapshot);
      } catch {
        /* ignore */
      }
    }
    fetchOnce();
    const t = setInterval(fetchOnce, 8000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  if (!data) return null;

  const stripeOk = data.stripe.connected;
  const stripePlaceholder = Boolean(data.stripe.placeholder);
  const gatewayWarn = Boolean(data.gateway?.fallbackUsed);

  if (stripeOk && !gatewayWarn) return null;

  return (
    <div className="mb-6 space-y-2">
      {stripePlaceholder && (
        <Notice tone="error" title="Stripe keys not configured">
          Add real test-mode keys to{" "}
          <code className="rounded bg-white/10 px-1">.env.local</code> and restart{" "}
          <code className="rounded bg-white/10 px-1">npm run dev</code>:
          <ul className="mt-2 list-disc space-y-0.5 pl-5 font-mono text-xs">
            <li>NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_…</li>
            <li>STRIPE_SECRET_KEY=sk_test_…</li>
            <li>STRIPE_WEBHOOK_SECRET=whsec_… (from `stripe listen`)</li>
          </ul>
          Get keys from{" "}
          <a
            href="https://dashboard.stripe.com/test/apikeys"
            className="underline"
            target="_blank"
            rel="noreferrer"
          >
            dashboard.stripe.com/test/apikeys
          </a>
          .
        </Notice>
      )}
      {!stripePlaceholder && !stripeOk && data.stripe.error && (
        <Notice tone="error" title="Stripe connection failed">
          {data.stripe.error}
        </Notice>
      )}
      {gatewayWarn && (
        <Notice tone="warning" title="Zuora Stripe gateway not found in tenant">
          {data.gateway?.warning ??
            "Falling back to the tenant default gateway. Stripe tokens will be stored as references only - the gateway will not be able to charge them in production."}
        </Notice>
      )}
    </div>
  );
}

function Notice({
  tone,
  title,
  children,
}: {
  tone: "error" | "warning";
  title: string;
  children: React.ReactNode;
}) {
  const cls =
    tone === "error"
      ? "border-red-500/40 bg-red-500/10 text-red-100"
      : "border-stream-gold/50 bg-stream-gold/10 text-stream-gold";
  return (
    <div className={`rounded-xl border px-4 py-3 text-sm ${cls}`}>
      <div className="font-semibold">{title}</div>
      <div className="mt-1 text-white/80">{children}</div>
    </div>
  );
}
