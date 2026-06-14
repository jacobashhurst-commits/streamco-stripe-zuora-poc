"use client";

import type { StreamCoPlanCatalogEntry } from "@/lib/config";
import clsx from "@/lib/clsx";

interface Props {
  plan: StreamCoPlanCatalogEntry;
  selected: boolean;
  recommended?: boolean;
  onSelect: () => void;
}

export function PlanCard({ plan, selected, recommended, onSelect }: Props) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={clsx(
        "card-stream relative flex w-full flex-col items-start gap-3 text-left transition-all",
        selected
          ? "border-stream-red ring-2 ring-stream-red/60"
          : "hover:border-white/30 hover:bg-stream-card"
      )}
    >
      {recommended && (
        <span className="absolute -top-3 left-4 rounded-full bg-stream-red px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-white">
          Most popular
        </span>
      )}
      <div className="flex w-full items-baseline justify-between">
        <h3 className="text-2xl font-bold">{plan.name}</h3>
        <div className="text-right">
          <div className="text-3xl font-bold">
            <span className="text-base font-medium text-white/60">A$</span>
            {plan.priceAud}
          </div>
          <div className="text-xs text-white/50">/ month</div>
        </div>
      </div>
      <p className="text-sm text-white/60">{plan.tagline}</p>
      <ul className="mt-2 space-y-1.5 text-sm text-white/80">
        {plan.features.map((f) => (
          <li key={f} className="flex items-start gap-2">
            <span className={clsx("mt-1 h-1.5 w-1.5 rounded-full", selected ? "bg-stream-red" : "bg-white/40")} />
            {f}
          </li>
        ))}
      </ul>
      <div
        className={clsx(
          "mt-4 w-full rounded-md border px-4 py-2 text-center text-xs font-semibold uppercase tracking-wider",
          selected
            ? "border-stream-red bg-stream-red/20 text-white"
            : "border-white/15 text-white/60"
        )}
      >
        {selected ? "Selected" : "Choose plan"}
      </div>
    </button>
  );
}
