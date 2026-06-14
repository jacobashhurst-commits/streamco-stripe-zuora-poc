import { Suspense } from "react";
import { SuccessClient } from "./SuccessClient";

export default function SuccessPage() {
  return (
    <div className="mx-auto max-w-4xl px-6 pb-16 pt-28">
      <Suspense fallback={<div className="text-white/60">Loading...</div>}>
        <SuccessClient />
      </Suspense>
    </div>
  );
}
