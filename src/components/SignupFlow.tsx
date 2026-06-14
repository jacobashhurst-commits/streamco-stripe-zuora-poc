"use client";

import { useMemo, useState } from "react";
import { PlanCard } from "./PlanCard";
import type { NewMemberOfferEntry, SelectablePlanId, StreamCoPlanCatalogEntry } from "@/lib/config";
import clsx from "@/lib/clsx";

interface Props {
  plans: StreamCoPlanCatalogEntry[];
  sportAddon: { name: string; priceAud: number; tagline: string };
  /**
   * Hero "new-member" promo (Premium content at Standard's price). Sits
   * above the regular plan ladder and is the default selection on page load.
   */
  newMemberOffer?: NewMemberOfferEntry;
  initialEmail?: string;
  initialPlan?: SelectablePlanId;
  initialSport?: boolean;
  source?: "stream-zuora-poc" | "stream-payment-link-poc";
  ctaLabel?: string;
}

export function SignupFlow({
  plans,
  sportAddon,
  newMemberOffer,
  initialEmail = "",
  initialPlan,
  initialSport = false,
  source = "stream-zuora-poc",
  ctaLabel = "Start watching now",
}: Props) {
  const defaultPlan: SelectablePlanId =
    initialPlan ?? (newMemberOffer ? "newMember" : "standard");
  const [email, setEmail] = useState(initialEmail);
  const [planId, setPlanId] = useState<SelectablePlanId>(defaultPlan);
  const [sport, setSport] = useState(initialSport);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedSummary = useMemo(() => {
    if (planId === "newMember" && newMemberOffer) {
      return {
        name: `${newMemberOffer.name} (New Member Offer)`,
        priceAud: newMemberOffer.priceAud,
      };
    }
    const p = plans.find((p) => p.id === planId)!;
    return { name: `StreamCo ${p.name}`, priceAud: p.priceAud };
  }, [planId, plans, newMemberOffer]);
  const total = selectedSummary.priceAud + (sport ? sportAddon.priceAud : 0);

  async function handleSubmit() {
    setError(null);
    if (!email || !/^[^@]+@[^@]+\.[^@]+$/.test(email)) {
      setError("Enter a valid email to continue.");
      return;
    }
    setSubmitting(true);
    try {
      const endpoint =
        source === "stream-payment-link-poc" ? "/api/payment-links/create" : "/api/checkout/create-session";
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, planId, sportAddon: sport }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        if (data?.code === "stripe_not_configured") {
          throw new Error(
            "Stripe keys aren't configured yet. See the banner above for setup steps."
          );
        }
        if (typeof data?.error === "string" && data.error.includes("Invalid API Key")) {
          throw new Error(
            "Stripe rejected the configured API key. Replace the placeholder in .env.local with a real test-mode key."
          );
        }
        throw new Error(data?.error || `Request failed (${resp.status})`);
      }
      const url: string | undefined = data.url;
      if (!url) throw new Error("Backend did not return a redirect URL.");
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-10">
      <section className="card-stream">
        {initialEmail ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-wider text-white/50">
                Signing up as
              </p>
              <p className="text-base font-semibold text-white">{email}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                const fresh = window.prompt("Use a different email", email) ?? email;
                if (fresh) setEmail(fresh);
              }}
              className="text-xs text-white/60 underline hover:text-white"
            >
              Change email
            </button>
          </div>
        ) : (
          <>
            <label className="mb-2 block text-sm font-medium text-white/80">
              Ready to watch? Enter your email to create or restart your membership.
            </label>
            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="Email address"
                className="input-stream flex-1"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <button
                className="btn-stream whitespace-nowrap"
                onClick={() => {
                  const el = document.getElementById("plans");
                  el?.scrollIntoView({ behavior: "smooth" });
                }}
              >
                Get Started &rsaquo;
              </button>
            </div>
          </>
        )}
      </section>

      {newMemberOffer && (
        <NewMemberHero
          offer={newMemberOffer}
          selected={planId === "newMember"}
          onSelect={() => setPlanId("newMember")}
        />
      )}

      <section id="plans" className="space-y-6">
        <header className="text-center">
          <h2 className="text-3xl font-bold sm:text-4xl">
            {newMemberOffer ? "Or pick another plan" : "Choose your plan"}
          </h2>
          <p className="mt-2 text-white/60">
            Cancel or change anytime. All prices in AUD, GST inclusive.
          </p>
        </header>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {plans.map((p) => (
            <PlanCard
              key={p.id}
              plan={p}
              selected={planId === p.id}
              recommended={p.id === "standard"}
              onSelect={() => setPlanId(p.id)}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={() => setSport((s) => !s)}
          className={clsx(
            "card-stream flex w-full items-center justify-between gap-4 text-left transition-all",
            sport ? "border-stream-gold/70 ring-2 ring-stream-gold/30" : "hover:border-white/30"
          )}
        >
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xl font-bold">{sportAddon.name}</span>
              <span className="pill border-stream-gold/60 bg-stream-gold/10 text-stream-gold">
                Add-on
              </span>
            </div>
            <p className="mt-1 text-sm text-white/60">{sportAddon.tagline}</p>
          </div>
          <div className="text-right">
            <div className="text-2xl font-bold">+A${sportAddon.priceAud}</div>
            <div className="text-xs text-white/50">/ month</div>
            <div
              className={clsx(
                "mt-2 inline-block rounded-md border px-3 py-1 text-xs font-semibold uppercase",
                sport ? "border-stream-gold bg-stream-gold/20 text-white" : "border-white/15 text-white/60"
              )}
            >
              {sport ? "Added" : "Add to plan"}
            </div>
          </div>
        </button>
      </section>

      <section className="card-stream">
        <h3 className="text-lg font-semibold">Order summary</h3>
        <dl className="mt-4 space-y-2 text-sm">
          <div className="flex justify-between">
            <dt className="text-white/70">{selectedSummary.name}</dt>
            <dd className="text-right">
              {planId === "newMember" && newMemberOffer ? (
                <>
                  <div>
                    <span className="font-semibold text-stream-gold">
                      Free for {newMemberOffer.trialDays} days
                    </span>
                  </div>
                  <div className="text-xs text-white/50">
                    then A${newMemberOffer.originalPriceAud.toFixed(2)} / mo
                  </div>
                </>
              ) : (
                `A$${selectedSummary.priceAud.toFixed(2)} / mo`
              )}
            </dd>
          </div>
          {sport && (
            <div className="flex justify-between">
              <dt className="text-white/70">StreamCo Sport add-on</dt>
              <dd>A${sportAddon.priceAud.toFixed(2)} / mo</dd>
            </div>
          )}
          <div className="my-2 border-t border-white/10" />
          <div className="flex items-center justify-between text-base font-semibold">
            <dt>{planId === "newMember" ? "Due today" : "Total per month"}</dt>
            <dd>A${total.toFixed(2)}</dd>
          </div>
          <p className="text-xs text-white/50">
            All prices include GST. Stripe captures your payment method; Zuora bills you and owns the subscription lifecycle.
          </p>
          {planId === "newMember" && newMemberOffer && (
            <p className="rounded-md border border-stream-gold/40 bg-stream-gold/10 p-2 text-xs text-stream-gold">
              {newMemberOffer.trialDays}-Day Free Trial: limited to first-time
              card holders. If we detect this card has signed up before,
              we&apos;ll offer you our regular plans instead — no charge taken.
            </p>
          )}
        </dl>

        {error && (
          <div className="mt-4 rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">
            {error}
          </div>
        )}

        <button
          className="btn-stream mt-6 w-full text-lg"
          disabled={submitting}
          onClick={handleSubmit}
        >
          {submitting ? "Redirecting to Stripe..." : ctaLabel}
        </button>
        <p className="mt-3 text-center text-xs text-white/40">
          Secure payment hosted by Stripe. No card details touch this app.
        </p>
      </section>
    </div>
  );
}

// ----------------------------------------------------------------------------
// New-Member Offer hero card
// ----------------------------------------------------------------------------

function NewMemberHero({
  offer,
  selected,
  onSelect,
}: {
  offer: NewMemberOfferEntry;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={clsx(
        "group relative w-full overflow-hidden rounded-3xl border bg-stream-card p-1 text-left transition-all",
        selected
          ? "border-stream-gold/80 ring-4 ring-stream-gold/30"
          : "border-stream-gold/40 hover:border-stream-gold/70"
      )}
    >
      <div className="absolute right-5 top-5 z-10">
        <span
          className={clsx(
            "inline-flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-bold transition-all",
            selected
              ? "border-stream-gold bg-stream-gold text-stream-dark"
              : "border-white/30 text-transparent group-hover:border-stream-gold/70"
          )}
          aria-hidden
        >
          ✓
        </span>
      </div>

      <div className="rounded-[20px] bg-gradient-to-br from-stream-gold/15 via-stream-card to-stream-card px-6 py-7 sm:px-9 sm:py-9">
        <div className="flex flex-wrap items-center gap-2">
          <span className="pill border-stream-gold bg-stream-gold/15 text-stream-gold">
            ✦ {offer.badge}
          </span>
          <span className="pill border-white/15 bg-white/5 text-white/70">
            New card holders only
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-6">
          <div>
            <h2 className="text-3xl font-black sm:text-4xl">
              {offer.name}{" "}
              <span className="text-stream-gold">free for {offer.trialDays} days</span>
            </h2>
            <p className="mt-2 max-w-md text-sm text-white/70 sm:text-base">
              {offer.tagline}
            </p>
          </div>
          <div className="flex flex-col items-end">
            <div className="flex items-baseline gap-2">
              <span className="text-5xl font-black text-stream-gold sm:text-6xl">
                FREE
              </span>
              <span className="text-sm text-white/60">/ {offer.trialDays} days</span>
            </div>
            <div className="mt-1 text-xs text-white/50">
              then A${offer.originalPriceAud}/mo
            </div>
          </div>
        </div>

        <ul className="mt-5 grid grid-cols-1 gap-2 text-sm text-white/80 sm:grid-cols-2">
          {offer.features.map((f) => (
            <li key={f} className="flex items-start gap-2">
              <span className="mt-0.5 text-stream-gold">✓</span>
              <span>{f}</span>
            </li>
          ))}
        </ul>

        <div className="mt-5 inline-flex items-center gap-2 text-xs text-stream-gold">
          {selected ? (
            <span className="font-semibold uppercase tracking-wider">
              Selected — confirm below
            </span>
          ) : (
            <span className="font-semibold uppercase tracking-wider">
              Tap to choose this offer
            </span>
          )}
        </div>
      </div>
    </button>
  );
}
