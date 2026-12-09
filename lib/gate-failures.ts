import "server-only";

import { isIPv4, isIPv6 } from "node:net";
import { sign, signingSecret } from "./signing";
import { getDb } from "./supabase";

// Limits on wrong site passwords (see lib/gate.ts), so the password can't be
// guessed by POSTing the gate's Server Action over and over. While a limit
// is reached, the gate doesn't check the password at all. Each attempt is
// counted before its password is checked, and the count is dropped if the
// password was right, so only wrong passwords count, and requests sent at
// the same moment can't all slip under a limit (see start_gate_attempt in
// 0025_gate_failures.sql). A client is an IP address; the table keeps a
// keyed hash of it, never the address.
// TODO: Say in the Privacy Policy, once there is one, that keyed hashes of
// IP addresses are kept for up to an hour to limit wrong site passwords.

/**
 * Wrong passwords one client can try per window: a few typos for someone
 * who knows the password, and at most 20 guesses an hour for anyone else.
 */
const CLIENT_LIMIT = 5;
const CLIENT_WINDOW_MS = 15 * 60 * 1000;
/**
 * Wrong passwords across everyone per window: a ceiling on guessing spread
 * over many addresses (2,400 a day at most). One client adds at most 20 an
 * hour, so it takes several networks at once to reach it, and it clears
 * within the hour once they stop. Browsers already unlocked stay unlocked.
 */
const GLOBAL_LIMIT = 100;
const GLOBAL_WINDOW_MS = 60 * 60 * 1000;

/**
 * The IP address a request came from. On Vercel, x-real-ip and
 * x-forwarded-for both hold the client's address, set by Vercel's proxy,
 * which overwrites whatever the client sent; x-real-ip is what
 * @vercel/functions' ipAddress() reads. Off Vercel, `next start` fills in
 * x-forwarded-for from the connection, but keeps one the client sent, so
 * there the limits need a proxy in front that sets these headers.
 */
function clientIp(headers: Headers): string | null {
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return headers.get("x-forwarded-for")?.split(",")[0].trim() || null;
}

/**
 * What the limits count as one client: an IPv4 address, or an IPv6
 * address's /64, since one connection usually has a whole /64 to pick
 * addresses from. Requests without a usable address share one count.
 */
function clientBucket(ip: string | null): string {
  if (!ip) return "unknown";
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped && isIPv4(mapped)) return mapped;
  if (isIPv4(ip)) return ip;
  if (!isIPv6(ip)) return "unknown";

  // Expand "::" to find the first four groups. An IPv4 tail counts as two.
  const [head, tail] = ip.split("::");
  const groups = (part: string) => (part ? part.split(":") : []);
  const width = (parts: string[]) =>
    parts.reduce((n, part) => n + (part.includes(".") ? 2 : 1), 0);
  let all = groups(head);
  if (tail !== undefined) {
    const after = groups(tail);
    const zeros = Array<string>(8 - width(all) - width(after)).fill("0");
    all = [...all, ...zeros, ...after];
  }
  const prefix = all.slice(0, 4).map((group) => parseInt(group, 16).toString(16));
  return `${prefix.join(":")}::/64`;
}

/**
 * Who the limits count this request as: HMAC-SHA256 (hex) of its client,
 * keyed by SESSION_SECRET, so the stored value can't be matched back to an
 * address without the secret. Needs SESSION_SECRET, as the gate does.
 */
export function gateClient(headers: Headers): string {
  const secret = signingSecret();
  if (!secret) throw new Error("SESSION_SECRET is not set");
  return sign("gate-client", clientBucket(clientIp(headers)), secret).toString("hex");
}

/**
 * Whether a password attempt can be checked; if not, when the next one can
 * be, and which limits it's at.
 */
export type GateAttempt =
  | { allowed: true }
  | { allowed: false; retryAt: number; limits: ("client" | "everyone")[] };

/**
 * Counts an attempt by `client` as a wrong password, unless a limit is
 * already reached, in which case nothing is counted and the password
 * mustn't be checked. If the password turns out right, call
 * forgetGateFailures. Clears out failures older than the windows first.
 */
export async function startGateAttempt(
  client: string,
  now = Date.now(),
): Promise<GateAttempt> {
  const { data, error } = await getDb().rpc("start_gate_attempt", {
    p_client_hash: client,
    p_now: new Date(now).toISOString(),
    p_client_limit: CLIENT_LIMIT,
    p_client_window_ms: CLIENT_WINDOW_MS,
    p_global_limit: GLOBAL_LIMIT,
    p_global_window_ms: GLOBAL_WINDOW_MS,
  });
  if (error) throw new Error(`Counting a site password attempt failed: ${error.message}`);
  const reached = data as { limited_by: "client" | "everyone"; retry_at: string }[];
  if (reached.length === 0) return { allowed: true };
  return {
    allowed: false,
    retryAt: Math.max(...reached.map((limit) => Date.parse(limit.retry_at))),
    limits: reached.map((limit) => limit.limited_by),
  };
}

/**
 * Drops `client`'s counted attempts after it typed the right password.
 * Other clients' counts, and so the global count of theirs, stay.
 */
export async function forgetGateFailures(client: string): Promise<void> {
  const { error } = await getDb()
    .from("gate_failures")
    .delete()
    .eq("client_hash", client);
  if (error) throw new Error(`Clearing site password failures failed: ${error.message}`);
}
