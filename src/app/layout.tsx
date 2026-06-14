import type { Metadata } from "next";
import "./globals.css";
import { StreamCoHeader } from "@/components/StreamCoHeader";
import { PocBanner } from "@/components/PocBanner";

export const metadata: Metadata = {
  title: "StreamCo - The Biggest Deal in Entertainment",
  description: "StreamCo x Zuora migration POC. Stripe checkout, Zuora billing.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-AU">
      <body className="min-h-screen bg-black text-white">
        <PocBanner />
        <div className="relative">
          <StreamCoHeader />
          <main>{children}</main>
        </div>
        <footer className="border-t border-white/10 px-6 py-10 text-center text-xs text-white/40">
          <div className="mx-auto max-w-5xl space-y-1">
            <p>
              StreamCo x Zuora migration POC. Stripe is used for payment method capture only.
              Zuora owns the billing relationship.
            </p>
            <p>© StreamCo Entertainment Pty Ltd. All rights reserved. (Demo content - not affiliated.)</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
