import { NextResponse } from "next/server";
import { getSignup } from "@/lib/store";
import {
  applyEligibilityDecision,
  type EligibilityDecision,
} from "@/services/signupOrchestrator";
import type { RegularPlanKey } from "@/lib/types";

const REGULAR_PLANS: ReadonlyArray<RegularPlanKey> = ["basic", "standard", "premium"];

/**
 * Resume a signup that's parked at `awaiting_eligibility_decision`.
 *
 * Body shape:
 *   { "choice": "fallback", "plan": "basic"|"standard"|"premium", "sportAddon": boolean }
 *   { "choice": "decline" }
 *
 * Behaviour:
 *  - fallback : modifies the existing Zuora subscription (RemoveProduct on
 *               the new-member offer rate plan + AddProduct on the chosen
 *               regular plan + optional sport addon), sets Subscription
 *               Notes to mark the upsell origin, then bills + collects.
 *  - decline  : cancels the Zuora subscription, keeps the account + PM,
 *               marks the signup `declined_alternative` locally.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const signup = getSignup(id);
  if (!signup) {
    return NextResponse.json({ error: "Signup not found." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const decision = parseDecision(body);
  if (!decision) {
    return NextResponse.json(
      {
        error:
          'Body must be { "choice": "decline" } or { "choice": "fallback", "plan": "basic|standard|premium", "sportAddon": boolean }.',
      },
      { status: 400 }
    );
  }

  try {
    const result = await applyEligibilityDecision(id, decision);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

function parseDecision(body: unknown): EligibilityDecision | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (b.choice === "decline") return { choice: "decline" };
  if (b.choice === "fallback") {
    const plan = b.plan;
    const sportAddon = Boolean(b.sportAddon);
    if (typeof plan !== "string" || !REGULAR_PLANS.includes(plan as RegularPlanKey)) {
      return null;
    }
    return { choice: "fallback", plan: plan as RegularPlanKey, sportAddon };
  }
  return null;
}
