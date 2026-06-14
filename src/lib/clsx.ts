/** Tiny classnames helper to avoid an extra dependency. */
type Arg = string | number | false | null | undefined | Record<string, unknown> | Arg[];

export default function clsx(...args: Arg[]): string {
  const out: string[] = [];
  const walk = (a: Arg) => {
    if (!a) return;
    if (typeof a === "string" || typeof a === "number") {
      out.push(String(a));
      return;
    }
    if (Array.isArray(a)) {
      a.forEach(walk);
      return;
    }
    if (typeof a === "object") {
      for (const [k, v] of Object.entries(a)) {
        if (v) out.push(k);
      }
    }
  };
  args.forEach(walk);
  return out.join(" ");
}
