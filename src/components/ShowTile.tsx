import clsx from "@/lib/clsx";

export interface Show {
  title: string;
  subtitle?: string;
  badge?: string;
  /** CSS background value - gradient base, always rendered. */
  background: string;
  /** Optional remote image URL layered above the gradient. */
  imageUrl?: string;
  /** Optional overlay tint, e.g. for sport tiles. */
  overlay?: string;
  textPosition?: "bottom" | "center";
}

interface Props {
  show: Show;
  className?: string;
  rounded?: "lg" | "2xl" | "3xl" | "full";
  badgeColor?: "red" | "blue" | "white";
}

export function ShowTile({ show, className, rounded = "2xl", badgeColor = "red" }: Props) {
  const r = rounded === "full" ? "rounded-full" : `rounded-${rounded}`;
  return (
    <div
      className={clsx(
        "hero-tile relative isolate overflow-hidden border border-white/10 shadow-2xl",
        r,
        className
      )}
      style={{ background: show.background }}
    >
      {show.imageUrl && (
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: `url('${show.imageUrl}')` }}
        />
      )}
      {show.overlay && (
        <div className="absolute inset-0" style={{ background: show.overlay }} />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-black/10" />

      {show.badge && (
        <span
          className={clsx(
            "absolute left-3 top-3 z-10 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider",
            badgeColor === "red" && "bg-stream-blue text-white",
            badgeColor === "blue" && "bg-stream-blue text-white",
            badgeColor === "white" && "bg-white text-black"
          )}
        >
          {show.badge}
        </span>
      )}

      <div
        className={clsx(
          "absolute z-10 flex flex-col gap-1 px-4 pb-4",
          show.textPosition === "center"
            ? "inset-0 items-center justify-center text-center"
            : "inset-x-0 bottom-0"
        )}
      >
        {show.subtitle && (
          <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/70">
            {show.subtitle}
          </span>
        )}
        <span className="font-black uppercase leading-none tracking-tight text-white drop-shadow-lg text-2xl sm:text-3xl">
          {show.title}
        </span>
      </div>
    </div>
  );
}
