"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function HomeEmailCapture() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);

  function go(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[^@]+@[^@]+\.[^@]+$/.test(email)) {
      setError("Enter a valid email to continue.");
      return;
    }
    const qs = new URLSearchParams({ email });
    router.push(`/checkout?${qs.toString()}`);
  }

  return (
    <form onSubmit={go} className="mx-auto w-full max-w-2xl">
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="Enter your email"
          className="input-stream flex-1 text-base"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (error) setError(null);
          }}
        />
        <button type="submit" className="btn-stream whitespace-nowrap text-base">
          Start watching now
        </button>
      </div>
      {error && (
        <p className="mt-2 text-center text-sm text-red-300">{error}</p>
      )}
      <p className="mt-3 text-center text-xs text-white/50">
        By clicking Start watching now you agree to hear about new &amp; exclusive series and
        the latest updates from StreamCo. View our{" "}
        <a className="underline" href="#">Terms and Conditions</a> and{" "}
        <a className="underline" href="#">Privacy Policy</a>.
      </p>
    </form>
  );
}
