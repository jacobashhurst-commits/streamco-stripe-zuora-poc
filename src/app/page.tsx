import Link from "next/link";
import { ShowTile } from "@/components/ShowTile";
import { HomeEmailCapture } from "@/components/HomeEmailCapture";
import { DevicesGraphic } from "@/components/DevicesGraphic";
import { HERO_SHOWS, ORIGINAL_SHOWS, SPORT_TILES } from "@/lib/shows";

export default function HomePage() {
  return (
    <div className="overflow-hidden">
      {/* HERO */}
      <section className="relative pt-24">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 bg-stream-hero"
        />
        <div className="mx-auto max-w-6xl px-4 pb-2 pt-6 sm:pt-10">
          <div className="grid grid-cols-3 items-end gap-3 sm:gap-5">
            <ShowTile
              show={HERO_SHOWS[0]}
              className="aspect-[3/4] translate-y-3 sm:translate-y-6"
              rounded="2xl"
            />
            <ShowTile
              show={HERO_SHOWS[1]}
              className="aspect-[3/4] sm:scale-110"
              rounded="2xl"
            />
            <ShowTile
              show={HERO_SHOWS[2]}
              className="aspect-[3/4] translate-y-3 sm:translate-y-6"
              rounded="2xl"
            />
          </div>
        </div>

        <div className="mx-auto max-w-3xl px-6 pb-16 pt-12 text-center">
          <div className="mb-6 flex justify-center">
            <span className="stream-wordmark text-5xl text-white sm:text-6xl">
              sta<span className="text-white">n.</span>
            </span>
          </div>
          <h1 className="text-3xl font-bold leading-tight tracking-tight sm:text-4xl">
            The Biggest Deal in Entertainment
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-sm text-white/70 sm:text-base">
            Discover StreamCo&apos;s huge line-up of new &amp; exclusive TV series, unrivalled
            Originals and Sport.
          </p>
          <div className="mt-8">
            <HomeEmailCapture />
          </div>
        </div>
      </section>

      {/* STREAM ANYWHERE */}
      <section className="border-t border-white/5 bg-stream-dark/60 px-6 py-16">
        <div className="mx-auto max-w-5xl">
          <h2 className="mb-10 text-center text-3xl font-bold sm:text-4xl">
            Stream anytime, anywhere.
          </h2>
          <div className="grid grid-cols-1 items-center gap-10 md:grid-cols-2">
            <DevicesGraphic className="mx-auto w-full max-w-md" />
            <ul className="space-y-4 text-base text-white/85">
              <Bullet>The biggest new &amp; exclusive TV series &amp; movies — all with no ads.</Bullet>
              <Bullet>World-class sport any time, anywhere, with no ad-breaks in play when you add on StreamCo Sport.</Bullet>
              <Bullet>Stream in HD, 4K, or watch offline.</Bullet>
              <Bullet>Watch on TV, phone, tablet and laptop — up to 4 screens at once.</Bullet>
            </ul>
          </div>
        </div>
      </section>

      {/* ORIGINALS HERO */}
      <section className="relative isolate overflow-hidden border-t border-white/5">
        <div
          aria-hidden
          className="absolute inset-0 -z-10"
          style={{
            background:
              "linear-gradient(180deg, #0a0410 0%, #1a1d2a 50%, #050810 100%), radial-gradient(ellipse at 70% 30%, rgba(180,90,40,0.35), transparent 55%)",
          }}
        />
        <div className="mx-auto max-w-6xl px-6 py-16">
          <div className="max-w-xl">
            <h2 className="text-3xl font-bold leading-tight sm:text-4xl">
              Watch the latest TV series, blockbuster movies and StreamCo Originals.
            </h2>
            <p className="mt-3 text-sm text-white/70">
              Browse global exclusives, irresistible StreamCo Originals from iconic TV makers,
              or pick something the whole family can watch from a range of kids&apos;
              entertainment.
            </p>
            <p className="mt-2 text-xs text-white/50">
              *Advertised as &quot;most popular&quot; - selection only on StreamCo.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-3 gap-3 sm:grid-cols-7">
            {ORIGINAL_SHOWS.map((show) => (
              <ShowTile
                key={show.title}
                show={show}
                rounded="lg"
                className="aspect-[2/3]"
              />
            ))}
          </div>
          <div className="mt-8 flex justify-center">
            <Link href="/checkout" className="btn-stream-ghost text-sm">
              Browse all
            </Link>
          </div>
        </div>
      </section>

      {/* STREAMCO SPORT */}
      <section className="relative isolate overflow-hidden border-t border-white/5 bg-stream-dark/80 py-16">
        <div className="mx-auto max-w-6xl px-6">
          <header className="text-center">
            <div className="inline-flex items-center gap-1 rounded-md bg-white/95 px-3 py-1 text-black">
              <span className="stream-wordmark text-xl">sta<span className="text-black">n.</span></span>
              <span className="text-[10px] font-bold uppercase tracking-[0.2em]">Sport</span>
            </div>
            <h2 className="mt-4 text-3xl font-bold sm:text-4xl">
              The Home of Football, Rugby, Tennis &amp; more.
            </h2>
            <p className="mt-2 text-sm text-white/70">
              Add on StreamCo Sport to watch live &amp; on demand.
            </p>
          </header>

          <div className="mt-10 grid grid-cols-2 gap-4 md:grid-cols-4">
            {SPORT_TILES.map((s) => (
              <ShowTile key={s.title} show={s} rounded="2xl" className="aspect-[16/10]" />
            ))}
          </div>

          <div className="mt-10 flex justify-center">
            <Link href="/checkout" className="btn-stream">
              Add StreamCo Sport in checkout
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

function Bullet({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <svg
        className="mt-1 h-4 w-4 flex-shrink-0 text-stream-blue"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M5 12l5 5L20 7" />
      </svg>
      <span>{children}</span>
    </li>
  );
}
