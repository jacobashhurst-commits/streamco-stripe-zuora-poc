import { NextResponse } from "next/server";
import { checkReadiness, config } from "@/lib/config";
import { isPlaceholderStripeKey } from "@/lib/configHelpers";
import { getStripe } from "@/services/stripe";
import { ping as zuoraPing, resolveGateway } from "@/services/zuora";

export async function GET() {
  const readiness = checkReadiness();
  const stripeKeyIsPlaceholder = isPlaceholderStripeKey(config.stripe.secretKey);

  let stripe: { connected: boolean; account?: string; error?: string; placeholder?: boolean } = {
    connected: false,
    placeholder: stripeKeyIsPlaceholder,
  };
  if (readiness.stripe.ok && !stripeKeyIsPlaceholder) {
    try {
      const acct = await getStripe().accounts.retrieve();
      stripe = { connected: true, account: acct.id, placeholder: false };
    } catch (err) {
      stripe = {
        connected: false,
        placeholder: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  let zuora: { connected: boolean; detail: string } = { connected: false, detail: "skipped" };
  let gateway: unknown = null;
  if (readiness.zuora.ok) {
    const result = await zuoraPing();
    zuora = { connected: result.ok, detail: result.detail };
    if (zuora.connected) {
      try {
        const gw = await resolveGateway();
        gateway = {
          name: gw.gateway?.name,
          type: gw.gateway?.type,
          isStripeGateway: gw.isStripeGateway,
          fallbackUsed: gw.fallbackUsed,
          warning: gw.warning,
        };
      } catch (err) {
        gateway = { error: err instanceof Error ? err.message : String(err) };
      }
    }
  }

  return NextResponse.json({
    ok: readiness.stripe.ok && readiness.zuora.ok,
    appBaseUrl: config.appBaseUrl,
    readiness,
    stripe,
    zuora,
    gateway,
  });
}
