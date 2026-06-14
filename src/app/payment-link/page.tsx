import { STREAMCO_PLANS, STREAMCO_SPORT_ADDON } from "@/lib/config";
import { paymentLinkAvailability } from "@/services/paymentLink";
import { SignupFlow } from "@/components/SignupFlow";

export const dynamic = "force-dynamic";

export default function PaymentLinkPage() {
  const avail = paymentLinkAvailability();

  return (
    <div className="mx-auto max-w-4xl px-6 pb-12 pt-28">
      <header className="mb-6">
        <span className="pill border-stream-gold/60 bg-stream-gold/10 text-stream-gold">Demo mode</span>
        <h1 className="mt-3 text-3xl font-bold">Payment Link path</h1>
        <p className="mt-2 text-white/70">
          Stripe-hosted acquisition link; Zuora still owns billing after signup. Uses
          one-time Stripe Prices only - <strong>no Stripe Billing subscription</strong> is created.
        </p>
      </header>

      {!avail.enabled && (
        <div className="card-stream border-stream-gold/40 bg-stream-gold/5 mb-6 text-sm text-white/80">
          <strong className="text-stream-gold">Payment Link mode disabled.</strong>{" "}
          {avail.reason}
        </div>
      )}

      <SignupFlow
        plans={STREAMCO_PLANS.filter((p) => avail.perPlan[p.id])}
        sportAddon={STREAMCO_SPORT_ADDON}
        source="stream-payment-link-poc"
        ctaLabel="Generate Payment Link"
      />
    </div>
  );
}
