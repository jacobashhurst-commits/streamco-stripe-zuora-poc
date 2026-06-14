import { Suspense } from "react";
import { NEW_MEMBER_OFFER, STREAMCO_PLANS, STREAMCO_SPORT_ADDON } from "@/lib/config";
import { CheckoutClient } from "./CheckoutClient";

export const dynamic = "force-dynamic";

export default function CheckoutPage() {
  return (
    <div className="mx-auto max-w-4xl px-6 pb-16 pt-28">
      <header className="mb-8 text-center">
        <h1 className="text-3xl font-bold sm:text-4xl">Sign up to StreamCo</h1>
        <p className="mx-auto mt-2 max-w-xl text-white/70">
          Pick a plan, add Sport if you want, and Stripe will collect your payment method.
          Zuora will create your billing account and own the subscription from here.
        </p>
      </header>
      <Suspense fallback={<div className="text-white/60">Loading…</div>}>
        <CheckoutClient
          plans={STREAMCO_PLANS}
          sportAddon={STREAMCO_SPORT_ADDON}
          newMemberOffer={NEW_MEMBER_OFFER}
        />
      </Suspense>
    </div>
  );
}
