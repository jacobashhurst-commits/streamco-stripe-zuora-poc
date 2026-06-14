import Link from "next/link";

export function PocBanner() {
  return (
    <div className="relative z-40 border-b border-stream-blue/40 bg-gradient-to-r from-stream-blue/30 via-stream-blue/15 to-transparent px-4 py-1.5 text-center text-[11px] text-white/90">
      <span className="pill mr-2 border-stream-blue/60 bg-stream-blue/30">POC</span>
      StreamCo x Zuora migration demo. Stripe captures payment methods only — Zuora owns the
      billing relationship.{" "}
      <Link href="/admin" className="underline hover:text-white">
        Open admin
      </Link>
    </div>
  );
}
