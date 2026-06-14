"use client";

import { useSearchParams } from "next/navigation";
import { SignupFlow } from "@/components/SignupFlow";
import { StripeReadinessBanner } from "@/components/StripeReadinessBanner";
import type { NewMemberOfferEntry, StreamCoPlanCatalogEntry } from "@/lib/config";

interface Props {
  plans: StreamCoPlanCatalogEntry[];
  sportAddon: { name: string; priceAud: number; tagline: string };
  newMemberOffer: NewMemberOfferEntry;
}

export function CheckoutClient({ plans, sportAddon, newMemberOffer }: Props) {
  const sp = useSearchParams();
  const email = sp.get("email") ?? "";
  return (
    <>
      <StripeReadinessBanner />
      <SignupFlow
        plans={plans}
        sportAddon={sportAddon}
        newMemberOffer={newMemberOffer}
        initialEmail={email}
      />
    </>
  );
}
