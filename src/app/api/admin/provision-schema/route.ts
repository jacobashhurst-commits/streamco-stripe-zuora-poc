import { NextResponse } from "next/server";
import {
  ensureMappingSchema,
  PAYMENT_METHOD_MAPPING_OBJECT_NAME,
} from "@/services/zuoraCustomObject";

/**
 * On-demand provisioner for the paymentMethodMapping custom object schema
 * in Zuora.
 *
 * The orchestrator also calls ensureMappingSchema() before its first
 * record write, so this route exists primarily as a manual / admin lever:
 *  - run it once at deploy time so the very first signup doesn't pay the
 *    schema-creation latency, and
 *  - confirm via the response payload that the schema landed.
 *
 * GET  /api/admin/provision-schema  (idempotent; safe to hit any number of times)
 * POST /api/admin/provision-schema  (same behaviour - convenience for cURL)
 */
async function run() {
  try {
    const result = await ensureMappingSchema();
    return NextResponse.json({
      ok: true,
      object: PAYMENT_METHOD_MAPPING_OBJECT_NAME,
      ...result,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        object: PAYMENT_METHOD_MAPPING_OBJECT_NAME,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}

export async function GET() {
  return run();
}
export async function POST() {
  return run();
}
