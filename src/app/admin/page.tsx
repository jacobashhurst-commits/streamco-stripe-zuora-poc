import { AdminClient } from "./AdminClient";

export const dynamic = "force-dynamic";

export default function AdminPage() {
  return (
    <div className="mx-auto max-w-6xl px-6 pb-12 pt-28">
      <header className="mb-8">
        <h1 className="text-3xl font-bold">Admin / Debug</h1>
        <p className="mt-1 text-white/60">
          Environment readiness, Stripe connectivity, Zuora gateway resolution, and
          recent signups for this POC.
        </p>
      </header>
      <AdminClient />
    </div>
  );
}
