// pg already treats these modes as verify-full (encrypted, certificate checked), but
// warns that a future version will weaken them. Naming verify-full keeps the check.
const WEAKENING_MODES = new Set(["prefer", "require", "verify-ca"]);

export function strictDatabaseUrl(connectionString: string): string {
  const url = new URL(connectionString);
  if (!WEAKENING_MODES.has(url.searchParams.get("sslmode") ?? "")) return connectionString;
  url.searchParams.set("sslmode", "verify-full");
  return url.href;
}
