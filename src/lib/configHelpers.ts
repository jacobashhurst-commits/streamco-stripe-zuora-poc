/**
 * Predicates we want available on both server and client without
 * importing the full config object (which reads server-only secrets).
 */

export function isPlaceholderStripeKey(key: string | undefined | null): boolean {
  if (!key) return true;
  const k = key.trim().toLowerCase();
  return (
    k === "" ||
    k.endsWith("replace_me") ||
    k.endsWith("replaceme") ||
    k === "sk_test_replace_me" ||
    k === "pk_test_replace_me"
  );
}
