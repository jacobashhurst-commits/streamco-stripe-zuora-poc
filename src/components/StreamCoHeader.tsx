import Link from "next/link";

export function StreamCoHeader() {
  return (
    <header className="absolute inset-x-0 top-0 z-30 px-6 py-4">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-2">
          <span className="stream-wordmark text-3xl">
            sta<span className="text-white">n.</span>
          </span>
        </Link>

        <Link
          href="/checkout"
          className="hidden items-center gap-3 rounded-full border border-white/20 bg-black/40 px-4 py-1.5 text-xs text-white/90 backdrop-blur transition-colors hover:bg-black/60 sm:inline-flex"
        >
          <span className="text-white/60">UEFA Champions League</span>
          <span className="font-semibold">Round of 16</span>
          <span className="rounded-full bg-stream-blue px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider">
            More info
          </span>
        </Link>

        <nav className="flex items-center gap-3 text-sm font-medium">
          <Link href="/admin" className="hidden text-white/70 hover:text-white sm:inline">
            Admin
          </Link>
          <button className="text-white/90 hover:text-white">Log in</button>
          <Link
            href="/checkout"
            className="rounded-full bg-stream-blue px-4 py-1.5 font-semibold text-white shadow-[0_2px_10px_rgba(0,102,255,0.45)] hover:bg-stream-blueHover"
          >
            Sign up
          </Link>
        </nav>
      </div>
    </header>
  );
}
